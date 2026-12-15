import './setup';
import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateGeminiText } from '../src/services/geminiClient';
import { getInstallId } from '../src/services/installId';
import { generateSentenceBatch, sentenceGenerationBatchSize } from '../src/services/sentenceGeneration';
import { DRAFT_ARRAY_SCHEMA, SENTENCE_ARRAY_SCHEMA } from '../src/services/sentencePrompts';
import { QUALITY_VERDICT_SCHEMA } from '../src/services/sentenceQuality';
import { aiHubBody, aiHubInput, aiHubPrompt, aiHubReply, clearTestAiHub, configureTestAiHub } from './aiHubMock';

const originalFetch = globalThis.fetch;
afterEach(async () => {
  globalThis.fetch = originalFetch;
  await clearTestAiHub();
});
const configure = configureTestAiHub;
const draft = { taskId: 'task-1', sentence: 'The train stopped.' };
const annotation = { ...draft, literalTranslation: 'Поезд остановился.', review: { natural: true, taskFit: true, analysisReliable: true }, words: [
  { text: 'The', role: 'Article', dictionary_form: 'the' }, { text: 'train', role: 'Subject', dictionary_form: 'train' },
  { text: 'stopped', role: 'Predicate', dictionary_form: 'stop' },
].map(word => ({ ...word, label: 'tag', translation: 'перевод', clauseIndex: 0, parts: [word.text] })) };
const reply = (data: unknown) => aiHubReply(Array.isArray(data) ? { items: data } : data);
const stageOf = (init?: RequestInit) => aiHubInput(init).split('\n')[0];
const audit = (items: { taskId: string }[]) => items.map(item => ({ taskId: item.taskId,
  natural: true, translation: true, roles: true, morphology: true, chain: true, reason: '' }));

it('concurrent first requests receive one installation id', async () => {
  const ids = await Promise.all(Array.from({ length: 20 }, () => getInstallId()));
  assert.equal(new Set(ids).size, 1);
  assert.match(ids[0], /^[a-z0-9-]{8,64}$/i);
});
it('does not retry an unclassified permanent HTTP error', async () => {
  configure();
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ error: { message: 'Bad request' } }, { status: 400 }); };
  await assert.rejects(generateGeminiText('test'), /отклонил запрос \(400\)/);
  assert.equal(calls, 1);
});

it('coalesces the three pipeline stages and releases the batch afterward, even with no dictionary', async () => {
  configure();
  const stages: string[] = [];
  globalThis.fetch = async (_, init) => {
    const body = aiHubBody(init);
    const stage = stageOf(init);
    stages.push(stage);
    assert.ok((body.text as { format?: { schema?: unknown } } | undefined)?.format?.schema);
    return reply(stage === 'COMPOSE_SENTENCES' ? [draft] : stage === 'REVIEW_AND_ANNOTATE' ? [annotation] : audit([annotation]));
  };
  const first = generateSentenceBatch('en', [], 1);
  const second = generateSentenceBatch('en', [], 1);
  assert.equal(first, second);
  assert.equal((await first).length, 1);
  assert.deepEqual(stages, ['COMPOSE_SENTENCES', 'REVIEW_AND_ANNOTATE', 'AUDIT_SENTENCE_CARDS']);
  await generateSentenceBatch('en', [], 1);
  assert.equal(stages.length, 6);
});

