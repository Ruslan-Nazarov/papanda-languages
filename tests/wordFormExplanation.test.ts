import './setup';
import { afterEach, beforeEach, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { explainStructuredWordForm, explainWordForm, discussWordForm, WordFormContext } from '../src/services/wordFormExplanation';
import { contrastReading, grammarFor, localWordForm, mergeWordFormSuggestion, variantConditions } from '../src/services/wordFormGrammar';
import { isBookLocation } from '../src/services/bookService';
import { aiHubBody, aiHubPrompt, aiHubReply, clearTestAiHub, configureTestAiHub } from './aiHubMock';

const originalFetch = globalThis.fetch;
const originalGetItem = window.localStorage.getItem;
const originalSetItem = window.localStorage.setItem;
const originalRemoveItem = window.localStorage.removeItem;
let saved: Map<string, string>;
beforeEach(() => {
  configureTestAiHub();
  saved = new Map<string, string>();
  window.localStorage.getItem = key => saved.get(key) ?? null;
  window.localStorage.setItem = (key, value) => { saved.set(key, value); };
  window.localStorage.removeItem = key => { saved.delete(key); };
  mock.method(AsyncStorage, 'getAllKeys', async () => [...saved.keys()]);
});
afterEach(async () => {
  globalThis.fetch = originalFetch;
  window.localStorage.getItem = originalGetItem;
  window.localStorage.setItem = originalSetItem;
  window.localStorage.removeItem = originalRemoveItem;
  mock.restoreAll();
  await clearTestAiHub();
});
const context: WordFormContext = {
  sentence: 'I cuochi cucinano.', language: 'Italiano',
  token: { text: 'cuochi', dictionary_form: 'cuoco', parts: ['cuoch', 'i'], translation: 'повара', label: '', role: 'Subject', is_in_my_dict: false },
};

it('keeps the legacy migration but never serves unversioned answers as current or changes progress', async () => {
  const { language, sentence, token } = context;
  const key = JSON.stringify([language, sentence, token.text, token.dictionary_form,
    token.translation, token.role, token.label, 0, token.parts]);
  saved.set('papanda-word-form-v1:' + key, 'Старый ответ.');
  saved.set('papanda-word-form-v2:' + key, 'Подходящий ответ.');
  saved.set('papanda-storage', 'Прогресс пользователя.');
  await clearTestAiHub();

  assert.equal(await explainWordForm(context), '');
  assert.match(saved.get('papanda-word-form-cache-v3')!, /Подходящий ответ/);
  assert.deepEqual([...saved.keys()], ['papanda-storage', 'papanda-word-form-cache-v3']);
  assert.equal(saved.get('papanda-storage'), 'Прогресс пользователя.');
});

it('explains the displayed inflected form with its lemma and full sentence context', async () => {
  globalThis.fetch = async (_, init) => {
    const body = aiHubBody(init);
    const prompt = aiHubPrompt(init);
    const payload = JSON.parse(prompt.slice(prompt.indexOf('{')));
    assert.deepEqual(payload, { context });
    assert.match(prompt, /ровно два коротких пункта/);
    assert.match(prompt, /падеж и падежные вопросы/);
    assert.match(prompt, /ДИАЛЕКТИЧЕСКИЙ ЛИНГВИСТ-ФИЛОЛОГ/);
    assert.match(prompt, /ЯЗЫКОВОЙ ПРОФИЛЬ \(ИТАЛЬЯНСКИЙ/);
    assert.match(prompt, /достоверное историческое объяснение/);
    assert.match(prompt, /Не добавляй похожие слова, другие формы для сравнения/);
    assert.doesNotMatch(prompt, /Не путать с:/);
    assert.match(prompt, /Морфологическая точность/);
    assert.match(prompt, /\*\*тербел\*\* \+ \*\*-іп\*\*/);
    assert.equal(body.max_output_tokens, 1536);
    return aiHubReply('cuoco → cuochi: множественное число, -i; h сохраняет звук /k/.');
  };
  assert.match(await explainWordForm(context), /cuoco → cuochi/);
});

it('ignores the cached explanation with spurious soffiare forms and stores the new answer', async () => {
  const sentence = 'Il vento soffia.';
  const token = {
    text: 'soffia', dictionary_form: 'soffiare', parts: ['soffi', 'a'],
    translation: 'дует', label: '', role: 'Predicate', is_in_my_dict: false,
  } satisfies WordFormContext['token'];
  const italian = { ...context, sentence, token };
  const legacyKey = 'papanda-word-form-v1:' + JSON.stringify([
    italian.language, sentence, token.text, token.dictionary_form,
    token.translation, token.role, token.label, 0, token.parts,
  ]);
  window.localStorage.setItem(legacyKey, 'Основа soff- + -ia. Не путать с: soffii (прошедшее время).');

  const corrected = '- **soffiare** — дуть.\n- **soffi** + **-a**: 3-е лицо единственного числа, настоящее время изъявительного наклонения. Подлежащее — **il vento**.';
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    const prompt = aiHubPrompt(init);
    assert.deepEqual(JSON.parse(prompt.slice(prompt.indexOf('{'))), { context: italian });
    return aiHubReply(corrected);
  };
  assert.equal(await explainWordForm(italian), corrected);
  await clearTestAiHub();
  assert.equal(await explainWordForm(italian), corrected);
  assert.equal(calls, 1);
});

it('reuses a stored answer offline and keeps distinct sentences separate', async () => {
  let calls = 0;
  globalThis.fetch = async () => aiHubReply(`Объяснение ${++calls}`);
  assert.equal(await explainWordForm(context), 'Объяснение 1');
  assert.equal(await explainWordForm({ ...context, sentence: 'Vedo i cuochi.' }), 'Объяснение 2');
  await clearTestAiHub();
  const savedToDictionary = { ...context, token: { ...context.token, is_in_my_dict: true } };
  assert.equal(await explainWordForm(savedToDictionary), 'Объяснение 1');
  assert.equal(await explainWordForm({ ...context, sentence: 'Conosco i cuochi.' }), '');
  assert.equal(calls, 2);
});

it('separates identical words by position, neighbour analysis and selected reading across a cache hit', async () => {
  let calls = 0;
  globalThis.fetch = async () => aiHubReply(`Ответ ${++calls}`);
  const pair = { ...context, sentence: 'Cuochi, cuochi!', index: 0, tokens: [context.token, context.token] };
  const next = { ...pair, index: 1 };
  assert.equal(await explainWordForm(pair), 'Ответ 1');
  assert.equal(await explainWordForm(next), 'Ответ 2');
  assert.equal(await explainWordForm({ ...next, tokens: [{ ...context.token, parts: ['cuochi'] }, context.token] }), 'Ответ 3');
  assert.equal(await explainWordForm({ ...next, evidence: { selected: { index: 1, readingId: 'other' } } }), 'Ответ 4');
  assert.equal(await explainWordForm(pair), 'Ответ 1');
  assert.equal(calls, 4);
});

it('does not retry a legacy quota response even without a retryable flag', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ error: { code: 'RATE_LIMIT', message: 'quota' } }, { status: 429 }); };
  await assert.rejects(explainWordForm(context), /RATE_LIMIT|Слишком много запросов|quota/);
  assert.equal(calls, 1);
});

