import { GenerationConfig, parseGenerationRequest, readRequestJSON } from './requestValidation';
import type { QuotaFailure } from './quota';
export { QuotaLimiter } from './quota';

/**
 * Papanda AI proxy.
 *
 * The mobile app never sees any provider API key — it POSTs { prompt, generationConfig }
 * here with an X-Install-Id header. This Worker rate-limits per install (and globally),
 * then forwards to whichever provider is configured (Gemini / Cerebras / Groq) with the
 * real key held as a Worker secret. The app's response contract never changes: { text }.
 */

export interface Env {
  // Secrets:  wrangler secret put <NAME>  — only the ones you actually use are required.
  GEMINI_API_KEY?: string;
  CEREBRAS_API_KEY?: string;
  GROQ_API_KEY?: string;
  GIGACHAT_AUTH_KEY?: string;
  ADMIN_KEY?: string;

  // Vars — change provider/model without an app release.
  DEFAULT_PROVIDER?: string; // 'gemini' | 'cerebras' | 'groq' | 'gigachat', default 'gigachat'
  GEMINI_MODEL?: string;
  CEREBRAS_MODEL?: string;
  GROQ_MODEL?: string;
  GIGACHAT_MODEL?: string;
  GIGACHAT_SCOPE?: string; // 'GIGACHAT_API_PERS' | 'GIGACHAT_API_B2B' | 'GIGACHAT_API_CORP'
  GIGACHAT_OAUTH_URL?: string;
  GIGACHAT_API_URL?: string;

  QUOTA: DurableObjectNamespace; // Atomic global and per-install quota coordinator
  PER_INSTALL_HOURLY?: string; // vars (strings) — override without redeploy
  PER_INSTALL_DAILY?: string;
  GLOBAL_DAILY?: string;
}

type Provider = 'gemini' | 'cerebras' | 'groq' | 'gigachat';

const DEFAULT_MODELS: Record<Provider, string> = {
  gemini: 'gemini-3.5-flash-lite',
  cerebras: 'llama-3.3-70b',
  groq: 'llama-3.3-70b-versatile',
  gigachat: 'GigaChat-3-Ultra',
};

const GEMINI_URL = (model: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
const CEREBRAS_URL = 'https://api.cerebras.ai/v1/chat/completions';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GIGACHAT_DEFAULT_OAUTH_URL = 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth';
const GIGACHAT_DEFAULT_API_URL = 'https://api.giga.chat/v1/chat/completions';
const GIGACHAT_DEFAULT_SCOPE = 'GIGACHAT_API_PERS';


interface UpstreamResult {
  ok: true;
  text: string;
  finishReason?: string;
  model?: string;
}
interface UpstreamError {
  ok: false;
  status: number;
  message: string;
}

const positiveLimit = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};
const LIMITS = (env: Env) => ({
  perInstallHourly: positiveLimit(env.PER_INSTALL_HOURLY, 40),
  perInstallDaily: positiveLimit(env.PER_INSTALL_DAILY, 200),
  globalDaily: positiveLimit(env.GLOBAL_DAILY, 1500),
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'Content-Type, X-Install-Id, X-Admin-Key',
  } });

const INSTALL_ID_RE = /^[a-z0-9-]{8,64}$/i;
const PROVIDERS: Provider[] = ['gemini', 'cerebras', 'groq', 'gigachat'];

const gigaChatTokenCache = new Map<string, { token: string; expiresAt: number }>();

/** Exposed for unit tests to isolate OAuth token cache state between cases. */
export function resetGigaChatTokenCache(): void {
  gigaChatTokenCache.clear();
}

function apiKeyFor(provider: Provider, env: Env): string | undefined {
  if (provider === 'gemini') return env.GEMINI_API_KEY;
  if (provider === 'cerebras') return env.CEREBRAS_API_KEY;
  if (provider === 'gigachat') return env.GIGACHAT_AUTH_KEY;
  return env.GROQ_API_KEY;
}