it('routes the three Kazakh archive prompts via the existing schemas on a mocked transport', async () => {
  configure();
  const kzDraft = { taskId: 'task-1', sentence: 'Бала ұйықтады.' };
  const kzCard = {
    ...kzDraft, literalTranslation: 'Ребёнок уснул.', review: { natural: true, taskFit: true, analysisReliable: true },
    words: [
      { text: 'Бала', role: 'Subject', label: 'Noun', dictionary_form: 'бала', translation: 'ребёнок', parts: ['Бала'], clauseIndex: 0 },
      { text: 'ұйықтады', role: 'Predicate', label: 'Verb (Past)', dictionary_form: 'ұйықтау', translation: 'уснул',
        parts: ['ұйықта', 'ды'], clauseIndex: 0 },
    ],
  };
  const stages: string[] = [];
  globalThis.fetch = async (_, init) => {
    const prompt = aiHubPrompt(init);
    const schema = (aiHubBody(init).text as { format: { schema: { properties: { items: { items: { properties: unknown } } } } } }).format.schema.properties.items.items;
    const stage = stageOf(init);
    stages.push(stage);
    assert.match(prompt, /Разбирай современный казахский в кириллице/);
    if (stage === 'COMPOSE_SENTENCES') {
      assert.match(prompt, /Цель этапа DRAFT/);
      assert.deepEqual(Object.keys(schema.properties as object), Object.keys(DRAFT_ARRAY_SCHEMA.items.properties));
      return reply([kzDraft]);
    }
    if (stage === 'REVIEW_AND_ANNOTATE') {
      assert.match(prompt, /^LOCAL_ANALYSIS .*"taskId":"task-1"/m);
      assert.match(prompt, /исходный sentence сохраняется посимвольно/);
      assert.deepEqual(Object.keys(schema.properties as object), Object.keys(SENTENCE_ARRAY_SCHEMA.items.properties));
      return reply([kzCard]);
    }
    assert.match(prompt, /соответствующий результат false/);
    assert.match(prompt, /definitePastAgreement/);
    assert.doesNotMatch(prompt, /analysisReliable|taskFit/);
    assert.deepEqual(Object.keys(schema.properties as object), Object.keys(QUALITY_VERDICT_SCHEMA.items.properties));
    return reply(audit([kzCard]));
  };
  assert.equal((await generateSentenceBatch('kz', [], 1))[0]?.sentence, kzDraft.sentence);
  assert.deepEqual(stages, ['COMPOSE_SENTENCES', 'REVIEW_AND_ANNOTATE', 'AUDIT_SENTENCE_CARDS']);
});
it('rejects a weak review and supplies feedback for one bounded repair round', async () => {
  configure();
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    if (calls === 3) assert.match(aiHubPrompt(init), /не прошла проверку/);
    const stage = stageOf(init);
    if (stage === 'COMPOSE_SENTENCES') return reply([draft]);
    if (stage === 'AUDIT_SENTENCE_CARDS') return reply(audit([annotation]));
    return reply([{ ...annotation, review: { ...annotation.review, natural: calls !== 2 } }]);
  };
  assert.equal((await generateSentenceBatch('en', [], 1)).length, 1);
  assert.equal(calls, 5);
});
it('cannot claim targeted success when the requested word is missing', async () => {
  configure();
  let calls = 0;
  globalThis.fetch = async (_, init) => { calls++; return reply(stageOf(init) === 'COMPOSE_SENTENCES' ? [draft] : [annotation]); };
  await assert.rejects(generateSentenceBatch('en', [], 1, { lemma: 'book' }), /отсутствует запрошенное слово/);
  assert.equal(calls, 4);
});
it('honours an inflected requested lexeme and marks it even outside the existing dictionary', async () => {
  configure();
  let calls = 0;
  globalThis.fetch = async (_, init) => { calls++; const stage = stageOf(init);
    return reply(stage === 'COMPOSE_SENTENCES' ? [draft] : stage === 'REVIEW_AND_ANNOTATE' ? [annotation] : audit([annotation])); };
  const result = await generateSentenceBatch('en', [], 1, { lemma: 'stop' });
  assert.equal(result[0].words[2].dictionary_word, 'stop');
});
it('malformed drafts cannot start annotation requests or unbounded retries', async () => {
  configure();
  let calls = 0;
  globalThis.fetch = async () => { calls++; return reply({ unexpected: true }); };
  await assert.rejects(generateSentenceBatch('en', [], 1), /AI Hub вернул ответ без массива items|Не получены тексты/);
  assert.equal(calls, 1);
});

