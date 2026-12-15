import './setup';
import { afterEach, it } from 'node:test';
import { AiHubFatalError } from '../src/services/aiHubClient';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clearAiHubUsageHistory,
  getAiHubUsageHistory,
  isAiHubConfigured,
} from '../src/services/aiHubClient';
import { generateGeminiText, getAiSourceForText, isGeminiConfigured } from '../src/services/geminiClient';
import { explainPronunciationWithAI, explainSentenceWithAI } from '../src/services/aiService';
import { translateSentenceWord } from '../src/services/sentenceWordTranslation';
import { auditNextWordInBackground } from '../src/services/wordAuditService';
import { explainWordForm } from '../src/services/wordFormExplanation';
import { orchestrateCorpusLookup } from '../src/services/corpusOrchestrator';
import { DRAFT_ARRAY_SCHEMA } from '../src/services/sentencePrompts';

const originalFetch = globalThis.fetch;
const originalHubUrl = process.env.PAPANDA_TEST_AI_HUB_URL;
const originalHubToken = process.env.PAPANDA_TEST_AI_HUB_TOKEN;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  clearAiHubUsageHistory();
  await AsyncStorage.clear();
  if (originalHubUrl === undefined) delete process.env.PAPANDA_TEST_AI_HUB_URL;
  else process.env.PAPANDA_TEST_AI_HUB_URL = originalHubUrl;
  if (originalHubToken === undefined) delete process.env.PAPANDA_TEST_AI_HUB_TOKEN;
  else process.env.PAPANDA_TEST_AI_HUB_TOKEN = originalHubToken;
});

function configureAiHub() {
  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://ai-hub.test.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'fg_cloud_test_token_123';
}

function responsesOk(text: string, model = 'gpt-5.4-mini-2026-03-17') {
  return Response.json({
    id: 'resp_test_1',
    object: 'response',
    model,
    status: 'completed',
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text }],
      },
    ],
    usage: {
      input_tokens: 120,
      output_tokens: 45,
      total_tokens: 165,
      input_tokens_details: { cached_tokens: 32 },
      output_tokens_details: { reasoning_tokens: 12 },
    },
  });
}

it('routes requests to AI Hub Cloud /v1/responses with Idempotency-Key, store=false, and instructions', async () => {
  configureAiHub();
  assert.equal(isAiHubConfigured(), true);
  assert.equal(isGeminiConfigured(), true);

  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  let capturedBody: Record<string, unknown> = {};

  globalThis.fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
    capturedBody = JSON.parse(String(init?.body));
    return responsesOk('Готово');
  };

  const out = await generateGeminiText('Привет', {
    modelProfile: 'ai-text',
    systemPrompt: 'Системная инструкция',
    reasoningEffort: 'low',
    promptCacheKey: 'test-key',
    taskName: 'unit-test',
    maxOutputTokens: 1024,
  });

  assert.equal(out, 'Готово');
  assert.equal(capturedUrl, 'https://ai-hub.test.invalid/v1/responses');
  assert.equal(capturedHeaders.authorization, 'Bearer fg_cloud_test_token_123');
  assert.match(capturedHeaders['idempotency-key'], /^[0-9a-f-]{36}$/i);
  assert.equal(capturedBody.model, 'ai-text');
  assert.equal(capturedBody.instructions, 'Системная инструкция');
  assert.equal(capturedBody.input, 'Привет');
  assert.equal(capturedBody.store, false);
  assert.equal(capturedBody.stream, false);
  assert.deepEqual(capturedBody.reasoning, { effort: 'low' });
  assert.equal(capturedBody.prompt_cache_key, 'test-key');
  assert.equal(getAiHubUsageHistory().length, 1);
  assert.equal(getAiHubUsageHistory()[0].totalTokens, 165);
});

it('wraps root array schemas into {items: [...]} for OpenAI json_schema and unwraps the response', async () => {
  configureAiHub();
  let capturedFormat: Record<string, unknown> | undefined;

  globalThis.fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    capturedFormat = body.text?.format;
    return responsesOk(JSON.stringify({ items: [{ taskId: 'task-1', sentence: 'Бала оқиды.' }] }));
  };

  const raw = await generateGeminiText('Сделай предложение', {
    modelProfile: 'ai-fast',
    responseMimeType: 'application/json',
    responseJsonSchema: DRAFT_ARRAY_SCHEMA,
  });

  assert.equal(capturedFormat?.type, 'json_schema');
  assert.equal((capturedFormat?.schema as Record<string, unknown>)?.type, 'object');
  const parsed = JSON.parse(raw);
  assert.ok(Array.isArray(parsed));
  assert.equal(parsed[0].sentence, 'Бала оқиды.');
});

