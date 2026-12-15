import { it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { resetGigaChatTokenCache, type Env } from '../src/worker';
import { reserveQuota, type QuotaState } from '../src/quota';
import { parseGenerationRequest } from '../src/requestValidation';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  resetGigaChatTokenCache();
});
const env = (failure?: string): Env => ({
  GEMINI_API_KEY: 'test-key', DEFAULT_PROVIDER: 'gemini',
  QUOTA: { idFromName: () => 'test', get: () => ({ fetch: async () => Response.json({ failure }) }) } as unknown as Env['QUOTA'],
});
const request = (body: unknown) => new Request('https://proxy/v1/generate', {
  method: 'POST', headers: { 'x-install-id': 'test-install' }, body: JSON.stringify(body),
});

it('handles null and invalid config with a non-retryable 400', async () => {
  for (const body of [null, [], { prompt: '' }, { prompt: 'test', generationConfig: { maxOutputTokens: -1 } }]) {
    const response = await worker.fetch(request(body), env());
    assert.equal(response.status, 400);
    assert.equal((await response.json() as { retryable: boolean }).retryable, false);
  }
});

it('rejects oversized chunked requests before contacting the provider', async () => {
  const response = await worker.fetch(request({ prompt: 'a'.repeat(260000) }), env());
  assert.equal(response.status, 400);
});

it('supports browser preflight and CORS on errors', async () => {
  const response = await worker.fetch(new Request('https://proxy/v1/generate', { method: 'OPTIONS' }), env());
  assert.equal(response.status, 200);
  assert.match(response.headers.get('access-control-allow-headers')!, /X-Install-Id/);
  assert.equal((await worker.fetch(request(null), env())).headers.get('access-control-allow-origin'), '*');
});

it('rejects exhausted quotas without calling the AI provider', async () => {
  globalThis.fetch = async () => { throw new Error('Must not call upstream'); };
  const response = await worker.fetch(request({ prompt: 'test' }), env('INSTALL_DAILY'));
  assert.equal(response.status, 429);
  assert.equal((await response.json() as { daily: boolean }).daily, true);
});

it('maps network failures to retryable 503, not a fake quota error', async () => {
  globalThis.fetch = async () => { throw new Error('Network unavailable'); };
  const response = await worker.fetch(request({ prompt: 'test' }), env());
  assert.equal(response.status, 503);
  assert.equal((await response.json() as { retryable: boolean }).retryable, true);
});

it('unwraps an array response from an explicitly selected provider', async () => {
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ choices: [{ message: { content: '{"items":[{"sentence":"ok"}]}' }, finish_reason: 'stop' }] });
  };
  const response = await worker.fetch(request({ prompt: 'test', provider: 'cerebras', generationConfig: { responseMimeType: 'application/json', responseJsonSchema: { type: 'array' } } }), {
    ...env(), CEREBRAS_API_KEY: 'backup-key', CEREBRAS_MODEL: 'llama-3.3-70b',
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { text: '[{"sentence":"ok"}]', provider: 'cerebras', model: 'llama-3.3-70b' });
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].reasoning_effort, undefined);
});

it('preserves authorization, billing and quota errors as permanent failures', async () => {
  const config = { ...env(), CEREBRAS_API_KEY: 'backup-key' };
  for (const [status, code] of [[401, 'UPSTREAM_AUTH'], [403, 'UPSTREAM_AUTH'], [402, 'UPSTREAM_BILLING'], [429, 'UPSTREAM_QUOTA']] as const) {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return Response.json({}, { status }); };
    const response = await worker.fetch(request({ prompt: 'test' }), config);
    assert.equal(calls, 1);
    assert.equal(response.status, status === 402 ? 502 : status);
    const failure = await response.json() as { code: string; retryable: boolean };
    assert.equal(failure.code, code);
    assert.equal(failure.retryable, false);
  }
});

it('rejects unsupported providers and non-finite configuration', () => {
  for (const config of [{ temperature: Infinity }, { topP: -1 }, { thinkingConfig: [] }]) {
    assert.throws(() => parseGenerationRequest({ prompt: 'test', generationConfig: config }));
  }
  assert.throws(() => parseGenerationRequest({ prompt: 'test', provider: 'unknown' }));
  assert.throws(() => parseGenerationRequest({ prompt: 'test', provider: ['gemini'] }));
});

