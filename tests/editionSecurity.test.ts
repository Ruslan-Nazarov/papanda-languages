import './setup';
import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatAiHubError, getAiHubBaseUrl, getAiHubToken, isAiHubConfigured } from '../src/services/aiHubClient';
import { aiUnavailableMessage, generateGeminiText, getAiAvailability, isGeminiConfigured } from '../src/services/geminiClient';
import {
  deleteAiHubCredentials,
  describeStoredToken,
  normalizeAiHubBaseUrl,
  normalizeAiHubToken,
  saveAiHubBaseUrl,
  saveAiHubToken,
} from '../src/services/aiHubCredentials';

const KEYS = [
  'EXPO_PUBLIC_AI_HUB_URL',
  'EXPO_PUBLIC_GEMINI_PROXY_URL',
  'EXPO_PUBLIC_PAPANDA_EDITION',
  'PAPANDA_TEST_AI_HUB_TOKEN',
  'PAPANDA_TEST_AI_HUB_URL',
];
const original = KEYS.map(key => process.env[key]);
const originalFetch = globalThis.fetch;

afterEach(async () => {
  KEYS.forEach((key, index) => {
    if (original[index] === undefined) delete process.env[key]; else process.env[key] = original[index];
  });
  globalThis.fetch = originalFetch;
  await deleteAiHubCredentials();
});

const clearEnv = () => KEYS.forEach(key => delete process.env[key]);

it('has no built-in gateway: an unconfigured build keeps AI off and ignores EXPO_PUBLIC_* gateway vars', async () => {
  clearEnv();
  process.env.EXPO_PUBLIC_AI_HUB_URL = 'https://hub.test.invalid/v1';
  process.env.EXPO_PUBLIC_GEMINI_PROXY_URL = 'https://proxy.test.invalid/v1/generate';
  assert.equal(getAiHubBaseUrl(), undefined);
  assert.equal(getAiHubToken(), undefined);
  assert.equal(isAiHubConfigured(), false);
  assert.equal(isGeminiConfigured(), false);
  assert.equal(getAiAvailability(), 'not-configured');
  globalThis.fetch = async () => assert.fail('No request when gateway settings are not configured');
  await assert.rejects(generateGeminiText('test'), /укажите адрес шлюза и токен AI Hub/);
});

it('needs both gateway URL and token saved in Settings before contacting AI Hub', async () => {
  clearEnv();
  const savedUrl = await saveAiHubBaseUrl('https://hub.test.invalid/v1/responses/');
  assert.deepEqual(savedUrl, { ok: true, persisted: false });
  assert.equal(getAiHubBaseUrl(), 'https://hub.test.invalid/v1');
  assert.equal(getAiAvailability(), 'needs-token');
  assert.equal(isGeminiConfigured(), false);
  globalThis.fetch = async () => assert.fail('No request without a token');
  await assert.rejects(generateGeminiText('test'), /введите токен AI Hub/);

  const savedToken = await saveAiHubToken('  Bearer fg_cloud_example_token_for_tests_0001  ');
  assert.deepEqual(savedToken, { ok: true, persisted: false });
  assert.equal(getAiHubToken(), 'fg_cloud_example_token_for_tests_0001');
  assert.equal(describeStoredToken(), '…0001');
  assert.equal(getAiAvailability(), 'ready');

  await deleteAiHubCredentials();
  assert.equal(getAiHubBaseUrl(), undefined);
  assert.equal(getAiHubToken(), undefined);
  assert.equal(getAiAvailability(), 'not-configured');
});

it('rejects malformed tokens and gateway URLs', async () => {
  assert.equal(normalizeAiHubToken(''), null);
  assert.equal(normalizeAiHubToken('short'), null);
  assert.equal(normalizeAiHubToken('fg_cloud_with space inside_000000'), null);
  assert.deepEqual(await saveAiHubToken('not a token'), { ok: false, reason: 'format' });

  assert.equal(normalizeAiHubBaseUrl(''), null);
  assert.equal(normalizeAiHubBaseUrl('hub.test.invalid/v1'), null);
  assert.equal(normalizeAiHubBaseUrl('ftp://hub.test.invalid/v1'), null);
  assert.equal(normalizeAiHubBaseUrl('https://hub.test.invalid/v1/responses'), 'https://hub.test.invalid/v1');
  assert.deepEqual(await saveAiHubBaseUrl('not a url'), { ok: false, reason: 'format' });
});

it('shows general gateway texts with a code instead of the gateway wording', () => {
  const internal = 'Последняя сверка завершилась со статусом incomplete. Реальные запросы заблокированы.';
  for (const code of ['RECONCILIATION_UNSUCCESSFUL', 'RECONCILIATION_STALE', 'EMERGENCY_STOP', 'SAFETY_LOCK']) {
    const result = formatAiHubError(503, { error: { code, message: internal } });
    assert.doesNotMatch(result.message, /сверка завершилась/);
    assert.match(result.message, /ИИ временно недоступен/);
    assert.match(result.message, new RegExp(`Код: ${code}`));
  }
  assert.match(formatAiHubError(401, { error: { code: 'UNAUTHORIZED', message: internal } }).message, /Обновите его в Настройках/);
  assert.doesNotMatch(formatAiHubError(400, { error: { code: 'X', message: internal } }).message, /сверка/);
});

it('source code never reads gateway URLs, tokens, or editions from EXPO_PUBLIC_* variables or embeds workers.dev', () => {
  const root = path.join(__dirname, '..', 'src');
  const files: string[] = [];
  const walk = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full); else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
  });
  walk(root);
  const offenders = files.filter(file =>
    /EXPO_PUBLIC_[A-Z_]*(TOKEN|AI_HUB_URL|GEMINI_PROXY_URL|PAPANDA_EDITION)|DEFAULT_AI_HUB_URL|workers\.dev/.test(
      fs.readFileSync(file, 'utf8')
    )
  );
  assert.deepEqual(offenders, []);
  assert.equal(aiUnavailableMessage('not-configured').includes('Настройки'), true);
});