it('handles AI Hub error codes without unsafe retries', async () => {
  configureAiHub();

  const cases: Array<{ status: number; code: string; details?: Record<string, unknown>; expected: RegExp }> = [
    { status: 401, code: 'KEY_EXPIRED', expected: /недействителен или отозван/ },
    { status: 403, code: 'GROUP_FORBIDDEN', expected: /политикой безопасности/ },
    { status: 409, code: 'IDEMPOTENCY_UNCERTAIN', expected: /неопределённым статусом/ },
    { status: 429, code: 'APP_DAILY_LIMIT_EXCEEDED', details: { next_reset_local: '05:00' }, expected: /Дневной лимит.*05:00/ },
    { status: 503, code: 'EMERGENCY_STOP', expected: /приостановил генерацию/ },
    { status: 504, code: 'UPSTREAM_TIMEOUT', expected: /Превышено время ожидания/ },
  ];

  for (const item of cases) {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return Response.json({ error: { code: item.code, details: item.details } }, { status: item.status });
    };
    await assert.rejects(generateGeminiText('test'), item.expected);
    assert.equal(calls, 1, `Expected 1 call for ${item.code}`);
  }
});

it('rejects incomplete responses and retries transient 502 once with the same Idempotency-Key', async () => {
  configureAiHub();

  globalThis.fetch = async () => Response.json({
    id: 'resp_inc',
    status: 'incomplete',
    incomplete_details: { reason: 'max_output_tokens' },
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"partial":' }] }],
  });
  await assert.rejects(generateGeminiText('test'), /неполный ответ/);

  const keys: string[] = [];
  globalThis.fetch = async (_, init) => {
    keys.push(new Headers(init?.headers).get('idempotency-key') || '');
    if (keys.length === 1) {
      return Response.json({ error: { code: 'BAD_GATEWAY', message: 'Temporary' } }, { status: 502 });
    }
    return responsesOk('Восстановлено');
  };
  const ok = await generateGeminiText('test');
  assert.equal(ok, 'Восстановлено');
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

it('caches explainSentenceWithAI and explainPronunciationWithAI in AsyncStorage and routes models properly', async () => {
  configureAiHub();
  const seenModels: string[] = [];
  let calls = 0;

  globalThis.fetch = async (_, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    seenModels.push(String(body.model));
    if (body.model === 'ai-fast') {
      return responsesOk('кітап → кита́п\nУдарение на последний слог.');
    }
    return responsesOk('**Основа предложения**\nСказуемое: оқиды.');
  };

  const s1 = await explainSentenceWithAI('Бала кітап оқиды.', 'Қазақша', 'Ребёнок читает книгу.', undefined, undefined, 'summary');
  const s2 = await explainSentenceWithAI('Бала кітап оқиды.', 'Қазақша', 'Ребёнок читает книгу.', undefined, undefined, 'summary');
  assert.equal(s1, s2);

  const p1 = await explainPronunciationWithAI('кітап', 'Қазақша', 'книга', undefined, 'short');
  const p2 = await explainPronunciationWithAI('кітап', 'Қазақша', 'книга', undefined, 'short');
  assert.equal(p1, p2);

  assert.equal(calls, 2);
  assert.deepEqual(seenModels, ['ai-text', 'ai-fast']);
});

it('resolves known words from local dictionary and disables background word auditing', async () => {
  configureAiHub();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return responsesOk('{}');
  };

  const translated = await translateSentenceWord(
    { text: 'книга', label: 'Noun', role: 'Object', translation: 'книга', is_in_my_dict: false },
    'book',
    'en',
    'I read a book.',
  );
  assert.equal(translated.ru, 'книга');
  assert.ok(translated.kz);
  assert.equal(calls, 0);

  await auditNextWordInBackground();
  assert.equal(calls, 0);
});

it('formats regular Kazakh word forms locally and orchestrates corpus lookup without OpenAI tools', async () => {
  configureAiHub();
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/responses')) {
      calls++;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.tools, undefined);
      return responsesOk(JSON.stringify({ needsCorpus: true, query: 'Ботагөз', reason: 'Проверка употребления' }));
    }
    // Simulate offline/unavailable Hugging Face search to verify deterministic offline corpus fallback.
    return new Response('unavailable', { status: 503 });
  };

  const formExplanation = await explainWordForm({
    language: 'kz',
    sentence: 'Бала кітап оқыды.',
    token: { text: 'оқыды', label: 'Verb', role: 'Predicate', translation: 'читал', dictionary_form: 'оқу', is_in_my_dict: false },
  });
  assert.match(formExplanation, /Словарная форма: оқу/);
  assert.equal(calls, 0);

  const corpusResult = await orchestrateCorpusLookup('Ботагөз соның қолында тұрып');
  assert.equal(corpusResult.plan.needsCorpus, true);
  assert.ok(corpusResult.examples.length > 0);
  assert.equal(corpusResult.examples[0].sourceType, 'offline_corpus');
  assert.equal(calls, 1);
});