it('never returns truncated prose or JSON as a successful completion', async () => {
  for (const provider of ['gemini', 'cerebras', 'groq']) {
    globalThis.fetch = async () => Response.json(provider === 'gemini'
      ? { candidates: [{ content: { parts: [{ text: 'unfinished' }] }, finishReason: 'MAX_TOKENS' }] }
      : { choices: [{ message: { content: 'unfinished' }, finish_reason: 'length' }] });
    const response = await worker.fetch(request({ prompt: 'test' }), {
      ...env(), DEFAULT_PROVIDER: provider, CEREBRAS_API_KEY: 'test', GROQ_API_KEY: 'test',
    });
    assert.equal(response.status, 502, provider);
    assert.deepEqual(await response.json(), { error: 'Ответ не поместился в лимит.', code: 'MAX_TOKENS', retryable: false });
  }
});

it('keeps the selected provider on overload, empty and truncated output even with a former fallback setting', async () => {
  const config = { ...env(), FALLBACK_PROVIDER: 'cerebras', CEREBRAS_API_KEY: 'test' };
  for (const [upstream, status, code] of [
    [Response.json({}, { status: 503 }), 503, 'UPSTREAM_OVERLOAD'],
    [Response.json({ candidates: [] }), 502, 'EMPTY'],
    [Response.json({ candidates: [{ content: { parts: [{ text: 'partial' }] }, finishReason: 'MAX_TOKENS' }] }), 502, 'MAX_TOKENS'],
  ] as const) {
    const calls: string[] = [];
    globalThis.fetch = async url => {
      calls.push(String(url));
      return calls.length === 1 ? upstream : Response.json({ choices: [{ message: { content: 'complete' }, finish_reason: 'stop' }] });
    };
    const response = await worker.fetch(request({ prompt: 'test' }), config);
    assert.equal(response.status, status);
    assert.equal((await response.json() as { code: string }).code, code);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /generativelanguage\.googleapis\.com/);
  }
});

it('only exposes final Gemini text, never thought parts or objects', async () => {
  globalThis.fetch = async () => Response.json({ candidates: [{ content: { parts: [
    { thought: true, text: 'internal reasoning' }, { text: { invalid: true } }, { text: 'final answer' },
  ] }, finishReason: 'STOP' }] });
  const response = await worker.fetch(request({ prompt: 'test' }), env());
  assert.deepEqual(await response.json(), { text: 'final answer', provider: 'gemini', model: 'gemini-3.5-flash-lite' });
});

it('malformed successful upstream payloads produce an empty-response error', async () => {
  for (const parts of [null, {}, 'invalid']) {
    globalThis.fetch = async () => Response.json({ candidates: [{ content: { parts } }] });
    const response = await worker.fetch(request({ prompt: 'test' }), env());
    assert.equal((await response.json() as { code: string }).code, 'EMPTY');
  }
});

it('missing provider configuration is permanent and does not reserve quota', async () => {
  const response = await worker.fetch(request({ prompt: 'test' }), { ...env(), GEMINI_API_KEY: undefined });
  assert.equal(response.status, 500);
  assert.equal((await response.json() as { retryable: boolean }).retryable, false);
});

it('rejects a misconfigured default even when credentials for another provider exist', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ access_token: 'unwanted' }); };
  const response = await worker.fetch(request({ prompt: 'test' }), {
    ...env(), DEFAULT_PROVIDER: 'typo', GIGACHAT_AUTH_KEY: 'must-not-be-used',
  });
  assert.equal(response.status, 500);
  assert.equal((await response.json() as { retryable: boolean }).retryable, false);
  assert.equal(calls, 0);
});

it('refused requests do not drain global budget and quotas reset by UTC bucket', () => {
  const limits = { perInstallHourly: 1, perInstallDaily: 2, globalDaily: 3 };
  const now = new Date('2026-09-24T12:00:00Z');
  const first = reserveQuota(undefined, 'one', limits, now);
  const rejected = reserveQuota(first.state, 'one', limits, now);
  assert.equal(rejected.failure, 'INSTALL_HOURLY');
  assert.equal(rejected.state.total, 1);
  const nextHour = reserveQuota(first.state, 'one', limits, new Date('2026-09-24T13:00:00Z'));
  assert.equal(nextHour.state.total, 2);
  assert.equal(reserveQuota(nextHour.state, 'one', limits, new Date('2026-09-24T14:00:00Z')).failure, 'INSTALL_DAILY');
  const nextDay = reserveQuota(nextHour.state, 'one', limits, new Date('2026-09-25T12:00:00Z'));
  assert.equal(nextDay.state.total, 1);
});

it('global quota caps admitted installations', () => {
  let state: QuotaState | undefined;
  const limits = { perInstallHourly: 5, perInstallDaily: 5, globalDaily: 2 };
  for (const id of ['one', 'two']) state = reserveQuota(state, id, limits, new Date()).state;
  assert.equal(reserveQuota(state, 'three', limits, new Date()).failure, 'GLOBAL_DAILY');
  assert.equal(Object.keys(state!.installs).length, 2);
});