const chain = [
  [['Mia', 'Subject'], ['reads', 'Predicate']],
  [['Young', 'Attribute_Subject'], ['Mia', 'Subject'], ['reads', 'Predicate']],
  [['Young', 'Attribute_Subject'], ['Mia', 'Subject'], ['reads', 'Predicate'], ['books', 'Object']],
  [['Young', 'Attribute_Subject'], ['Mia', 'Subject'], ['reads', 'Predicate'], ['books', 'Object'], ['outside', 'Circumstance']],
].map((tokens, index) => ({ ...annotation, taskId: `task-${index + 1}`, sentence: tokens.map(([text]) => text).join(' ') + '.',
  words: tokens.map(([text, role]) => ({ text, role, dictionary_form: text.toLowerCase(), label: 'tag', translation: 'перевод', clauseIndex: 0, parts: [text] })) }));

it('generates new cards and a connected series through Hub within each stage budget', async () => {
  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://hub.test.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'test-hub';
  assert.equal(sentenceGenerationBatchSize(5), 5);
  assert.equal(sentenceGenerationBatchSize(20), 10);
  assert.equal(sentenceGenerationBatchSize(8, 'development'), 4);
  const stages: string[] = [];
  let cards = [annotation];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://hub.test.invalid/v1/responses');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.max_output_tokens, 2048);
    assert.equal(body.store, false);
    assert.equal(body.text.format.schema.type, 'object');
    const stage = body.input.split('\n')[0];
    stages.push(stage);
    let items: unknown[];
    if (stage === 'COMPOSE_SENTENCES') {
      items = cards.map(({ taskId, sentence }) => ({ taskId, sentence }));
    } else if (stage === 'REVIEW_AND_ANNOTATE') {
      const drafts = JSON.parse(body.input.match(/^DRAFTS: (.*)$/m)[1]);
      assert.equal(drafts.length, 1);
      items = cards.filter(card => card.taskId === drafts[0].taskId);
    } else {
      assert.equal(stage, 'AUDIT_SENTENCE_CARDS');
      items = audit(cards);
    }
    return Response.json({
      model: body.model === 'ai-text' ? 'test-mini' : 'test-nano',
      output_text: JSON.stringify({ items }),
    });
  };
  const [single] = await generateSentenceBatch('en', [], 1, { lemma: 'stop' });
  assert.equal(single.sentence, annotation.sentence);
  assert.match(single.generationSource!, /Разбор: OpenAI · test-mini/);
  assert.deepEqual(stages.splice(0), ['COMPOSE_SENTENCES', 'REVIEW_AND_ANNOTATE', 'AUDIT_SENTENCE_CARDS']);

  cards = chain;
  const series = await generateSentenceBatch('en', [], 4, undefined, [], undefined, 'development');
  assert.deepEqual(series.map(card => card.chainStep), [0, 1, 2, 3]);
  assert.equal(new Set(series.map(card => card.generationBatchId)).size, 1);
  assert.deepEqual(stages, ['COMPOSE_SENTENCES', ...Array(4).fill('REVIEW_AND_ANNOTATE'), 'AUDIT_SENTENCE_CARDS']);
});

it('keeps audited cards and reports a Hub quota failure during repair', async () => {
  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://hub.test.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'test-hub';
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    if (++calls === 4) {
      return Response.json({ error: { code: 'FREE_QUOTA_EXCEEDED' } }, { status: 429 });
    }
    const stage = JSON.parse(String(init?.body)).input.split('\n')[0];
    return Response.json({ model: 'test-model', output_text: JSON.stringify({
      items: stage === 'AUDIT_SENTENCE_CARDS' ? audit([annotation]) : [annotation],
    }) });
  };
  const warnings: string[] = [];
  const result = await generateSentenceBatch('en', [], 4, undefined, [], undefined, 'independent',
    warning => warnings.push(warning));
  assert.deepEqual(result.map(card => card.sentence), [annotation.sentence]);
  assert.match(warnings[0], /1 из 4.*лимит бесплатных токенов/);
  assert.equal(calls, 4);
});