function modelFor(provider: Provider, env: Env): string {
  if (provider === 'gemini') return env.GEMINI_MODEL || DEFAULT_MODELS.gemini;
  if (provider === 'cerebras') return env.CEREBRAS_MODEL || DEFAULT_MODELS.cerebras;
  if (provider === 'gigachat') return env.GIGACHAT_MODEL || DEFAULT_MODELS.gigachat;
  return env.GROQ_MODEL || DEFAULT_MODELS.groq;
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

async function getGigaChatAccessToken(
  authKey: string,
  scope: string,
  oauthUrl: string,
  signal: AbortSignal,
  forceRefresh = false
): Promise<{ ok: true; token: string } | UpstreamError> {
  const normalizedKey = authKey.trim().replace(/^Basic\s+/i, '');
  const cacheKey = `${oauthUrl}|${scope}|${normalizedKey}`;
  const cached = gigaChatTokenCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() < cached.expiresAt - 60_000) {
    return { ok: true, token: cached.token };
  }

  const res = await fetch(oauthUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
      rquid: crypto.randomUUID(),
      authorization: `Basic ${normalizedKey}`,
    },
    body: `scope=${encodeURIComponent(scope)}`,
    signal,
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    return { ok: false, status: res.status, message: data?.message || data?.error_description || `GigaChat OAuth error ${res.status}.` };
  }

  const token: unknown = data?.access_token;
  if (typeof token !== 'string' || !token.trim()) {
    return { ok: false, status: 502, message: 'GigaChat OAuth did not return an access_token.' };
  }
  const expiresAt = typeof data?.expires_at === 'number' && Number.isFinite(data.expires_at)
    ? data.expires_at
    : Date.now() + 25 * 60_000;
  gigaChatTokenCache.set(cacheKey, { token, expiresAt });
  return { ok: true, token };
}

async function callGemini(
  apiKey: string,
  model: string,
  prompt: string,
  cfg: GenerationConfig,
  signal: AbortSignal
): Promise<UpstreamResult | UpstreamError> {
  const generationConfig: Record<string, unknown> = {};
  if (cfg.temperature !== undefined) generationConfig.temperature = cfg.temperature;
  if (cfg.topP !== undefined) generationConfig.topP = cfg.topP;
  if (cfg.maxOutputTokens !== undefined) generationConfig.maxOutputTokens = cfg.maxOutputTokens;
  if (cfg.responseMimeType) generationConfig.responseMimeType = cfg.responseMimeType;
  if (cfg.responseJsonSchema) generationConfig.responseJsonSchema = cfg.responseJsonSchema;
  if (cfg.thinkingConfig) generationConfig.thinkingConfig = cfg.thinkingConfig;

  const res = await fetch(GEMINI_URL(model), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig }),
    signal,
  });
  const data: any = await res.json().catch(() => null);

  if (!res.ok) {
    return { ok: false, status: res.status, message: data?.error?.message || `Gemini error ${res.status}.` };
  }

  const parts: unknown = data?.candidates?.[0]?.content?.parts;
  const text = (Array.isArray(parts) ? parts : [])
    .filter(p => p && p.thought !== true && typeof p.text === 'string')
    .map(p => p.text)
    .join('')
    .trim();
  const finishReason: string | undefined = data?.candidates?.[0]?.finishReason;
  return { ok: true, text, finishReason, model: typeof data?.modelVersion === 'string' ? data.modelVersion : undefined };
}