it('preserves Hub failures without ever calling the legacy worker, including an explicit provider override', async () => {
  configureAiHub();
  process.env.EXPO_PUBLIC_GEMINI_PROXY_URL = 'https://proxy.test.invalid/v1/generate';
  for (const [status, code] of [
    [401, 'invalid_api_key'], [403, 'MAX_COST_EXCEEDED'], [429, 'FREE_QUOTA_EXCEEDED'],
    [503, 'EMERGENCY_STOP'], [502, 'UPSTREAM_ERROR'], [504, 'UPSTREAM_TIMEOUT'],
  ] as const) {
    const urls: string[] = [];
    globalThis.fetch = async input => {
      urls.push(String(input));
      return Response.json({ error: { code, message: 'Первичная ошибка' } }, { status });
    };
    await assert.rejects(generateGeminiText('test', {}, 'gemini'),
      error => error instanceof AiHubFatalError && error.code === code && error.statusCode === status);
    assert.deepEqual(urls, ['https://ai-hub.test.invalid/v1/responses']);
  }
  delete process.env.PAPANDA_TEST_AI_HUB_TOKEN;
  globalThis.fetch = async () => assert.fail('The legacy route must not be used when the Hub token is missing');
  await assert.rejects(generateGeminiText('test'), /ИИ не настроен: введите токен AI Hub/);
});

it('attributes the actual Hub model without usage and labels mock responses', async () => {
  configureAiHub();
  globalThis.fetch = async () => Response.json({
    id: 'resp_mock_123', model: 'actual-model', output_text: 'Имитация',
  });
  const answer = await generateGeminiText('test');
  assert.deepEqual(getAiSourceForText(answer), { provider: 'mock', model: 'actual-model', label: 'AI Hub (имитация)' });
});

it('cancels or times out a Hub request without starting a second transport', async t => {
  configureAiHub();
  process.env.EXPO_PUBLIC_GEMINI_PROXY_URL = 'https://proxy.test.invalid/v1/generate';
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  globalThis.fetch = (_, init) => {
    calls++;
    return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => {
      reject(new DOMException('aborted', 'AbortError'));
    }, { once: true }));
  };
  const controller = new AbortController();
  const cancelled = assert.rejects(generateGeminiText('test', {}, undefined, controller.signal), { name: 'AbortError' });
  controller.abort();
  await cancelled;
  const expired = assert.rejects(generateGeminiText('test'),
    error => error instanceof AiHubFatalError && error.code === 'CLIENT_TIMEOUT');
  t.mock.timers.tick(150_000);
  await expired;
  assert.equal(calls, 2);
});

it('refuses cloud requests when Settings have no gateway URL or token', async () => {
  delete process.env.PAPANDA_TEST_AI_HUB_URL;
  delete process.env.PAPANDA_TEST_AI_HUB_TOKEN;
  globalThis.fetch = async () => assert.fail('No request when AI Hub is not configured');
  await assert.rejects(generateGeminiText('Разбери слово', { systemPrompt: 'Ты лингвист.' }), /укажите адрес шлюза и токен AI Hub/);
});