it('restores development order even when both model responses are reversed', async () => {
  configure();
  globalThis.fetch = async (_, init) => reply(stageOf(init) === 'AUDIT_SENTENCE_CARDS' ? audit(chain).reverse() : [...chain].reverse());
  const result = await generateSentenceBatch('en', [], 4, undefined, [], undefined, 'development');
  assert.deepEqual(result.map(sentence => sentence.sentence), chain.map(item => item.sentence));
});

it('reconsiders the whole chain when an expansion fails and never accepts orphan expansions', async () => {
  configure();
  let composeRound = 0;
  let recheckPrompt = '';
  globalThis.fetch = async (_, init) => {
    const stage = stageOf(init);
    const prompt = aiHubPrompt(init);
    if (stage === 'COMPOSE_SENTENCES') {
      composeRound++;
      if (composeRound === 2) recheckPrompt = prompt;
      return reply(chain);
    }
    if (stage === 'AUDIT_SENTENCE_CARDS') return reply(audit(chain));
    if (composeRound === 1 && prompt.includes('"taskId":"task-2"')) {
      return reply([ { ...chain[1], review: { ...chain[1].review, natural: false } } ]);
    }
    return reply(chain);
  };
  const result = await generateSentenceBatch('en', [], 4, undefined, [], undefined, 'development');
  assert.deepEqual(result.map(sentence => sentence.generationTaskId), chain.map(item => item.taskId));
  assert.equal(composeRound, 2);
  assert.match(recheckPrompt, /task-1/);
  assert.match(recheckPrompt, /Пересоставьте всю связанную серию/);
});

it('rejects a changed participant despite a positive model review', async () => {
  configure();
  const broken = chain.map((item, index) => index === 0 ? item : { ...item,
    sentence: item.sentence.replace('Mia', 'Tom'), words: item.words.map(word => word.text === 'Mia' ? { ...word, text: 'Tom', dictionary_form: 'tom', parts: ['Tom'] } : word) });
  globalThis.fetch = async (_, init) => reply(stageOf(init) === 'AUDIT_SENTENCE_CARDS' ? audit(broken) : broken);
  const result = await generateSentenceBatch('en', [], 4, undefined, [], undefined, 'development');
  assert.deepEqual(result.map(sentence => sentence.generationTaskId), ['task-1']);
});

it('retains the validated prefix when repair fails or produces a shorter different scene', async () => {
  configure();
  for (const failure of ['http', 'empty', 'shorter']) {
    let composeRound = 0;
    globalThis.fetch = async (_, init) => {
      const stage = stageOf(init);
      if (stage === 'COMPOSE_SENTENCES') composeRound++;
      if (composeRound === 1) return reply(stage === 'AUDIT_SENTENCE_CARDS' ? audit(chain.slice(0, 3)) : chain.slice(0, 3));
      if (failure === 'http') return Response.json({ error: { message: 'Unavailable' } }, { status: 503 });
      if (failure === 'empty') return reply([]);
      const shorter = chain.slice(0, 1).map(item => ({ ...item, sentence: 'Tom reads.',
        words: item.words.map(word => word.text === 'Mia' ? { ...word, text: 'Tom', dictionary_form: 'tom', parts: ['Tom'] } : word) }));
      return reply(stage === 'AUDIT_SENTENCE_CARDS' ? audit(shorter) : shorter);
    };
    const result = await generateSentenceBatch('en', [], 4, undefined, [], undefined, 'development');
    assert.deepEqual(result.map(sentence => sentence.sentence), chain.slice(0, 3).map(item => item.sentence), failure);
    assert.equal(composeRound, 2);
  }
});

