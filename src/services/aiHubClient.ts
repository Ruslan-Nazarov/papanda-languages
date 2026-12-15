import { abortableDelay, checkAborted, isAbortError } from './generationControl';
import { getAiHubToken as getStoredAiHubToken, getStoredAiHubBaseUrl } from './aiHubCredentials';

export type AiHubModelProfile = 'ai-text' | 'ai-fast';
export type AiHubReasoningEffort = 'none' | 'low' | 'medium' | 'high';

export interface AiHubRequestOptions {
  modelProfile?: AiHubModelProfile;
  systemPrompt?: string;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  responseMimeType?: 'application/json';
  responseJsonSchema?: unknown;
  reasoningEffort?: AiHubReasoningEffort;
  promptCacheKey?: string;
  taskName?: string;
  onSource?: (source: { mock: boolean; model?: string }) => void;
}

export interface AiHubUsageRecord {
  taskName: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  timestamp: number;
}

interface AiHubErrorBody {
  error?: {
    code?: string;
    message?: string;
    type?: string;
    details?: {
      next_reset_local?: string;
      [key: string]: unknown;
    };
  };
  code?: string;
  message?: string;
}

// The gateway can spend 15 s counting input and 120 s waiting for generation.
const AI_HUB_TIMEOUT_MS = 150000;
export const HUB_OUTPUT_TOKENS = 2048;

const usageHistory: AiHubUsageRecord[] = [];
const MAX_USAGE_HISTORY = 200;

export const getAiHubUsageHistory = (): readonly AiHubUsageRecord[] => usageHistory;
export const clearAiHubUsageHistory = (): void => { usageHistory.length = 0; };

/**
 * Gateway address entered in Settings and kept in secure storage. There is no
 * built-in default: an installation without a configured address never contacts
 * any gateway.
 */
export const getAiHubBaseUrl = (): string | undefined => getStoredAiHubBaseUrl();

/** The app token is entered after installation and kept in secure storage. */
export const getAiHubToken = (): string | undefined => getStoredAiHubToken();

export const isAiHubConfigured = (): boolean =>
  Boolean(getAiHubBaseUrl() && getAiHubToken());

export class AiHubFatalError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly statusCode?: number,
  ) {
    super(message);
    this.name = 'AiHubFatalError';
  }
}

const generateUuidV4 = (): string => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

/** Recursively normalizes a JSON Schema for OpenAI Responses API structured outputs. */
function normalizeObjectSchema(schema: unknown): { schema: Record<string, unknown>; allRequired: boolean } {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { schema: { type: 'object', additionalProperties: false }, allRequired: true };
  }
  const src = schema as Record<string, unknown>;
  const copy: Record<string, unknown> = { ...src };
  let allRequired = true;

  if (copy.type === 'object') {
    copy.additionalProperties = false;
    const props = copy.properties as Record<string, unknown> | undefined;
    if (props && typeof props === 'object') {
      const normalizedProps: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(props)) {
        const res = normalizeObjectSchema(v);
        normalizedProps[k] = res.schema;
        if (!res.allRequired) allRequired = false;
      }
      copy.properties = normalizedProps;
      const req = Array.isArray(copy.required) ? copy.required : [];
      if (Object.keys(props).some(k => !req.includes(k))) {
        allRequired = false;
      }
    }
  } else if (copy.type === 'array' && copy.items) {
    const res = normalizeObjectSchema(copy.items);
    copy.items = res.schema;
    if (!res.allRequired) allRequired = false;
  }

  return { schema: copy, allRequired };
}