it('evicts earlier explanations when the serialized cache reaches its size limit', async () => {
  const contexts = Array.from({ length: 8 }, (_, index) => ({ ...context, sentence: `I cuochi cucinano. ${index}` }));
  const answer = 'я'.repeat(12_000);
  globalThis.fetch = async () => aiHubReply(answer);
  await Promise.all(contexts.map(entry => explainWordForm(entry)));

  await clearTestAiHub();
  assert.ok(saved.get('papanda-word-form-cache-v3')!.length <= 64 * 1024);
  assert.equal(await explainWordForm(contexts[0]), '');
  assert.equal(await explainWordForm(contexts[7]), answer);
});

it('shares one request and keeps it running for the open reader', async () => {
  const request = new AbortController();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    request.abort();
    return aiHubReply('Общее объяснение');
  };
  const closed = explainWordForm(context, request.signal);
  const open = explainWordForm(context);
  await assert.rejects(closed, { name: 'AbortError' });
  assert.equal(await open, 'Общее объяснение');
  assert.equal(calls, 1);
});

it('allows a fresh request after an explanation fails', async () => {
  globalThis.fetch = async () => Response.json({ error: { message: 'Сервис недоступен' } }, { status: 503 });
  await assert.rejects(explainWordForm(context), /временно недоступен/);
  globalThis.fetch = async () => aiHubReply('Успешный ответ');
  assert.equal(await explainWordForm(context), 'Успешный ответ');
});