it('rejects lost details and tense changes even when the model approves the chain', async () => {
  configure();
  for (const change of ['attribute', 'tense']) {
    const broken = chain.map((item, index) => {
      if (index < 2) return item;
      const words = change === 'attribute'
        ? item.words.filter(word => word.text !== 'Young')
        : item.words.map(word => word.text === 'reads' ? { ...word, text: 'read', parts: ['read'] } : word);
      return { ...item, words, sentence: words.map(word => word.text).join(' ') + '.' };
    });
    globalThis.fetch = async (_, init) => reply(stageOf(init) === 'AUDIT_SENTENCE_CARDS' ? audit(broken) : broken);
    const result = await generateSentenceBatch('en', [], 4, undefined, [], undefined, 'development');
    assert.deepEqual(result.map(sentence => sentence.generationTaskId), ['task-1', 'task-2'], change);
  }
});

it('rejects a chain whose unchanged verb surface changes meaning in translation', async () => {
  configure();
  const shifted = chain.map((item, index) => index < 2 ? item : { ...item,
    words: item.words.map(word => word.role === 'Predicate' ? { ...word, translation: 'представляет' } : word) });
  globalThis.fetch = async (_, init) => reply(stageOf(init) === 'AUDIT_SENTENCE_CARDS' ? audit(shifted) : shifted);
  const result = await generateSentenceBatch('en', [], 4, undefined, [], undefined, 'development');
  assert.deepEqual(result.map(sentence => sentence.generationTaskId), ['task-1', 'task-2']);
});

it('does not duplicate a restored chain sentence in an independent repair task', async () => {
  configure();
  let composeRound = 0;
  globalThis.fetch = async (_, init) => {
    const stage = stageOf(init);
    if (stage === 'COMPOSE_SENTENCES') composeRound++;
    const batch = composeRound === 1 ? chain.slice(0, 3) : [{ ...chain[0], taskId: 'task-6' }];
    return reply(stage === 'AUDIT_SENTENCE_CARDS' ? audit(batch) : batch);
  };
  const result = await generateSentenceBatch('en', [], 6, undefined, [], undefined, 'development');
  assert.deepEqual(result.map(sentence => sentence.generationTaskId), ['task-1', 'task-2', 'task-3']);
});

it('passes earlier sentences to composition and rejects repeated text across batches', async () => {
  configure();
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    const prompt = aiHubPrompt(init);
    if (stageOf(init) === 'COMPOSE_SENTENCES') assert.match(prompt, /Avoid exact duplicates: \["The train stopped\."\]/);
    return reply(stageOf(init) === 'COMPOSE_SENTENCES' ? [draft] : [annotation]);
  };
  await assert.rejects(generateSentenceBatch('en', [], 1, undefined, [draft.sentence]), /повтор предложения/);
  assert.equal(calls, 4);
});

it('does not coalesce requests with different sentence histories', async () => {
  configure();
  globalThis.fetch = async (_, init) => reply(stageOf(init) === 'AUDIT_SENTENCE_CARDS' ? audit([annotation]) : [annotation]);
  const first = generateSentenceBatch('en', [], 1, undefined, ['A.']);
  const second = generateSentenceBatch('en', [], 1, undefined, ['B.']);
  assert.notEqual(first, second);
  await Promise.all([first, second]);
});

it('accepts a natural question for a requested question word', async () => {
  configure();
  const question = { ...annotation, sentence: 'Why wait?', words: [
    { ...annotation.words[0], text: 'Why', parts: ['Why'], role: 'Circumstance', dictionary_form: 'why' },
    { ...annotation.words[2], text: 'wait', parts: ['wait'], dictionary_form: 'wait' },
  ] };
  globalThis.fetch = async (_, init) => reply(stageOf(init) === 'AUDIT_SENTENCE_CARDS' ? audit([question]) : [question]);
  assert.equal((await generateSentenceBatch('en', [], 1, { lemma: 'why' }))[0].sentence, 'Why wait?');
  await assert.rejects(generateSentenceBatch('en', [], 1), /вопросительный знак/);
});