/** Cerebras and Groq both speak the OpenAI chat-completions dialect. */
async function callOpenAiCompatible(
  url: string,
  apiKey: string,
  model: string,
  prompt: string,
  cfg: GenerationConfig,
  signal: AbortSignal
): Promise<UpstreamResult | UpstreamError> {
  // Neither provider accepts an arbitrary JSON Schema the way Gemini does — fold the
  // schema into the prompt itself and fall back to their generic JSON object mode.
  // That mode (response_format: json_object) REQUIRES the top-level value to be a
  // JSON object — a schema whose root is an array (e.g. the sentence-batch schema)
  // gets rejected outright by the upstream's own validator ("Failed to validate
  // JSON..."), before any of our own parsing even runs. Wrap such schemas in
  // {"items": [...]} for the request and unwrap the response so the rest of the
  // pipeline (which expects the raw array back in `text`) doesn't need to change.
  const isArraySchema = Boolean(cfg.responseJsonSchema && (cfg.responseJsonSchema as any).type === 'array');
  const effectiveSchema = isArraySchema
    ? { type: 'object', properties: { items: cfg.responseJsonSchema }, required: ['items'] }
    : cfg.responseJsonSchema;

  let content = prompt;
  if (cfg.responseJsonSchema) {
    content = isArraySchema
      ? `${prompt}\n\nRespond with ONLY a single JSON object of the shape {"items": [...]}, where "items" strictly matches this JSON Schema, no prose, no Markdown fences:\n${JSON.stringify(effectiveSchema)}`
      : `${prompt}\n\nRespond with ONLY a single JSON value that strictly matches this JSON Schema, no prose, no Markdown fences:\n${JSON.stringify(effectiveSchema)}`;
  }

  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content }],
  };
  if (cfg.temperature !== undefined) body.temperature = cfg.temperature;
  if (cfg.topP !== undefined) body.top_p = cfg.topP;
  if (cfg.responseMimeType === 'application/json') {
    body.response_format = { type: 'json_object' };
    // gpt-oss (Groq/Cerebras) is a reasoning model: without a cap it can spend the
    // whole token budget on hidden reasoning and return an EMPTY final answer, which
    // then fails the provider's own "must be valid JSON" check before we ever see
    // it. Keep reasoning short and guarantee enough budget for the actual JSON body
    // (our schemas run large — dictionary + few-shot example + an array of sentences).
    if (model.includes('gpt-oss')) body.reasoning_effort = 'low';
    body.max_tokens = Math.max(cfg.maxOutputTokens ?? 0, 6144);
  } else if (cfg.maxOutputTokens !== undefined) {
    body.max_tokens = cfg.maxOutputTokens;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal,
  });
  const data: any = await res.json().catch(() => null);

  if (!res.ok) {
    return { ok: false, status: res.status, message: data?.error?.message || `Upstream error ${res.status}.` };
  }

  const contentText: unknown = data?.choices?.[0]?.message?.content;
  let text = typeof contentText === 'string' ? contentText.trim() : '';
  const finishReason: string | undefined = data?.choices?.[0]?.finish_reason;

  if (isArraySchema && text) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        // The model ignored the wrapper instruction and returned the array directly — fine.
      } else if (parsed && Array.isArray(parsed.items)) {
        text = JSON.stringify(parsed.items);
      }
    } catch {
      // Leave text as-is; downstream JSON.parse will surface the same failure it
      // always would have for genuinely malformed output.
    }
  }

  // Normalize to Gemini's vocabulary so the rest of the pipeline doesn't care which
  // provider answered.
  const normalizedFinish = finishReason === 'length' ? 'MAX_TOKENS' : finishReason;
  return { ok: true, text, finishReason: normalizedFinish, model: typeof data?.model === 'string' ? data.model : undefined };
}