it('discards a late explanation when the word window is closed', async () => {
  const request = new AbortController();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    request.abort();
    return aiHubReply('Поздний ответ');
  };
  await assert.rejects(explainWordForm(context, request.signal), { name: 'AbortError' });
  await assert.rejects(explainWordForm(context, request.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
  globalThis.fetch = async () => aiHubReply('Новый ответ');
  assert.equal(await explainWordForm(context), 'Новый ответ');
});

it('sends the word form context, prior explanation, turns and follow-up question', async () => {
  const history = [
    { role: 'user' as const, text: 'Почему -i, а не -e?' },
    { role: 'assistant' as const, text: 'Потому что cuoco мужского рода.' },
  ];
  const discussionContext = { ...context, explanation: 'cuoco → cuochi' };
  globalThis.fetch = async (_, init) => {
    const prompt = aiHubPrompt(init);
    const payload = JSON.parse(prompt.slice(prompt.indexOf('{')));
    assert.deepEqual(payload, { context: discussionContext, history, question: 'А буква h зачем?' });
    return aiHubReply('Буква h сохраняет твердый звук [k].');
  };
  const reply = await discussWordForm(discussionContext, history, ' А буква h зачем? ');
  assert.equal(reply, 'Буква h сохраняет твердый звук [k].');
});

it('rejects empty or oversized questions and honors abort signal for word form discussion', async () => {
  let calls = 0;
  const request = new AbortController();
  globalThis.fetch = async () => { calls++; request.abort(); return aiHubReply('Поздний ответ'); };
  assert.throws(() => discussWordForm(context, [], '   '), /Введите вопрос/);
  assert.equal(calls, 0);
  assert.throws(() => discussWordForm(context, [], 'a'.repeat(2001)), /2000/);
  await assert.rejects(discussWordForm(context, [], 'Вопрос', request.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
});

it('bounds long word form discussions to recent turns', async () => {
  const history = Array.from({ length: 40 }, (_, index) => ({
    role: index % 2 ? 'assistant' as const : 'user' as const,
    text: `${index}: ` + 'x'.repeat(1000),
  }));
  globalThis.fetch = async (_, init) => {
    const prompt = aiHubPrompt(init);
    const payload = JSON.parse(prompt.slice(prompt.indexOf('{')));
    assert.ok(prompt.length < 60000);
    assert.deepEqual(payload.history, history.slice(-4));
    assert.equal(payload.history[0].role, 'user');
    return aiHubReply('Ответ.');
  };
  await discussWordForm(context, history, 'Вопрос');
  assert.equal(history.length, 40);
});

const kz = (text: string, dictionary_form: string, role: WordFormContext['token']['role'], sentence = text, translation = ''): WordFormContext => ({
  language: 'Қазақша', sentence,
  token: { text, dictionary_form, role, translation, label: '', is_in_my_dict: false },
});

it('resolves the requested Kazakh forms with the textbook distinctions and visible surface spelling', () => {
  const fixtures = [
    [kz('кітапты', 'кітап', 'Object', 'Ол кітапты оқыды.'), [['кітап', 'ты']], 'accusative'],
    [kz('мектепті', 'мектеп', 'Object', 'Ол мектепті көрді.'), [['мектеп', 'ті']], 'accusative'],
    [kz('кітаптарымды', 'кітап', 'Object', 'Ол кітаптарымды оқыды.'), [['кітап', 'тар', 'ым', 'ды']], 'accusative'],
    [kz('оқиды', 'оқу', 'Predicate', 'Ол күнде оқиды.'), [['оқ', 'и', 'ды']], 'presentFuture'],
    [kz('оқып отыр', 'оқу', 'Predicate', 'Бала кітап оқып отыр.'), [['оқы', 'п'], ['отыр', '']], 'actualPresent'],
    [kz('оқыды', 'оқу', 'Predicate', 'Ол кеше оқыды.'), [['оқы', 'ды', '']], 'definitePast'],
    [kz('оқыған', 'оқу', 'Predicate', 'Ол бұл кітапты оқыған.'), [['оқы', 'ған', '']], 'remotePast'],
    [kz('барған', 'бару', 'Attribute_Object', 'Мен барған жер алыста.'), [['бар', 'ған']], 'participlePast'],
    [kz('келіп жатыр', 'келу', 'Predicate', 'Ол келіп жатыр.'), [['кел', 'іп'], ['жатыр', '']], 'actualPresent'],
    [kz('бармаған', 'бару', 'Predicate', 'Ол сол жерге бармаған.'), [['бар', 'ма', 'ған', '']], 'remotePast'],
    [kz('таудың', 'тау', 'Attribute_Subject', 'Таудың басы көрінді.'), [['тау', 'дың']], 'genitive'],
  ] as const;
  for (const [input, expected, rule] of fixtures) {
    const result = localWordForm(input);
    assert.equal(result.readings.length, 1, input.token.text);
    const [reading] = result.readings;
    assert.deepEqual(reading.words.map(word => word.map(part => part.text)), expected, input.token.text);
    assert.equal(reading.constructionId || reading.ruleId, rule);
  }
  const reading = localWordForm(fixtures[3][0]).readings[0];
  assert.match(reading.words[0][1].note!, /оқы \+ й \+ ды/);
  assert.equal(reading.words[0][2].ruleId, 'personPresent');
  assert.equal(localWordForm(fixtures[5][0]).readings[0].words[0][1].ruleId, 'definitePast');

  const grammar = grammarFor('kk')!;
  const variants = grammar.paradigms.get('accusative')!.rows;
  const hard = localWordForm(fixtures[0][0]).readings[0].words[0][1];
  const soft = localWordForm(fixtures[1][0]).readings[0].words[0][1];
  assert.deepEqual(variantConditions(variants[hard.variant!]), [
    'Твёрдый ряд (последняя гласная основы: а, о, ұ, ы)',
    'После глухого согласного или б, в, г, ғ, д',
  ]);
  assert.match(variantConditions(variants[soft.variant!]).join(' '), /Мягкий ряд/);
  assert.equal(variants[soft.variant!].example, 'мектепті');
  assert.equal(localWordForm(kz('кітапті', 'кітап', 'Object')).readings.length, 0);
  assert.equal(localWordForm(kz('кітапым', 'кітап', 'Subject')).readings.length, 0);
  assert.match(localWordForm(kz('кітабым', 'кітап', 'Subject')).readings[0].words[0][0].note!, /кітап → кітаб/);
});

it('matches examples from the source book and keeps unresolved readings available', () => {
  for (const [input, rule] of [
    [kz('балалар', 'бала', 'Subject'), 'plural'],
    [kz('үйі', 'үй', 'Subject', 'Оның үйі.'), 'poss3'],
    [kz('құжатты', 'құжат', 'Object', 'Сіз құжатты тексердіңіз.'), 'accusative'],
    [kz('жазады', 'жазу', 'Predicate', 'Ол кітап жазады.'), 'presentFuture'],
    [kz('жазған', 'жазу', 'Attribute_Subject', 'Жазған адам'), 'participlePast'],
    [kz('күліп', 'күлу', 'Circumstance', 'Ол күліп кірді.'), 'converbP'],
    [kz('оқи аламын', 'оқу', 'Predicate', 'Мен оқи аламын.'), 'modalAbility'],
    [kz('күтіп тұр', 'күту', 'Predicate', 'Ол күтіп тұр.'), 'actualPresent'],
    [kz('аудармады', 'аудару', 'Predicate', 'Ол мәтінді аудармады.'), 'definitePast'],
  ] as const) {
    const result = localWordForm(input);
    assert.equal(result.readings[0]?.constructionId || result.readings[0]?.ruleId, rule, input.token.text);
  }
  const ambiguous = localWordForm(kz('барған', 'бару', 'Other'));
  assert.deepEqual(ambiguous.readings.map(reading => reading.ruleId), ['remotePast', 'participlePast']);
  assert.ok(ambiguous.uncertainty);
  const grammar = grammarFor('kz')!;
  assert.ok(Array.from(grammar.sources.values()).every(isBookLocation));
  assert.ok(Array.from(grammar.examples.values()).every(example => grammar.sources.has(example.sourceId)));
});

it('uses the complete construction when either adjacent token opens the window', async () => {
  const sentence = 'Ол сабақ оқып отыр.';
  const head = kz('оқып', 'оқу', 'Predicate', sentence, 'учит');
  const aux = kz('отыр', 'отыру', 'Predicate', sentence, '(сидит)');
  aux.token.label = 'Auxiliary';
  globalThis.fetch = async () => assert.fail('a verified form with a contextual translation should not use AI');
  for (const input of [{ ...head, neighbours: { after: aux.token } }, { ...aux, neighbours: { before: head.token } }]) {
    const answer = await explainStructuredWordForm(input);
    assert.equal(answer.text, 'оқып отыр');
    assert.equal(answer.translation, 'учит сейчас');
    assert.equal(answer.readings[0].constructionId, 'actualPresent');
    assert.equal(answer.readings[0].words[1][0].translation, undefined);
  }
});

it('resolves both forms from the rain sentence locally, including a stale or missing verb lemma', async () => {
  const sentence = 'Жаңбыр қатты жауды, бірақ балалар далада ойнады.';
  globalThis.fetch = async () => assert.fail('both forms already have a local analysis and translation');
  for (const lemma of ['жауу', 'жауды', '']) {
    const answer = await explainStructuredWordForm(kz('жауды,', lemma, 'Predicate', sentence, 'шёл'));
    assert.equal(answer.translation, 'шёл');
    assert.equal(answer.readings.length, 1);
    const [reading] = answer.readings;
    assert.equal(reading.lemma, 'жауу');
    assert.equal(reading.ruleId, 'definitePast');
    assert.deepEqual(reading.words[0].map(part => [part.text, part.ruleId]), [
      ['жау', undefined], ['ды', 'definitePast'], ['', 'personPast'],
    ]);
  }

  const [subject] = (await explainStructuredWordForm(kz('Жаңбыр', 'жаңбыр', 'Subject', sentence, 'дождь'))).readings;
  assert.match(subject.meaning!, /подлежащее.*именительном падеже/u);
  assert.deepEqual(subject.words[0].map(part => part.text), ['жаңбыр', '']);

  const enemy = localWordForm(kz('жауды', 'жау', 'Object', 'Ол жауды көрді.'));
  assert.deepEqual(enemy.readings.map(reading => reading.ruleId), ['accusative']);

  const [progressive] = localWordForm(kz('жауып тұр', 'жауу', 'Predicate', 'Жаңбыр жауып тұр.')).readings;
  assert.equal(progressive.constructionId, 'actualPresent');
  assert.deepEqual(progressive.words.map(word => word.map(part => part.text)), [['жау', 'ып'], ['тұр', '']]);
});

it('does not join an analytical predicate across punctuation or a clause boundary', () => {
  for (const [sentence, after, clauseIndex] of [
    ['Бала жазып, отыр.', 'отыр', 0],
    ['Бала жазып отыр.', 'отыр', 1],
  ] as const) {
    const input = kz('жазып', 'жазу', 'Predicate', sentence);
    input.token.clauseIndex = 0;
    const auxiliary = kz(after, 'отыру', 'Predicate', sentence).token;
    const answer = localWordForm({ ...input, neighbours: { after: { ...auxiliary, clauseIndex } } });
    assert.equal(answer.text, 'жазып');
    assert.equal(answer.readings[0].ruleId, 'converbP');
  }
});

it('validates model segmentation and distinguishes verified records from supplementary analysis', () => {
  const input = kz('бояды', '', 'Predicate');
  const result = localWordForm(input);
  const valid = { lemma: 'бояу', words: [[{ text: 'боя' }, { text: 'ды', label: 'Винительный падеж' }]] };
  const unverified = { words: [[{ text: 'бо' }, { text: 'яды', label: 'Другое' }]] };
  const invalid = { words: [[{ text: 'боя' }, { text: 'ті' }]] };
  const merged = mergeWordFormSuggestion(input, result, JSON.stringify({ translation: 'покрасил', analyses: [valid, unverified, invalid] }));
  assert.equal(merged.translationSource, 'ai');
  assert.equal(merged.readings.length, 2);
  assert.equal(merged.readings[0].ruleId, 'definitePast');
  assert.ok(merged.readings[1].model);
  assert.equal(merged.readings[1].words[0][1].ruleId, undefined);
});

it('requests a contextual translation once and reuses its answer offline', async () => {
  const input = kz('келіп жатыр', 'келу', 'Predicate', 'Ол келіп жатыр.');
  let calls = 0;
  globalThis.fetch = async (_, init) => {
    calls++;
    const body = aiHubBody(init);
    const prompt = aiHubPrompt(init);
    assert.equal((body.text as { format?: { type?: string } } | undefined)?.format?.type, 'json_object');
    assert.match(prompt, /Собственно-настоящее время/);
    assert.doesNotMatch(prompt, /Страдательный залог/);
    return aiHubReply({ translation: 'он сейчас идёт' });
  };
  const first = await explainStructuredWordForm(input);
  await clearTestAiHub();
  assert.deepEqual(await explainStructuredWordForm(input), first);
  assert.equal(first.translation, 'он сейчас идёт');
  assert.equal(first.readings[0].constructionId, 'actualPresent');
  assert.equal(calls, 1);
});

it('keeps an explicit whole-word proposal, accepts hyphenated segments and recovers voiced/ю stems', () => {
  const conjunction = kz('және', 'және', 'Conjunction', 'Ол және мен.');
  const fallback = mergeWordFormSuggestion(
    conjunction,
    localWordForm(conjunction),
    JSON.stringify({ translation: 'и', analyses: [{ words: [[{ text: 'және', label: 'Основа' }]] }] }),
  );
  assert.equal(fallback.readings.length, 1);
  assert.equal(fallback.readings[0].words[0][0].text, 'және');
  assert.equal(fallback.readings[0].words[0][0].termId, 'root');

  const hyphenated = kz('ата-ана', 'ата-ана', 'Subject', 'Ата-ана келді.');
  const mergedHyphen = mergeWordFormSuggestion(
    hyphenated,
    localWordForm(hyphenated),
    JSON.stringify({
      translation: 'родители',
      analyses: [{ words: [{ text: 'ата-' }, { text: 'ана' }] }],
    }),
  );
  assert.equal(mergedHyphen.readings.length, 1);
  assert.deepEqual(mergedHyphen.readings[0].words[0].map(p => p.text), ['ата-', 'ана']);

  const voiced = localWordForm(kz('сабағым', 'сабақ', 'Subject', 'Сабағым басталды.'));
  assert.ok(voiced.readings.length > 0);
  assert.equal(voiced.readings[0].words[0][0].text, 'сабағ');

  const yuVerb = localWordForm(kz('қойды', 'қою', 'Predicate', 'Ол кітап қойды.'));
  assert.ok(yuVerb.readings.length > 0);
  assert.equal(yuVerb.readings[0].words[0][0].text, 'қой');
});

it('does not turn an invalid segmentation into a whole-word root', () => {
  const input = kz('білмейтін', '', 'Attribute', 'Мен білмейтін адам.');
  const answer = mergeWordFormSuggestion(input, localWordForm(input), JSON.stringify({
    translation: 'которого я не знаю',
    analyses: [{ words: [[{ text: 'біл' }, { text: 'етін' }]] }],
  }));
  assert.deepEqual(answer.readings, []);
  assert.match(answer.uncertainty!, /границы морфем/u);
});

it('resolves irregular pronouns, bare nominative nouns/objects, predicate locatives and verb stem alternations', () => {
  const dativePronoun = localWordForm(kz('оған', 'ол', 'Object', 'Оған сабақ ұнайды.'));
  assert.equal(dativePronoun.readings.length, 1);
  assert.deepEqual(dativePronoun.readings[0].words[0].map(p => p.text), ['о', 'ған']);
  assert.equal(dativePronoun.readings[0].ruleId, 'dative');

  const pluralDativePronoun = localWordForm(kz('оларға', 'ол', 'Object', 'Оларға хат келді.'));
  assert.equal(pluralDativePronoun.readings.length, 1);
  assert.deepEqual(pluralDativePronoun.readings[0].words[0].map(p => p.text), ['о', 'лар', 'ға']);
  assert.equal(pluralDativePronoun.readings[0].ruleId, 'dative');

  for (const [text, lemma, role] of [
    ['маған', 'мен', 'Object'],
    ['саған', 'сен', 'Object'],
    ['оның', 'ол', 'Attribute'],
    ['студент', 'студент', 'Subject'],
    ['кітап', 'кітап', 'Object'],
    ['білім', 'білім', 'Object'],
  ] as const) {
    const res = localWordForm(kz(text, lemma, role));
    assert.ok(res.readings.length > 0, text);
  }
  const [bareObject] = localWordForm(kz('кітап', 'кітап', 'Object', 'Ол кітап оқыды.')).readings;
  assert.equal(bareObject.termId, 'bareObject');
  assert.deepEqual(bareObject.words[0].map(part => part.text), ['кітап']);

  const locPred = localWordForm(kz('үйдемін', 'үй', 'Predicate', 'Мен үйдемін.'));
  assert.equal(locPred.readings.length, 1);
  assert.deepEqual(locPred.readings[0].words[0].map(p => p.text), ['үй', 'де', 'мін']);

  const devoicedVerb = localWordForm(kz('тапты', 'табу', 'Predicate', 'Ол кілт тапты.'));
  assert.ok(devoicedVerb.readings.length > 0);
  assert.equal(devoicedVerb.readings[0].words[0][0].text, 'тап');

  const vowelVerb = localWordForm(kz('таныды', 'тану', 'Predicate', 'Ол досын таныды.'));
  assert.ok(vowelVerb.readings.length > 0);
  assert.equal(vowelVerb.readings[0].words[0][0].text, 'таны');
});

it('classifies AI-proposed morphemes for color highlighting and strips empty-uncertainty phrases', () => {
  const adj = kz('қызықты', 'қызықты', 'Attribute_Subject', 'Ол қызықты журнал оқыды.');
  adj.token.label = 'adjective';
  const merged = mergeWordFormSuggestion(
    adj,
    localWordForm(adj),
    JSON.stringify({
      translation: 'интересный',
      analyses: [{
        lemma: 'қызық',
        words: [[
          { text: 'қызық', label: 'Основа' },
          { text: 'ты', label: 'Суффикс' },
        ]],
        meaning: 'прилагательное в функции определения',
      }],
      uncertainty: 'Нет неясных моментов.',
    }),
  );
  assert.equal(merged.readings.length, 1);
  assert.equal(merged.readings[0].words[0][0].termId, 'root');
  assert.equal(merged.readings[0].words[0][0].kind, 'root');
  assert.equal(merged.readings[0].words[0][1].kind, 'derivation');
  assert.equal(merged.uncertainty, 'Границы и значения предложены ИИ. Сопоставление с учебником не подтвердилось.');
});

it('deduplicates consonant-stem -у compound verbs and builds contrast forms', () => {
  const grammar = grammarFor('kk')!;
  const jumping = kz('секіріп', 'секіру', 'Predicate', 'Бала аулада секіріп жүр.');
  jumping.neighbours = { after: { text: 'жүр', dictionary_form: 'жүру', translation: '', label: 'aux', role: 'Predicate', is_in_my_dict: false } };
  const jumpingForm = localWordForm(jumping);
  assert.equal(jumpingForm.readings.length, 1);
  assert.equal(jumpingForm.readings[0].words[0].map(p => p.text).join(''), 'секіріп');

  const jumpContrast = contrastReading(grammar, jumpingForm.readings[0]);
  assert.equal(jumpContrast?.text, 'секіреді');
  assert.equal(jumpContrast?.reading.ruleId, 'presentFuture');

  const presentRead = localWordForm(kz('оқиды', 'оқу', 'Predicate', 'Ол кітап оқиды.'));
  assert.equal(contrastReading(grammar, presentRead.readings[0])?.text, 'оқыды');

  const pastWrite = localWordForm(kz('жазды', 'жазу', 'Predicate', 'Ол хат жазды.'));
  assert.equal(contrastReading(grammar, pastWrite.readings[0])?.text, 'жазады');

  const locCity = localWordForm(kz('қалада', 'қала', 'Circumstance', 'Ол қалада тұрады.'));
  assert.equal(contrastReading(grammar, locCity.readings[0])?.text, 'қалаға');
});
import { wordFormChanges } from '../src/services/wordFormGrammar';

it('builds reversible observations from checked finite and nominal readings', () => {
  const grammar = grammarFor('kz')!;
  const check = (form: string, lemma: string, expected: string[], role: 'Predicate' | 'Circumstance' = 'Predicate') => {
    const reading = localWordForm(kz(form, lemma, role, form)).readings[0];
    const before = JSON.stringify(reading);
    const choices = wordFormChanges(grammar, reading);
    for (const text of expected) assert.ok(choices.some(choice => choice.text === text), text);
    assert.equal(JSON.stringify(reading), before);
    assert.deepEqual(wordFormChanges(grammar, { ...reading, model: true }), []);
  };
  check('оқыдым', 'оқу', ['оқымадым', 'оқыдың', 'оқыдық', 'оқимын']);
  check('оқымадым', 'оқу', ['оқыдым', 'оқымаймын']);
  check('оқымаймын', 'оқу', ['оқимын', 'оқымадым']);
  check('оқыды', 'оқу', ['оқымады', 'оқиды']);
  check('оқиды', 'оқу', ['оқымайды', 'оқыды']);
  check('бардым', 'бару', ['бармадым']);
  check('айттым', 'айту', ['айтпадым']);
  check('көрдім', 'көру', ['көрмедім']);
  check('келдім', 'келу', ['келмедім']);
  check('үйде', 'үй', ['үйге', 'үйлерде', 'үйімде'], 'Circumstance');
});