it('authenticates with GigaChat OAuth, caches token, strips JSON fences and unwraps arrays', async () => {
  const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = String(init?.body ?? '');
    calls.push({ url: href, headers, body });
    if (href.includes('/oauth')) {
      return Response.json({ access_token: 'giga-token-1', expires_at: Date.now() + 1_800_000 });
    }
    return Response.json({
      choices: [{ message: { content: '```json\n{"items":[{"sentence":"Қыз сурет салады."}]}\n```' }, finish_reason: 'stop' }],
    });
  };

  const gigaEnv: Env = {
    ...env(),
    DEFAULT_PROVIDER: 'gigachat',
    GIGACHAT_AUTH_KEY: 'Basic base64-secret',
    GIGACHAT_MODEL: 'GigaChat-3-Ultra',
    GIGACHAT_SCOPE: 'GIGACHAT_API_PERS',
  };

  const first = await worker.fetch(request({
    prompt: 'generate',
    generationConfig: { responseMimeType: 'application/json', responseJsonSchema: { type: 'array' } },
  }), gigaEnv);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { text: '[{"sentence":"Қыз сурет салады."}]', provider: 'gigachat', model: 'GigaChat-3-Ultra' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers.authorization, 'Basic base64-secret');
  assert.ok(calls[0].headers.rquid);
  assert.equal(calls[0].body, 'scope=GIGACHAT_API_PERS');
  assert.equal(calls[1].headers.authorization, 'Bearer giga-token-1');
  assert.equal(JSON.parse(calls[1].body).model, 'GigaChat-3-Ultra');

  const second = await worker.fetch(request({ prompt: 'second' }), gigaEnv);
  assert.equal(second.status, 200);
  // Cached OAuth token is reused — only 1 additional chat call.
  assert.equal(calls.length, 3);
});

it('refreshes GigaChat OAuth token once on 401 and keeps the same provider on overload', async () => {
  let oauthCalls = 0;
  let chatCalls = 0;
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes('/oauth')) {
      oauthCalls++;
      return Response.json({ access_token: `token-${oauthCalls}`, expires_at: Date.now() + 1_800_000 });
    }
    chatCalls++;
    if (chatCalls === 1) return Response.json({ message: 'Token expired' }, { status: 401 });
    return Response.json({ choices: [{ message: { content: 'Готово' }, finish_reason: 'stop' }] });
  };

  const gigaEnv: Env = {
    ...env(),
    DEFAULT_PROVIDER: 'gigachat',
    GIGACHAT_AUTH_KEY: 'base64-secret',
    CEREBRAS_API_KEY: 'must-not-be-used',
  };

  const ok = await worker.fetch(request({ prompt: 'test' }), gigaEnv);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { text: 'Готово', provider: 'gigachat', model: 'GigaChat-3-Ultra' });
  assert.equal(oauthCalls, 2);
  assert.equal(chatCalls, 2);

  const seenUrls: string[] = [];
  globalThis.fetch = async (url) => {
    seenUrls.push(String(url));
    return Response.json({ message: 'Overloaded' }, { status: 503 });
  };
  const failed = await worker.fetch(request({ prompt: 'test' }), gigaEnv);
  assert.equal(failed.status, 503);
  assert.equal(seenUrls.length, 1);
  assert.match(seenUrls[0], /^https:\/\/api\.giga\.chat\//u);
});

it('bypasses quota checks only when X-Admin-Key matches ADMIN_KEY', async () => {
  globalThis.fetch = async () => Response.json({
    candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
  });
  const adminEnv: Env = {
    ...env('INSTALL_DAILY'),
    ADMIN_KEY: 'secret-admin-key',
  };

  const bypassed = await worker.fetch(new Request('https://proxy/v1/generate', {
    method: 'POST',
    headers: { 'x-install-id': 'test-install', 'x-admin-key': 'secret-admin-key' },
    body: JSON.stringify({ prompt: 'test' }),
  }), adminEnv);
  assert.equal(bypassed.status, 200);
  assert.deepEqual(await bypassed.json(), { text: 'ok', provider: 'gemini', model: 'gemini-3.5-flash-lite' });

  const rejected = await worker.fetch(new Request('https://proxy/v1/generate', {
    method: 'POST',
    headers: { 'x-install-id': 'test-install', 'x-admin-key': 'wrong-key' },
    body: JSON.stringify({ prompt: 'test' }),
  }), adminEnv);
  assert.equal(rejected.status, 429);
});