it('withholds a fluent-looking card when the independent audit finds a translation defect', async () => {
  configure();
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    const stage = stageOf(init);
    if (calls === 4) assert.match(aiHubPrompt(init), /translation:/);
    if (stage === 'COMPOSE_SENTENCES') return reply([draft]);
    if (stage === 'REVIEW_AND_ANNOTATE') return reply([annotation]);
    return reply([{ ...audit([annotation])[0], translation: calls !== 3, reason: 'Смена значения при переводе.' }]);
  };
  assert.equal((await generateSentenceBatch('en', [], 1)).length, 1);
  assert.equal(calls, 6);
});

it('does not feed random dictionary words into ordinary composition', async () => {
  configure();
  globalThis.fetch = async (_, init) => {
    const stage = stageOf(init);
    const prompt = aiHubPrompt(init);
    if (stage === 'COMPOSE_SENTENCES') {
      assert.doesNotMatch(prompt, /"lemma":"operation"/);
      assert.match(prompt, /Requested word hint, if any: \[\]/);
    }
    return reply(stage === 'COMPOSE_SENTENCES' ? [draft] : stage === 'REVIEW_AND_ANNOTATE' ? [annotation] : audit([annotation]));
  };
  await generateSentenceBatch('en', [{ eng: 'operation', ru: 'операция', count: 0, is_learned: 0 }], 1);
});

it('does not spend a second full pipeline to fill an optional card after the curriculum chain is complete', async () => {
  configure();
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    const stage = stageOf(init);
    return reply(stage === 'AUDIT_SENTENCE_CARDS' ? audit(chain) : chain);
  };
  const result = await generateSentenceBatch('en', [], 5, undefined, [], undefined, 'development');
  assert.deepEqual(result.map(sentence => sentence.generationTaskId), ['task-1', 'task-2', 'task-3', 'task-4']);
  assert.equal(calls, 6);
});
import { cancelGenerations, generationContext, useGenerationStatus, abortableDelay, isAbortError } from '../src/services/generationControl';

it('external cancellation aborts the network request without retrying', async () => {
  configure();
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    return new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      controller.abort();
    });
  };
  await assert.rejects(generateGeminiText('test', {}, undefined, controller.signal), isAbortError);
  assert.equal(calls, 1);
});

it('cancellation interrupts backoff promptly', async () => {
  const controller = new AbortController();
  const delay = abortableDelay(60000, controller.signal);
  controller.abort();
  await assert.rejects(delay, isAbortError);
});

it('cancelled batches reject even if the provider returns late and new work gets a fresh context', async () => {
  configure();
  cancelGenerations();
  let release!: (response: Response) => void;
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  globalThis.fetch = async () => { entered(); return new Promise<Response>(resolve => { release = resolve; }); };
  const old = generationContext('en');
  const pending = generateSentenceBatch('en', [], 1);
  await started;
  assert.ok(useGenerationStatus.getState().phases.en);
  cancelGenerations('en');
  release(reply([draft]));
  await assert.rejects(pending, isAbortError);
  assert.equal(useGenerationStatus.getState().phases.en, '');
  assert.ok(old.signal.aborted);
  assert.notEqual(generationContext('en').version, old.version);
  globalThis.fetch = async (_, init) => reply(stageOf(init) === 'COMPOSE_SENTENCES' ? [draft] : stageOf(init) === 'REVIEW_AND_ANNOTATE' ? [annotation] : audit([annotation]));
  assert.equal((await generateSentenceBatch('en', [], 1)).length, 1);
  assert.equal(useGenerationStatus.getState().phases.en, '');
});

it('workshop cancellation reaches transport without cancelling shared language work', async () => {
  configure();
  const controller = new AbortController();
  const context = generationContext('en');
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    return new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      controller.abort();
    });
  };
  await assert.rejects(generateSentenceBatch('en', [], 1, undefined, [], { signal: controller.signal, phase: () => {} }), isAbortError);
  assert.equal(calls, 1);
  assert.equal(context.signal.aborted, false);
});