export function buildResponsesTextFormat(
  responseMimeType?: 'application/json',
  responseJsonSchema?: unknown,
): { format?: Record<string, unknown>; wrappedArray: boolean } {
  if (responseJsonSchema && typeof responseJsonSchema === 'object') {
    const raw = responseJsonSchema as Record<string, unknown>;
    const wrappedArray = raw.type === 'array';
    const rootSchema = wrappedArray
      ? {
          type: 'object',
          properties: { items: raw },
          required: ['items'],
          additionalProperties: false,
        }
      : raw;
    const { schema, allRequired } = normalizeObjectSchema(rootSchema);
    return {
      wrappedArray,
      format: {
        type: 'json_schema',
        name: wrappedArray ? 'papanda_items' : 'papanda_response',
        strict: allRequired,
        schema,
      },
    };
  }
  if (responseMimeType === 'application/json') {
    return {
      wrappedArray: false,
      format: { type: 'json_object' },
    };
  }
  return { wrappedArray: false };
}

export function extractResponsesOutputText(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const rec = data as Record<string, unknown>;
  if (typeof rec.output_text === 'string' && rec.output_text.trim()) {
    return rec.output_text;
  }
  const output = Array.isArray(rec.output) ? rec.output : [];
  const chunks: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const msg = item as Record<string, unknown>;
    if (msg.type !== 'message' || !Array.isArray(msg.content)) continue;
    for (const part of msg.content) {
      if (!part || typeof part !== 'object') continue;
      const p = part as Record<string, unknown>;
      if ((p.type === 'output_text' || p.type === 'text') && typeof p.text === 'string') {
        chunks.push(p.text);
      }
    }
  }
  return chunks.join('');
}

function unwrapItemsIfNeeded(text: string, wrappedArray: boolean): string {
  if (!wrappedArray) return text;
  const trimmed = text.trim();
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const items = (parsed as Record<string, unknown>).items;
      if (Array.isArray(items)) return JSON.stringify(items);
    }
  } catch {
    // Let caller handle invalid JSON.
  }
  throw new AiHubFatalError('AI Hub вернул ответ без массива items.', 'INVALID_STRUCTURED_RESPONSE');
}

/**
 * User-facing text for gateway errors. The gateway's own wording describes its
 * internal state (reconciliation, locks), so people see a short general text
 * and the machine code, never the raw message.
 */
const GATEWAY_PAUSE_CODES = new Set([
  'EMERGENCY_STOP', 'AZURE_EMERGENCY_STOP', 'SAFETY_LOCK', 'UTC_BOUNDARY_LOCK', 'REAL_OPENAI_DISABLED', 'GATEWAY_DRAINING',
  'DATA_SHARING_NOT_CONFIRMED', 'EXCLUSIVE_GATEWAY_NOT_CONFIRMED', 'QUOTA_DATE_CHANGED',
]);

export function formatAiHubError(status: number, body: AiHubErrorBody | null): { message: string; code?: string; retryable: boolean } {
  const code = body?.error?.code || body?.code || body?.error?.type;
  const nextReset = body?.error?.details?.next_reset_local;
  const withCode = (text: string) => (code ? `${text} Код: ${code}.` : text);

  if (code === 'UNAUTHORIZED' || code === 'KEY_EXPIRED' || code === 'TOKEN_REVOKED' || status === 401) {
    return { message: withCode('Токен доступа к AI Hub недействителен или отозван. Обновите его в Настройках.'), code, retryable: false };
  }
  if (code === 'FREE_QUOTA_EXCEEDED' || code === 'APP_DAILY_LIMIT_EXCEEDED' || code === 'APP_DAILY_REQUEST_LIMIT_EXCEEDED' || code === 'QUOTA_EXCEEDED') {
    const resetSuffix = typeof nextReset === 'string' && nextReset ? ` Сброс квоты: ${nextReset}.` : '';
    return { message: withCode(`Дневной лимит бесплатных токенов исчерпан.${resetSuffix}`), code, retryable: false };
  }
  if (code === 'APP_DISABLED') {
    return { message: withCode('Доступ этого приложения к AI Hub отключён администратором.'), code, retryable: false };
  }
  if (status === 403 || code === 'GROUP_FORBIDDEN' || code === 'APP_MODEL_FORBIDDEN' || code === 'MODEL_NOT_ALLOWED') {
    return { message: withCode('Запрос отклонён политикой безопасности AI Hub.'), code, retryable: false };
  }
  if (status === 409 || code === 'IDEMPOTENCY_UNCERTAIN' || code === 'IDEMPOTENCY_CONFLICT') {
    return {
      message: withCode(code === 'IDEMPOTENCY_UNCERTAIN'
        ? 'Запрос завершился с неопределённым статусом в AI Hub. Подождите завершения сверки.'
        : 'Конфликт ключа идемпотентности при обращении к AI Hub.'),
      code,
      retryable: false,
    };
  }
  if ((typeof code === 'string' && (GATEWAY_PAUSE_CODES.has(code) || code.includes('RECONCILIATION')))) {
    return { message: withCode('ИИ временно недоступен: шлюз приостановил генерацию для защиты квоты. Попробуйте позже.'), code, retryable: false };
  }
  if (status === 504 || code === 'UPSTREAM_TIMEOUT') {
    return { message: withCode('Превышено время ожидания ответа от модели через AI Hub.'), code, retryable: false };
  }
  if (status >= 400 && status < 500) {
    return { message: withCode(`AI Hub отклонил запрос (${status}).`), code, retryable: false };
  }

  const retryable = (status === 502 || status === 503) && code === 'BAD_GATEWAY';
  return { message: withCode(`Сервис AI Hub временно недоступен (${status}).`), code, retryable };
}

