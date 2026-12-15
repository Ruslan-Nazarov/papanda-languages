import './setup';
import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import seed from '../src/data/sentences.json';
import type { Sentence, Token } from '../src/models/types';
import { cardContext, explanationEvidence, explanationKey, overlayConditions, readingExplanation, readingId, sentenceExplanation } from '../src/services/grammarExplanation';
import { discussWordForm, explainStructuredWordForm, explainWordForm, type WordFormContext } from '../src/services/wordFormExplanation';
import { grammarFor } from '../src/services/wordFormGrammar';
import { explainSentenceWithAI } from '../src/services/aiService';
import { discussSentence } from '../src/services/sentenceDiscussion';
import { describePredicateForms } from '../src/utils/predicateForms';
import { corpusAnalysisKey, corpusExplanationKey, getOfflineCorpusPassage } from '../src/services/kazakhCorpusService';

const grammar = grammarFor('kz')!;
const card = (id: string) => (seed as Sentence[]).find(s => s.id === id)!;
const packet = (s: Sentence) => sentenceExplanation('kz', s.sentence, s.words, cardContext(s))!;
const token = (text: string, dictionary_form: string, role: Token['role'], translation: string, parts?: string[]): Token =>
  ({ text, dictionary_form, role, parts, translation, label: '', is_in_my_dict: false });
const word = (sentence: string, item: Token): WordFormContext => ({ language: 'kz', sentence, token: item });
const originalFetch = globalThis.fetch;
const env = ['EXPO_PUBLIC_AI_HUB_URL', 'PAPANDA_TEST_AI_HUB_TOKEN', 'EXPO_PUBLIC_GEMINI_PROXY_URL'];
const original = env.map(k => process.env[k]);
afterEach(() => {
  globalThis.fetch = originalFetch;
  env.forEach((key, i) => {
    if (original[i] === undefined) delete process.env[key];
    else process.env[key] = original[i];
  });
});

it('distinguishes three -ды markers by the full chain and keeps zero distinct from absence', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw Error('unexpected'); };
  for (const [input, rule, pattern] of [
    [word('Ол кітап жазады.', token('жазады', 'жазу', 'Predicate', 'пишет')), 'personPresent', /-ды — 3-е лицо/u],
    [word('Ол хат жазды.', token('жазды', 'жазу', 'Predicate', 'написал')), 'definitePast', /-ды — прошедшее.*Ø — 3-е лицо/u],
    [word('Ол ауылды көрді.', token('ауылды', 'ауыл', 'Object', 'аул')), 'accusative', /-ды — винительный падеж/u],
  ] as const) {
    const text = await explainWordForm(input);
    const local = await explainStructuredWordForm(input);
    const info = readingExplanation(grammar, local.readings[0]);
    assert.equal(info.formation[0].find(s => s.part.text === 'ды')?.part.ruleId, rule);
    assert.match(text, pattern);
    assert.ok(text.includes(info.recognition));
    assert.doesNotMatch(text + info.contrast?.note, /точно заверш|\*{4}|personPresent/u);
    assert.ok(info.formation[0].some(s => s.sourceIds?.length));
    if (rule === 'personPresent') {
      assert.equal(info.contrast?.text, 'жазды');
      assert.equal(info.changes.find(c => c.axis === 'Время')?.text, info.contrast.text);
    }
  }
  assert.equal(calls, 0);
});

it('uses the possessive-specific row after -ы and recalculates it when the owner is removed', async () => {
  const input = word('Ол ауылында тұрады.', token('ауылында', 'ауыл', 'Circumstance', 'в его ауле'));
  const info = readingExplanation(grammar, (await explainStructuredWordForm(input)).readings[0]);
  assert.equal(info.recognition, 'ауыл + ы + нда');
  assert.equal(info.formation[0][2].stem, 'ауылы');
  assert.match(info.formation[0][2].conditions.join(' '), /притяжательного окончания 3-го лица/);
  assert.match(await explainWordForm(input), /ауылы \+ нда/);
  assert.ok(info.changes.some(c => c.axis === 'Принадлежность' && c.text === 'ауылда'));
  assert.equal(info.contrast?.text, 'ауылына');
});

it('binds a motion predicate to both positions and avoids a rule from the other converb series', () => {
  const s = card('kz_4');
  const result = packet(s);
  const [first, second] = result.occurrences.slice(3);
  assert.equal(first.selected?.constructionId, 'actualPresent');
  assert.equal(first.selectedId, second.selectedId);
  const info = readingExplanation(grammar, first.selected!);
  assert.equal(info.formation[0][1].part.text, 'а');
  assert.ok(describePredicateForms(s.words, { role: 'Predicate', clauseIndex: 0, tokenIndices: [3, 4] }, 'kz')?.includes(info.meaning!));
  assert.doesNotMatch(explanationEvidence(result)!.knowledge, /ongoingAction/);
  assert.equal(info.definition, undefined);
  const separated = packet({ ...s, sentence: s.sentence.replace('бара жатыр', 'бара, жатыр') });
  assert.ok(!separated.occurrences[3].selected?.constructionId);
});

