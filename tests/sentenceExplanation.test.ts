import './setup';
import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { explainSentenceWithAI } from '../src/services/aiService';
import type { Token } from '../src/models/types';
import { aiHubPrompt, aiHubReply, clearTestAiHub, configureTestAiHub } from './aiHubMock';

const originalFetch = globalThis.fetch;
afterEach(async () => {
  globalThis.fetch = originalFetch;
  await clearTestAiHub();
});

it('loads the summary separately, reuses both sections, and invalidates edited context', async () => {
  configureTestAiHub();
  const requests: string[] = [];
  globalThis.fetch = async (_, init) => {
    const prompt = aiHubPrompt(init);
    requests.push(prompt);
    return aiHubReply(prompt.includes('нужен только раздел «Подробности»') ? '**Подробности**\nСлова и окончания.' : '**Основа предложения**\nПтицы летают.');
  };
  const tokens: Token[] = [{ text: 'Birds', role: 'Subject', label: 'существительное', translation: 'птицы', is_in_my_dict: false }];
  const load = (section: 'summary' | 'details', translation = 'Птицы летают.', words = tokens, signal?: AbortSignal) =>
    explainSentenceWithAI('Birds fly.', 'English', translation, words, signal, section);
  const summary = await load('summary');
  assert.equal(requests.length, 1, 'Details must not be requested before expansion');
  assert.match(requests[0], /нужен только раздел «Основа предложения»/);
  assert.match(requests[0], /ДИАЛЕКТИЧЕСКИЙ ЛИНГВИСТ-ФИЛОЛОГ/);
  assert.match(requests[0], /достоверное историческое объяснение/);
  assert.match(requests[0], /ЯЗЫКОВОЙ ПРОФИЛЬ \(АНГЛИЙСКИЙ/);
  const details = await load('details');
  assert.match(requests[1], /Не повторяй раздел «Основа предложения»/);
  assert.equal(await load('summary'), summary);
  assert.equal(await load('details'), details);
  assert.equal(requests.length, 2, 'Returning to a sentence must reuse both sections');
  await load('summary', 'Птички летят.');
  await load('summary', undefined, [{ ...tokens[0], label: 'новая разметка' }]);
  assert.equal(requests.length, 4);
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(load('summary', undefined, tokens, cancelled.signal), { name: 'AbortError' });
  assert.equal(requests.length, 4);
});

it('does not cache failed or cancelled explanation requests', async () => {
  configureTestAiHub();
  let calls = 0;
  const controller = new AbortController();
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return Response.json({ error: { message: 'Unavailable' } }, { status: 503 });
    if (calls === 2) controller.abort();
    return aiHubReply('Готовый разбор.');
  };
  const load = (signal?: AbortSignal) => explainSentenceWithAI('Dogs run.', 'English', 'Собаки бегут.', undefined, signal, 'summary');
  await assert.rejects(load(), /временно недоступен/);
  await assert.rejects(load(controller.signal), { name: 'AbortError' });
  assert.equal(await load(), 'Готовый разбор.');
  assert.equal(calls, 3);
});