export async function generateWithAiHub(
  prompt: string,
  options: AiHubRequestOptions = {},
  signal?: AbortSignal,
): Promise<string> {
  checkAborted(signal);
  const baseUrl = getAiHubBaseUrl();
  const token = getAiHubToken();
  if (!baseUrl || !token) {
    throw new AiHubFatalError('AI Hub Cloud не настроен: отсутствует URL или токен приложения.');
  }

  const model: AiHubModelProfile = options.modelProfile ?? 'ai-text';
  const { format, wrappedArray } = buildResponsesTextFormat(options.responseMimeType, options.responseJsonSchema);

  const payload: Record<string, unknown> = {
    model,
    input: prompt,
    store: false,
    stream: false,
  };

  const instructions = [
    options.systemPrompt?.trim(),
    wrappedArray ? 'Return a JSON object with the requested array under the key "items".' : undefined,
  ].filter(Boolean).join('\n\n');
  if (instructions) {
    payload.instructions = instructions;
  }
  if (typeof options.maxOutputTokens === 'number' && Number.isFinite(options.maxOutputTokens)) {
    payload.max_output_tokens = Math.max(64, Math.min(Math.round(options.maxOutputTokens), HUB_OUTPUT_TOKENS));
  }
  if (options.reasoningEffort && options.reasoningEffort !== 'none') {
    payload.reasoning = { effort: options.reasoningEffort };
  }
  if (format) {
    payload.text = { format };
  }
  if (options.promptCacheKey) {
    payload.prompt_cache_key = options.promptCacheKey;
  }

  const idempotencyKey = generateUuidV4();
  const url = `${baseUrl}/responses`;
  const maxAttempts = 2; // One same-key replay on an explicit BAD_GATEWAY response.
  let firstError: AiHubFatalError | undefined;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    checkAborted(signal);
    if (attempt > 0) {
      await abortableDelay(1500, signal);
      checkAborted(signal);
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), AI_HUB_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const raw: unknown = await response.json().catch(err => {
          if (isAbortError(err)) throw err;
        return null;
      });
      checkAborted(signal);

      if (response.ok && raw && typeof raw === 'object') {
        const rec = raw as Record<string, unknown>;
        if (rec.status === 'incomplete') {
          const reason = (rec.incomplete_details as Record<string, unknown> | undefined)?.reason;
          throw new AiHubFatalError(
            `Модель вернула неполный ответ (${String(reason || 'incomplete')}).`,
            'INCOMPLETE_RESPONSE',
            response.status,
          );
        }
        const rawText = extractResponsesOutputText(rec);
        if (typeof rec.status === 'string' && rec.status !== 'completed') {
          throw new AiHubFatalError(`AI Hub вернул статус ответа «${rec.status}».`, 'RESPONSE_NOT_COMPLETED', response.status);
        }
        if (!rawText.trim()) {
          const items = Array.isArray(rec.output) ? rec.output : [];
          const refusal = items.flatMap(item => Array.isArray(item?.content) ? item.content : [])
            .find(part => part?.type === 'refusal');
          if (refusal) {
            throw new AiHubFatalError('Модель отказалась выполнять запрос.', 'MODEL_REFUSAL', response.status);
          }
          throw new AiHubFatalError('AI Hub вернул пустой ответ модели.', 'EMPTY_RESPONSE', response.status);
        }
        const usage = rec.usage as Record<string, unknown> | undefined;
        if (usage && typeof usage === 'object') {
          const inDetails = usage.input_tokens_details as Record<string, unknown> | undefined;
          const outDetails = usage.output_tokens_details as Record<string, unknown> | undefined;
          usageHistory.push({
            taskName: options.taskName || 'unknown',
            model: String(rec.model || model),
            inputTokens: Number(usage.input_tokens || 0),
            outputTokens: Number(usage.output_tokens || 0),
            cachedTokens: Number(inDetails?.cached_tokens || 0),
            reasoningTokens: Number(outDetails?.reasoning_tokens || 0),
            totalTokens: Number(usage.total_tokens || 0),
            timestamp: Date.now(),
          });
          if (usageHistory.length > MAX_USAGE_HISTORY) usageHistory.shift();
        }
        const result = unwrapItemsIfNeeded(rawText, wrappedArray);
        options.onSource?.({
          mock: typeof rec.id === 'string' && rec.id.startsWith('resp_mock_'),
          model: typeof rec.model === 'string' ? rec.model : undefined,
        });
        return result;
      }

      const errBody = raw && typeof raw === 'object' ? (raw as AiHubErrorBody) : null;
      const formatted = formatAiHubError(response.status, errBody);
      if (!formatted.retryable) {
        throw new AiHubFatalError(formatted.message, formatted.code, response.status);
      }
      firstError ??= new AiHubFatalError(formatted.message, formatted.code, response.status);
    } catch (err: unknown) {
      checkAborted(signal);
      if (err instanceof AiHubFatalError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        // Local timeout may leave AI Hub reservation uncertain; do not re-send blindly.
        throw new AiHubFatalError('Превышено время ожидания ответа от AI Hub (150 сек).', 'CLIENT_TIMEOUT');
      }
      throw new AiHubFatalError(
        err instanceof Error ? `Ошибка связи с AI Hub: ${err.message}` : 'Ошибка связи с AI Hub.',
        'AI_HUB_CONNECTION_ERROR',
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  throw firstError ?? new AiHubFatalError('Не удалось получить ответ от AI Hub.');
}

export async function fetchAiHubQuota(signal?: AbortSignal): Promise<Record<string, unknown>> {
  const baseUrl = getAiHubBaseUrl();
  const token = getAiHubToken();
  if (!baseUrl || !token) {
    throw new AiHubFatalError('AI Hub Cloud не настроен.');
  }
  const resp = await fetch(`${baseUrl}/guard/quota`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
  if (!resp.ok || !data) {
    throw new AiHubFatalError(`Не удалось получить квоту AI Hub (${resp.status}).`, undefined, resp.status);
  }
  return data;
}

export async function fetchAiHubModels(signal?: AbortSignal): Promise<Record<string, unknown>> {
  const baseUrl = getAiHubBaseUrl();
  const token = getAiHubToken();
  if (!baseUrl || !token) {
    throw new AiHubFatalError('AI Hub Cloud не настроен.');
  }
  const resp = await fetch(`${baseUrl}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
  if (!resp.ok || !data) {
    throw new AiHubFatalError(`Не удалось получить список моделей AI Hub (${resp.status}).`, undefined, resp.status);
  }
  return data;
}