async function callGigaChat(
  authKey: string,
  model: string,
  prompt: string,
  cfg: GenerationConfig,
  env: Env,
  signal: AbortSignal
): Promise<UpstreamResult | UpstreamError> {
  const oauthUrl = env.GIGACHAT_OAUTH_URL?.trim() || GIGACHAT_DEFAULT_OAUTH_URL;
  const apiUrl = env.GIGACHAT_API_URL?.trim() || GIGACHAT_DEFAULT_API_URL;
  const scope = env.GIGACHAT_SCOPE?.trim() || GIGACHAT_DEFAULT_SCOPE;

  const isArraySchema = Boolean(cfg.responseJsonSchema && (cfg.responseJsonSchema as any).type === 'array');
  const effectiveSchema = isArraySchema
    ? { type: 'object', properties: { items: cfg.responseJsonSchema }, required: ['items'] }
    : cfg.responseJsonSchema;

  let content = prompt;
  if (cfg.responseJsonSchema) {
    content = isArraySchema
      ? `${prompt}\n\nRespond with ONLY a single JSON object of the shape {"items": [...]}, where "items" strictly matches this JSON Schema, no prose, no Markdown fences:\n${JSON.stringify(effectiveSchema)}`
      : `${prompt}\n\nRespond with ONLY a single JSON value that strictly matches this JSON Schema, no prose, no Markdown fences:\n${JSON.stringify(effectiveSchema)}`;
  } else if (cfg.responseMimeType === 'application/json') {
    content = `${prompt}\n\nRespond with ONLY valid JSON, no prose, no Markdown fences.`;
  }

  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content }],
    stream: false,
  };
  if (cfg.temperature !== undefined) body.temperature = cfg.temperature;
  if (cfg.topP !== undefined) body.top_p = cfg.topP;
  if (cfg.maxOutputTokens !== undefined) body.max_tokens = cfg.maxOutputTokens;

  let tokenResult = await getGigaChatAccessToken(authKey, scope, oauthUrl, signal);
  if (!tokenResult.ok) return tokenResult;

  const send = (accessToken: string) =>
    fetch(apiUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
      signal,
    });

  let res = await send(tokenResult.token);
  if (res.status === 401) {
    tokenResult = await getGigaChatAccessToken(authKey, scope, oauthUrl, signal, true);
    if (!tokenResult.ok) return tokenResult;
    res = await send(tokenResult.token);
  }

  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    return { ok: false, status: res.status, message: data?.message || data?.error?.message || `GigaChat error ${res.status}.` };
  }

  const contentText: unknown = data?.choices?.[0]?.message?.content;
  let text = typeof contentText === 'string' ? contentText.trim() : '';
  const finishReason: string | undefined = data?.choices?.[0]?.finish_reason;

  if (cfg.responseMimeType === 'application/json' && text) {
    text = stripJsonFence(text);
  }

  if (isArraySchema && text) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        // The model returned the array directly — fine.
      } else if (parsed && Array.isArray(parsed.items)) {
        text = JSON.stringify(parsed.items);
      }
    } catch {
      // Leave text as-is; downstream JSON.parse will surface malformed output.
    }
  }

  const normalizedFinish = finishReason === 'length' ? 'MAX_TOKENS' : finishReason;
  return { ok: true, text, finishReason: normalizedFinish, model: typeof data?.model === 'string' ? data.model : undefined };
}