it('already cancelled workshop tasks make no network request', async () => {
  configure();
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  globalThis.fetch = async () => { calls++; return reply([]); };
  await assert.rejects(generateSentenceBatch('en', [], 1, undefined, [], { signal: controller.signal, phase: () => {} }), isAbortError);
  assert.equal(calls, 0);
});

it('global cancellation also stops an independently owned workshop batch', async () => {
  configure();
  const controller = new AbortController();
  globalThis.fetch = async (_, init) => new Promise<Response>((_, reject) => {
    init!.signal!.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    cancelGenerations();
  });
  await assert.rejects(generateSentenceBatch('en', [], 1, undefined, [], { signal: controller.signal, phase: () => {} }), isAbortError);
});

it('ordinary batches accept independent participants without chain metadata', async () => {
  configure();
  const people = ['Mia', 'Tom', 'Anna', 'Ben'];
  const cards = chain.map((item, i) => ({ ...item,
    sentence: item.sentence.replace('Mia', people[i]),
    words: item.words.map(word => word.text === 'Mia' ? { ...word, text: people[i], dictionary_form: people[i].toLowerCase(), parts: [people[i]] } : word),
  }));
  globalThis.fetch = async (_, init) => {
    if (stageOf(init) === 'COMPOSE_SENTENCES') {
      const prompt = aiHubPrompt(init);
      assert.doesNotMatch(prompt, /"develops"|BACKWARDS/);
    }
    return reply(stageOf(init) === 'AUDIT_SENTENCE_CARDS' ? audit(cards) : cards);
  };
  const result = await generateSentenceBatch('en', [], 4);
  assert.equal(result.length, 4);
  assert.ok(result.every(card => card.chainStep === undefined));
});

it('does not coalesce ordinary and workshop generation', async () => {
  configure();
  globalThis.fetch = async (_, init) => reply(stageOf(init) === 'AUDIT_SENTENCE_CARDS' ? audit(chain) : chain);
  const ordinary = generateSentenceBatch('en', [], 4);
  const workshop = generateSentenceBatch('en', [], 4, undefined, [], undefined, 'development');
  assert.notEqual(ordinary, workshop);
  const [independent, growing] = await Promise.all([ordinary, workshop]);
  assert.ok(independent.every(card => card.chainStep === undefined));
  assert.deepEqual(growing.map(card => card.chainStep), [0, 1, 2, 3]);
});

it('keeps response contracts and separates past and negative goals in Kazakh prompts', async () => {
  const { buildSentenceGenerationPrompt, buildSentenceAnnotationPrompt } = await import('../src/services/sentencePrompts');
  const past = [{ id: 'task-1', focus: 'core', goal: 'Прошедшее', tense: 'past' }] as const;
  const negative = [{ id: 'task-1', focus: 'negative', goal: 'Отрицание' }] as const;
  assert.deepEqual(DRAFT_ARRAY_SCHEMA.items.required, ['taskId', 'sentence']);
  assert.deepEqual([...SENTENCE_ARRAY_SCHEMA.items.required].sort(), ['literalTranslation', 'review', 'sentence', 'taskId', 'words']);
  assert.deepEqual(QUALITY_VERDICT_SCHEMA.items.required, ['taskId', 'natural', 'translation', 'roles', 'morphology', 'chain', 'reason']);
  const compose = buildSentenceGenerationPrompt('kz', [], 1, [], undefined, [...past]);
  assert.match(compose, /definitePastAgreement/);
  assert.doesNotMatch(compose, /verbNegation/);
  const annotate = buildSentenceAnnotationPrompt('kz', [...negative], [{ taskId: 'task-1', sentence: 'Ол келмейді.' }]);
  assert.match(annotate, /verbNegation/);
  assert.doesNotMatch(annotate, /definitePastAgreement/);
  assert.doesNotMatch(buildSentenceAnnotationPrompt('en', [...negative], [draft]), /verbNegation|LOCAL_ANALYSIS/);
});