it('keeps a bare object inside the relative clause, with separate role, relation, alternatives and provenance', () => {
  const s = card('kz_10');
  const before = JSON.stringify(s);
  const result = packet(s);
  const [object, relative] = result.occurrences;
  assert.equal(object.selected?.termId, 'bareObject');
  assert.equal(object.syntaxFunction, 'Дополнение');
  assert.equal(object.semanticRelation?.relation, 'direct_object');
  assert.equal(object.selected?.words[0].length, 1);
  assert.equal(object.overlay?.token.status, 'editorial_review');
  assert.deepEqual(object.relations[0].head, [1]);
  assert.ok(relative.relations.some(link => link.head[0] === 2));
  assert.equal(relative.selected?.ruleId, 'participlePast');
  assert.ok(relative.alternatives.some(r => r.ruleId === 'remotePast'));
  assert.ok(explanationEvidence(result)!.positions.includes('relative_head'));
  assert.equal(JSON.stringify(s), before);
});

it('distinguishes a fused spelling, an unsplit conjunction, a real conflict and missing coverage', async () => {
  const fused = packet(card('kz_1')).occurrences[4];
  assert.equal(fused.fused, true);
  assert.equal(fused.conflict, false);
  const s = card('kz_8');
  const past = packet(s).occurrences[2];
  assert.deepEqual(overlayConditions(past)?.[1], past.detail?.formation[0][1].conditions);
  assert.match(overlayConditions(past)![1].join(' '), /жаз \+ ды/);
  assert.equal(overlayConditions(fused), undefined);
  const conjunction = packet(s).occurrences[3];
  assert.equal(conjunction.overlay?.token.card.morphology.length, 1);
  assert.equal(conjunction.selected, undefined);
  const text = await explainWordForm({ ...word(s.sentence, s.words[3]), tokens: s.words, index: 3, evidence: cardContext(s) });
  assert.match(text, /бірақ.*связывают/);
  const conflict = sentenceExplanation('kz', 'Келді.', [token('Келді', 'келу', 'Predicate', '', ['ке', 'лді'])])!.occurrences[0];
  assert.ok(conflict.conflict && !conflict.selected);
  const unknown = sentenceExplanation('kz', 'Ол келмекші.', [token('Ол', 'ол', 'Subject', 'он'),
    token('келмекші', 'келу', 'Predicate', 'намерен прийти')])!.occurrences[1];
  assert.ok(unknown.findings.some(f => f.kind === 'uncovered'));
  assert.ok(!unknown.conflict && !unknown.selected);
});

it('does not silently choose the first reading and scopes the explicit choice to one occurrence', async () => {
  const t = token('барған', 'бару', 'Other', 'ходивший');
  const context = { ...word('барған, барған', t), tokens: [t, t], index: 1 };
  const form = await explainStructuredWordForm(context);
  const id = readingId(form.readings.find(r => r.ruleId === 'participlePast')!);
  const evidence = { selected: { index: 1, readingId: id } };
  const result = sentenceExplanation('kz', context.sentence, context.tokens, evidence)!;
  assert.equal(result.occurrences[0].selected, undefined);
  assert.equal(result.occurrences[1].selectedId, id);
  assert.equal(result.occurrences[1].start, 8);
  assert.match(await explainWordForm(context), /давнопрошедшее.*причастие/iu);
  assert.doesNotMatch(await explainWordForm({ ...context, evidence }), /давнопрошедшее/iu);
});

it('separates caches by passage, line, translation, analysis, version, reading and question type', () => {
  const passage = getOfflineCorpusPassage(0);
  const line = passage.lines[0];
  const key = corpusAnalysisKey(passage, line);
  assert.notEqual(key, corpusAnalysisKey({ ...passage, id: 'another' }, line));
  assert.notEqual(key, corpusAnalysisKey(passage, { ...line, rowIndex: 10 }));
  assert.notEqual(key, corpusAnalysisKey(passage, { ...line, russian: 'другой перевод' }));
  const s = card('kz_10');
  assert.notEqual(corpusExplanationKey(passage, line, s), corpusExplanationKey(passage, line, { ...s, words: [] }));
  const one = { index: 1, selected: { index: 1, readingId: 'one' } };
  const short = explanationKey('short', 'kz', one);
  assert.notEqual(short, explanationKey('structured', 'kz', one));
  assert.notEqual(short, explanationKey('short', 'kz', { ...one, selected: { index: 1, readingId: 'two' } }));
  const version = grammar.version;
  try {
    grammar.version++;
    assert.notEqual(short, explanationKey('short', 'kz', one));
    assert.notEqual(key, corpusAnalysisKey(passage, line));
  } finally { grammar.version = version; }
});