/** One attempt against a single provider, with its own timeout. */
async function callProvider(
  provider: Provider,
  apiKey: string,
  model: string,
  prompt: string,
  cfg: GenerationConfig,
  env: Env
): Promise<UpstreamResult | UpstreamError> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    if (provider === 'gemini') return await callGemini(apiKey, model, prompt, cfg, controller.signal);
    if (provider === 'gigachat') return await callGigaChat(apiKey, model, prompt, cfg, env, controller.signal);
    return await callOpenAiCompatible(
      provider === 'cerebras' ? CEREBRAS_URL : GROQ_URL,
      apiKey,
      model,
      prompt,
      cfg,
      controller.signal
    );
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return json({ ok: true });

    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true });
    }
    if (request.method !== 'POST' || url.pathname !== '/v1/generate') {
      return json({ error: 'Not found.' }, 404);
    }

    const installId = request.headers.get('x-install-id') || '';
    if (!INSTALL_ID_RE.test(installId)) {
      return json({ error: 'Missing or malformed X-Install-Id.' }, 400);
    }

    let payload: ReturnType<typeof parseGenerationRequest>;
    try {
      payload = parseGenerationRequest(await readRequestJSON(request));
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : 'Invalid request.', retryable: false }, 400);
    }
    const { prompt, generationConfig } = payload;

    const provider = (payload.provider ?? env.DEFAULT_PROVIDER ?? 'gigachat') as Provider;
    if (!PROVIDERS.includes(provider)) {
      return json({ error: 'Провайдер ИИ настроен некорректно.', retryable: false }, 500);
    }

    const apiKey = apiKeyFor(provider, env);
    if (!apiKey) {
      return json({ error: `Proxy is not configured for provider "${provider}".`, retryable: false }, 500);
    }

    const adminKey = request.headers.get('x-admin-key')?.trim();
    const expectedAdminKey = env.ADMIN_KEY?.trim();
    const isAdminBypass = Boolean(expectedAdminKey && adminKey && adminKey === expectedAdminKey);

    // Reserve all budgets atomically; rejected requests consume no shared quota.
    if (!isAdminBypass) {
      try {
        const quota = env.QUOTA.get(env.QUOTA.idFromName('global'));
        const response = await quota.fetch('https://quota/reserve', {
          method: 'POST', body: JSON.stringify({ installId, limits: LIMITS(env) }),
        });
        if (!response.ok) throw new Error('Quota unavailable');
        const { failure } = await response.json() as { failure?: QuotaFailure };
        if (failure) {
          const messages: Record<QuotaFailure, string> = {
            GLOBAL_DAILY: 'Дневной общий лимит генерации исчерпан. Попробуйте завтра.',
            INSTALL_DAILY: 'Дневной лимит генерации для этого устройства исчерпан.',
            INSTALL_HOURLY: 'Слишком много запросов за час. Подождите немного.',
          };
          return json({ error: messages[failure], code: failure, retryable: false, daily: failure !== 'INSTALL_HOURLY' }, 429);
        }
      } catch {
        return json({ error: 'Проверка лимита временно недоступна.', code: 'QUOTA_UNAVAILABLE', retryable: true }, 503);
      }
    }

    const model = modelFor(provider, env);
    let result: UpstreamResult | UpstreamError;
    try {
      result = await callProvider(provider, apiKey, model, prompt, generationConfig, env);
    } catch {
      result = { ok: false, status: 502, message: 'Не удалось связаться с сервисом генерации.' };
    }

    if (!result.ok) {
      if (result.status === 401 || result.status === 403) {
        return json({ error: 'Провайдер ИИ отклонил авторизацию.', code: 'UPSTREAM_AUTH', retryable: false }, result.status);
      }
      const isBilling = result.status === 402;
      const isQuota = result.status === 429;
      const isOverload = result.status >= 500;
      return json(
        {
          error: isBilling
            ? 'ИИ временно недоступен из-за ограничения на стороне сервиса. Попробуйте позже.'
            : isQuota
            ? 'Сервис генерации временно перегружен запросами. Попробуйте позже.'
            : isOverload
              ? 'Серверы генерации перегружены. Попробуйте через минуту.'
              : result.message,
          code: isBilling ? 'UPSTREAM_BILLING' : isQuota ? 'UPSTREAM_QUOTA' : isOverload ? 'UPSTREAM_OVERLOAD' : 'UPSTREAM_ERROR',
          retryable: isOverload,
        },
        isQuota ? 429 : isOverload ? 503 : 502,
      );
    }

    if (!result.text || result.finishReason === 'MAX_TOKENS') {
      return json(
        {
          error: result.finishReason === 'MAX_TOKENS' ? 'Ответ не поместился в лимит.' : 'Пустой ответ от сервиса генерации.',
          code: result.finishReason === 'MAX_TOKENS' ? 'MAX_TOKENS' : 'EMPTY',
          retryable: result.finishReason !== 'MAX_TOKENS',
        },
        502,
      );
    }

    return json({ text: result.text, provider, model: result.model || model });
  },
};