function hub() {
  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://mock.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'mock';
}

it('sends EXP-01 and 04 with the same evidence to every explanation and discussion route', async () => {
  hub();
  const requests: Array<{ instructions: string; input: string; max_output_tokens: number; store: boolean }> = [];
  globalThis.fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    const text = body.text ? JSON.stringify({ translation: 'написал' }) : 'Ответ имитации.';
    return Response.json({ id: 'resp_mock_explanation', status: 'completed', output_text: text });
  };
  const s = card('kz_8');
  const evidence = cardContext(s);
  const context = { language: 'kz', sentence: s.sentence, tokens: s.words, evidence, explanation: 'Пояснение', translation: 'Перевод' };
  await explainSentenceWithAI(s.sentence, 'kz', context.translation, s.words, undefined, 'summary', evidence);
  await discussSentence(context, [], 'Почему?', undefined);
  await discussWordForm({ ...context, token: s.words[2], index: 2 }, [], 'Что выражает форма?');
  const noTranslation = s.words.map(w => ({ ...w, translation: '' }));
  await explainStructuredWordForm({ ...context, tokens: noTranslation, token: noTranslation[2], index: 2 });
  await explainWordForm(word('Ол келмекші.', token('келмекші', 'келу', 'Predicate', '')));
  assert.equal(requests.length, 5);
  for (const req of requests) {
    assert.ok(req.max_output_tokens <= 2048 && req.store === false);
    assert.match(req.instructions, /Не определяй через само название/);
    assert.match(req.instructions, /карточки выбранного вхождения/);
  }
  for (const req of requests.slice(0, 4)) {
    assert.match(req.input, /definitePastAgreement/);
    assert.match(req.input, /personPast/);
    assert.doesNotMatch(req.input, /точно завершилось/);
  }
  assert.match(requests[3].instructions, /только перевод/);
  assert.doesNotMatch(requests[3].instructions, /"analyses"/);
});

it('reuses the same section only for compatible readings, links and passage identities', async () => {
  hub();
  let calls = 0;
  globalThis.fetch = async () => Response.json({ output_text: `Ответ ${++calls}` });
  const s = card('kz_10');
  const ctx = { ...cardContext(s), passageKey: 'first' };
  const load = (evidence: typeof ctx) =>
    explainSentenceWithAI(s.sentence, 'kz', 'Перевод', s.words, undefined, 'summary', evidence);
  assert.equal(await load(ctx), 'Ответ 1');
  assert.equal(await load({ ...ctx, passageKey: 'second' }), 'Ответ 2');
  const chosen = { ...ctx, selected: { index: 1, readingId: packet(s).occurrences[1].selectedId! } };
  assert.equal(await load(chosen), 'Ответ 3');
  assert.equal(await load({ ...chosen, syntaxLinks: packet(s).relations.slice(0, 1) }), 'Ответ 4');
  assert.equal(await load(ctx), 'Ответ 1');
  assert.equal(calls, 4);
});

it('makes one request per permanent error, preserves local results and does not repair a cancelled response', async () => {
  hub();
  let calls = 0;
  for (const status of [401, 403, 429]) {
    const start = calls;
    globalThis.fetch = async () => { calls++; return Response.json({}, { status }); };
    await assert.rejects(explainSentenceWithAI('Ол келді.', 'kz', 'Он пришёл.'));
    assert.equal(calls, start + 1);
    const result = await explainStructuredWordForm(word('Ол хат жазды.', token('жазды', 'жазу', 'Predicate', '')));
    assert.equal(result.readings[0].ruleId, 'definitePast');
    assert.equal(calls, start + 2);
  }
  const stop = new AbortController();
  globalThis.fetch = async () => {
    calls++;
    stop.abort();
    return Response.json({ output_text: '<table>late</table>' });
  };
  await assert.rejects(explainSentenceWithAI('Ол келді.', 'kz', '', [], stop.signal), { name: 'AbortError' });
  await assert.rejects(explainWordForm(word('Ол келді.', token('келді', 'келу', 'Predicate', 'пришёл')), stop.signal),
    { name: 'AbortError' });
  assert.equal(calls, 7);
});
