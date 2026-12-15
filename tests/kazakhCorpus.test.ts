import './setup';
import test, { type TestContext } from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import assert from 'node:assert/strict';
import { annotateCorpusLines, getOfflineCorpusPassage, parseKazLitRows, readCorpusAnalysisCache, writeCorpusAnalysisCache } from '../src/services/kazakhCorpusService';
import { analyzeKazakhSentenceHints, repairKazakhCorpusCandidate } from '../src/utils/kazakhMorphosyntax';
import { validateGeneratedSentences } from '../src/utils/sentenceValidation';
import { planWordFormCorpus, lookupWordFormCorpus } from '../src/services/wordFormCorpus';
import { localWordForm } from '../src/services/wordFormGrammar';

test('parseKazLitRows extracts readable Kazakh-Russian literary lines in both pair directions', () => {
  const payload = {
    num_rows_total: 71096,
    rows: [
      {
        row_idx: 0,
        row: {
          X: 'Ботагөз соның қолында тұрып, орыс школында оқиды.',
          y: 'Ботагоз жила у него и училась в русской школе.',
          X_lang: 'kaz_Cyrl',
          y_lang: 'rus_Cyrl',
          Similarity: 0.826,
        },
      },
      {
        row_idx: 1,
        row: {
          X: 'Аскар поступил в учительскую семинарию.',
          y: 'Асқар мұғалімдер семинариясына түсті.',
          X_lang: 'rus_Cyrl',
          y_lang: 'kaz_Cyrl',
          Similarity: 0.85,
        },
      },
      {
        row_idx: 2,
        row: {
          X: 'Иә.',
          y: 'Да.',
          X_lang: 'kaz_Cyrl',
          y_lang: 'rus_Cyrl',
        },
      },
      { row_idx: 3, row: { X: 42, y: 'Повреждённая строка', X_lang: 'kaz_Cyrl', y_lang: 'rus_Cyrl' } },
    ],
  };

  const result = parseKazLitRows(payload);
  assert.equal(result.totalRows, 71096);
  assert.equal(result.lines.length, 2);
  assert.equal(result.lines[0].kazakh, 'Ботагөз соның қолында тұрып, орыс школында оқиды.');
  assert.equal(result.lines[1].kazakh, 'Асқар мұғалімдер семинариясына түсті.');
  assert.equal(result.lines[1].russian, 'Аскар поступил в учительскую семинарию.');
});

test('getOfflineCorpusPassage returns non-empty fallback literary lines', () => {
  const passage = getOfflineCorpusPassage(0);
  assert.equal(passage.isOfflineFallback, true);
  assert.ok(passage.lines.length >= 3);
  assert.ok(passage.lines[0].kazakh.length > 0);
  assert.ok(passage.lines[0].russian.length > 0);
});

test('matches Kazakh word boundaries, preserves source and distinguishes network failure from empty search', async t => {
  const plan = planWordFormCorpus('surface', 'оқиды.')!;
  assert.equal(plan.matches({ kazakh: 'Оқиды.', russian: '', rowIndex: 2 }), true);
  assert.equal(plan.matches({ kazakh: 'Оқиды екен.', russian: '', rowIndex: 2 }), true);
  assert.equal(plan.matches({ kazakh: 'Оқидыма.', russian: 'оқиды', rowIndex: 2 }), false);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ rows: [
    { row_idx: 8, row: { X: 'Асан  қызықты кітап оқиды.', y: 'Асан читает интересную книгу.', X_lang: 'kaz_Cyrl', y_lang: 'rus_Cyrl' } },
  ] }));
  const online = await lookupWordFormCorpus(plan);
  assert.equal(online.network, 'available');
  assert.equal(online.examples[0].passage?.sourceUrl, 'https://huggingface.co/datasets/SagiAbd/KazLit-Parallel');
  assert.equal(online.examples[0].rowIndex, 8);
  assert.equal(online.examples[0].kazakh, 'Асан  қызықты кітап оқиды.');
  fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  const offline = await lookupWordFormCorpus(plan);
  assert.equal(offline.network, 'unavailable');
  assert.equal(offline.examples[0].passage?.origin, 'adapted');
  fetch.mock.mockImplementation(async () => Response.json({ rows: [] }));
  assert.deepEqual(await lookupWordFormCorpus(planWordFormCorpus('surface', 'келмедім')!), { network: 'available', examples: [] });
});

test('selects other forms and analogous constructions only for supported local readings', () => {
  const token = { text: 'оқыдым', dictionary_form: 'оқу', role: 'Predicate' as const, label: 'Verb', translation: '', is_in_my_dict: false };
  const reading = localWordForm({ token, language: 'kz', sentence: 'Кітап оқыдым.' }).readings[0];
  const plan = planWordFormCorpus('lemma', token.text, reading)!;
  assert.ok(plan.matches({ kazakh: 'Кітап оқымадым.', rowIndex: 1, russian: '' }));
  assert.equal(plan.matches({ kazakh: 'Кітап оқыдым.', rowIndex: 2, russian: '' }), false);
  assert.equal(planWordFormCorpus('lemma', token.text, { ...reading, model: true }), undefined);
  const compound = localWordForm({ token: { ...token, text: 'бара жатыр', dictionary_form: 'бару' },
    language: 'kz', sentence: 'Үйге бара жатыр.' }).readings[0];
  const similar = planWordFormCorpus('construction', 'бара жатыр', compound)!;
  assert.ok(similar.matches({ kazakh: 'Ол келе жатыр.', rowIndex: 4, russian: '' }));
  assert.equal(similar.matches({ kazakh: 'Кітап үстелде жатыр.', rowIndex: 5, russian: '' }), false);
});

test('parseKazLitRows skips low-similarity rows', () => {
  const payload = {
    num_rows_total: 100,
    rows: [
      {
        row_idx: 10,
        row: {
          X: 'Ол үйге қарай асығыс жүріп кетті.',
          y: 'Совсем другое предложение про погоду.',
          X_lang: 'kaz_Cyrl',
          y_lang: 'rus_Cyrl',
          Similarity: 0.55,
        },
      },
      {
        row_idx: 11,
        row: {
          X: 'Кешкі жел даланы баяу тербетіп тұрды.',
          y: 'Вечерний ветер тихо колыхал степь.',
          X_lang: 'kaz_Cyrl',
          y_lang: 'rus_Cyrl',
          Similarity: 0.84,
        },
      },
    ],
  };

  const result = parseKazLitRows(payload);
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].rowIndex, 11);
});

test('validateGeneratedSentences allows multi-clause and question corpus sentences when allowAnyStructure is true', () => {
  const drafts = [
    { taskId: 'corpus-1', sentence: 'Кешкі жел даланы баяу тербетіп, күй әуені естілді.' },
    { taskId: 'corpus-2', sentence: 'Оны естіген шығарсың?' },
  ];
  const tasks = [
    { id: 'corpus-1', focus: 'reading' as const, goal: 'Читать', allowAnyStructure: true },
    { id: 'corpus-2', focus: 'reading' as const, goal: 'Читать', allowAnyStructure: true },
  ];
  const candidates = [
    {
      taskId: 'corpus-1',
      sentence: drafts[0].sentence,
      literalTranslation: 'Вечерний ветер степь тихо качая, кюя мелодия послышалась.',
      review: { natural: true, taskFit: true, analysisReliable: true },
      words: [
        { text: 'Кешкі', label: 'Adjective', role: 'Attribute_Subject', clauseIndex: 0, parts: ['Кешкі'], translation: 'вечерний', dictionary_form: 'кешкі' },
        { text: 'жел', label: 'Noun', role: 'Subject', clauseIndex: 0, parts: ['жел'], translation: 'ветер', dictionary_form: 'жел' },
        { text: 'даланы', label: 'Noun', role: 'Object', clauseIndex: 0, parts: ['дала', 'ны'], translation: 'степь', dictionary_form: 'дала' },
        { text: 'баяу', label: 'Adverb', role: 'Circumstance', clauseIndex: 0, parts: ['баяу'], translation: 'тихо', dictionary_form: 'баяу' },
        { text: 'тербетіп', label: 'Verb', role: 'Predicate', clauseIndex: 0, parts: ['тербет', 'іп'], translation: 'качая', dictionary_form: 'тербету' },
        { text: 'күй', label: 'Noun', role: 'Attribute_Subject', clauseIndex: 1, parts: ['күй'], translation: 'кюя', dictionary_form: 'күй' },
        { text: 'әуені', label: 'Noun', role: 'Subject', clauseIndex: 1, parts: ['әуен', 'і'], translation: 'мелодия', dictionary_form: 'әуен' },
        { text: 'естілді', label: 'Verb', role: 'Predicate', clauseIndex: 1, parts: ['естіл', 'ді'], translation: 'послышалась', dictionary_form: 'естілу' },
      ],
    },
    {
      taskId: 'corpus-2',
      sentence: drafts[1].sentence,
      literalTranslation: 'Слышал ли ты это?',
      review: { natural: true, taskFit: true, analysisReliable: true },
      words: [
        { text: 'Оны', label: 'Pronoun', role: 'Object', clauseIndex: 0, parts: ['Он', 'ы'], translation: 'это', dictionary_form: 'ол' },
        { text: 'естіген', label: 'Participle', role: 'Predicate', clauseIndex: 0, parts: ['есті', 'ген'], translation: 'слышал', dictionary_form: 'есту' },
        { text: 'шығарсың', label: 'Modal', role: 'Predicate', clauseIndex: 0, parts: ['шығар', 'сың'], translation: 'наверное', dictionary_form: 'шығар' },
      ],
    },
  ];

  const result = validateGeneratedSentences(candidates, 'kz', 'Казахский', [], { tasks, drafts });
  assert.equal(result.errors.length, 0);
  assert.equal(result.sentences.length, 2);
});

test('parseKazLitRows skips incomplete trailing-colon fragments and normalizes dialogue dashes', () => {
  const payload = {
    num_rows_total: 100,
    rows: [
      {
        row_idx: 3,
        row: {
          X: 'Асқар Лизаға қолын ұсына беріп еді. Лиза:',
          y: 'Аскар протянул было Лизе руку. Лиза:',
          X_lang: 'kaz_Cyrl',
          y_lang: 'rus_Cyrl',
          Similarity: 0.9,
        },
      },
      {
        row_idx: 4,
        row: {
          X: '- Түрік пен Балқан патшалықтары соғысып жатыр еді ғой, оны естіген шығарсың?',
          y: '— Ведь турецкое и балканские царства воюют, ты, наверное, слышал об этом?',
          X_lang: 'kaz_Cyrl',
          y_lang: 'rus_Cyrl',
          Similarity: 0.88,
        },
      },
    ],
  };

  const result = parseKazLitRows(payload);
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].rowIndex, 4);
  assert.ok(result.lines[0].kazakh.startsWith('— Түрік'));
});

test('analyzeKazakhSentenceHints detects analytical predicates and converbs', () => {
  const hints1 = analyzeKazakhSentenceHints('Ботагөз соның қолында тұрып, орыс школында оқиды.');
  assert.deepEqual(hints1.converbs, ['тұрып']);
  assert.deepEqual(hints1.analyticalPredicates, []);

  const hints2 = analyzeKazakhSentenceHints('— Түрік пен Балқан патшалықтары соғысып жатыр еді ғой, оны естіген шығарсың?');
  assert.ok(hints2.analyticalPredicates.includes('соғысып жатыр еді ғой'));
  assert.ok(hints2.analyticalPredicates.includes('естіген шығарсың'));
});

test('repairKazakhCorpusCandidate repairs single-subject converb clause split and passes validation', () => {
  const sentence = 'Ботагөз соның қолында тұрып, орыс школында оқиды.';
  const rawCandidate = {
    taskId: 'corpus-1',
    sentence,
    literalTranslation: 'Ботагоз у него живя, в русской школе учится.',
    review: { natural: true, taskFit: true, analysisReliable: true },
    words: [
      { text: 'Ботагөз', label: 'Noun', role: 'Subject', clauseIndex: 0, parts: ['Ботагөз'], translation: 'Ботагоз', dictionary_form: 'Ботагөз' },
      { text: 'соның', label: 'Pronoun', role: 'Attribute', clauseIndex: 0, parts: ['сон', 'ың'], translation: 'того', dictionary_form: 'сол' },
      { text: 'қолында', label: 'Noun', role: 'Circumstance', clauseIndex: 0, parts: ['қол', 'ын', 'да'], translation: 'на руках (у него)', dictionary_form: 'қол' },
      { text: 'тұрып', label: 'Verb', role: 'Circumstance', clauseIndex: 0, parts: ['тұр', 'ып'], translation: 'живя', dictionary_form: 'тұру' },
      { text: 'орыс', label: 'Adjective', role: 'Attribute', clauseIndex: 2, parts: ['орыс'], translation: 'русской', dictionary_form: 'орыс' },
      { text: 'школында', label: 'Noun', role: 'Circumstance', clauseIndex: 2, parts: ['школ', 'ын', 'да'], translation: 'в школе', dictionary_form: 'школ' },
      { text: 'оқиды', label: 'Verb', role: 'Predicate', clauseIndex: 2, parts: ['оқи', 'ды'], translation: 'учится', dictionary_form: 'оқу' },
    ],
  };

  const repaired = repairKazakhCorpusCandidate(rawCandidate);
  const result = validateGeneratedSentences([repaired], 'kz', 'Казахский', [], {
    tasks: [{ id: 'corpus-1', focus: 'reading', goal: 'Читать', allowAnyStructure: true }],
    drafts: [{ taskId: 'corpus-1', sentence }],
  });

  assert.deepEqual(result.errors, []);
  assert.equal(result.sentences.length, 1);
  assert.ok(result.sentences[0].words.every(w => w.clauseIndex === 0));
});

test('repairKazakhCorpusCandidate promotes separate-subject converb to Predicate and drops standalone dash tokens', () => {
  const sentence = '— Кешкі жел даланы баяу тербетіп, күй әуені естілді.';
  const rawCandidate = {
    taskId: 'corpus-1',
    sentence,
    literalTranslation: 'Вечерний ветер степь тихо качая, мелодия кюя послышалась.',
    review: { natural: true, taskFit: true, analysisReliable: true },
    words: [
      { text: '—', label: 'Punctuation', role: 'Other', clauseIndex: 0, parts: ['—'], translation: '—', dictionary_form: '—' },
      { text: 'Кешкі', label: 'Adjective', role: 'Attribute_Subject', clauseIndex: 0, parts: ['Кешкі'], translation: 'вечерний', dictionary_form: 'кешкі' },
      { text: 'жел', label: 'Noun', role: 'Subject', clauseIndex: 0, parts: ['жел'], translation: 'ветер', dictionary_form: 'жел' },
      { text: 'даланы', label: 'Noun', role: 'Object', clauseIndex: 0, parts: ['дала', 'ны'], translation: 'степь', dictionary_form: 'дала' },
      { text: 'баяу', label: 'Adverb', role: 'Circumstance', clauseIndex: 0, parts: ['баяу'], translation: 'тихо', dictionary_form: 'баяу' },
      { text: 'тербетіп', label: 'Verb', role: 'Circumstance', clauseIndex: 0, parts: ['тербет', 'іп'], translation: 'качая', dictionary_form: 'тербету' },
      { text: 'күй', label: 'Noun', role: 'Attribute_Subject', clauseIndex: 2, parts: ['күй'], translation: 'кюя', dictionary_form: 'күй' },
      { text: 'әуені', label: 'Noun', role: 'Subject', clauseIndex: 2, parts: ['әуен', 'і'], translation: 'мелодия', dictionary_form: 'әуен' },
      { text: 'естілді', label: 'Verb', role: 'Predicate', clauseIndex: 2, parts: ['естіл', 'ді'], translation: 'послышалась', dictionary_form: 'естілу' },
    ],
  };

  const repaired = repairKazakhCorpusCandidate(rawCandidate);
  const result = validateGeneratedSentences([repaired], 'kz', 'Казахский', [], {
    tasks: [{ id: 'corpus-1', focus: 'reading', goal: 'Читать', allowAnyStructure: true }],
    drafts: [{ taskId: 'corpus-1', sentence }],
  });

  assert.deepEqual(result.errors, []);
  assert.equal(result.sentences.length, 1);
  const converb = result.sentences[0].words.find(w => w.text === 'тербетіп');
  assert.equal(converb?.role, 'Predicate');
  assert.deepEqual([...new Set(result.sentences[0].words.map(w => w.clauseIndex))], [0, 1]);
});

const corpusCards = ['Ол келді.', 'Қыз жазды.'].map((sentence, i) => ({
  taskId: 'corpus-' + (i + 1), sentence, literalTranslation: i ? 'Девочка писала.' : 'Он пришёл.',
  review: { natural: true, taskFit: true, analysisReliable: true },
  words: sentence.slice(0, -1).split(' ').map((text, j) => ({
    text, parts: [text], clauseIndex: 0, role: j ? 'Predicate' : 'Subject', label: j ? 'Verb' : 'Noun',
    dictionary_form: j ? (i ? 'жазу' : 'келу') : text.toLowerCase(), translation: j ? 'действие' : 'кто',
  })),
}));
const corpusLines = corpusCards.map((card, rowIndex) => ({ rowIndex, kazakh: card.sentence, russian: card.literalTranslation }));
const verdict = { taskId: 'corpus-1', natural: true, translation: true, roles: true, morphology: true, chain: true, reason: '' };

function mockReading(t: TestContext, replies: unknown[]) {
  const env = { ...process.env };
  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://hub.test.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'test-only';
  t.after(() => {
    for (const key of ['PAPANDA_TEST_AI_HUB_URL', 'PAPANDA_TEST_AI_HUB_TOKEN']) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
  });
  const requests: {input: string; max_output_tokens: number}[] = [];
  t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    if (reply instanceof Response) return reply;
    if (typeof reply === 'function') return reply();
    return Response.json({ model: 'mock', output_text: typeof reply === 'string' ? reply : JSON.stringify({ items: reply ?? [] }) });
  });
  return requests;
}

for (const [name, failure, kind] of [
  ['exception', new Error('offline'), 'provider'],
  ['quota', Response.json({ error: 'quota' }, { status: 429 }), 'provider'],
  ['invalid JSON', '{', 'protocol'],
  ['missing verdict', [], 'protocol'],
  ['duplicate verdict', [verdict, verdict], 'protocol'],
  ['malformed verdict', [{ ...verdict, roles: 1 }], 'protocol'],
] as const) {
  test('reading fails closed without a paid repair on AUDIT ' + name, async t => {
    const requests = mockReading(t, [[corpusCards[0]], failure]);
    const result = await annotateCorpusLines(corpusLines.slice(0, 1), []);
    assert.equal(result.sentences.length, 0);
    assert.equal(requests.length, 2);
    assert.equal(result.failure, kind);
  });
}

test('reading caps both Hub stages without splitting the passage', async t => {
  const requests = mockReading(t, [corpusCards, [verdict, { ...verdict, taskId: 'corpus-2' }]]);
  const result = await annotateCorpusLines(corpusLines, []);
  assert.deepEqual(result.sentences.map(s => s.sentence), corpusLines.map(l => l.kazakh));
  assert.deepEqual(requests.map(r => r.max_output_tokens), [2048, 2048]);
  assert.match(requests[0].input, /^REVIEW_AND_ANNOTATE[\s\S]*LOCAL_ANALYSIS .*definitePast/m);
  assert.match(requests[1].input, /^AUDIT_SENTENCE_CARDS[\s\S]*"kind":"conflict"/);
  assert.doesNotMatch(requests[1].input, /analysisReliable|taskFit/);
});

test('reading keeps only the audited part if a negative verdict is followed by a failed repair', async t => {
  const rejected = { ...verdict, taskId: 'corpus-2', roles: false, reason: 'роль' };
  const requests = mockReading(t, [corpusCards, [verdict, rejected], [corpusCards[1]], new Error('offline')]);
  const result = await annotateCorpusLines(corpusLines, []);
  assert.deepEqual(result.sentences.map(s => s.generationTaskId), ['corpus-1']);
  assert.equal(requests.length, 4);
  assert.match(requests[2].input, /roles: роль/);
  assert.equal(result.failure, 'provider');
});

test('reading propagates cancellation during audit', async t => {
  const abort = new AbortController();
  mockReading(t, [[corpusCards[0]], () => { abort.abort(); throw new Error('offline'); }]);
  await assert.rejects(annotateCorpusLines(corpusLines.slice(0, 1), [], abort.signal), { name: 'AbortError' });
});

test('keeps an explicit negative verdict separate from transport failure', async t => {
  const bad = { ...verdict, morphology: false, reason: 'членение' };
  const requests = mockReading(t, [[corpusCards[0]], [bad], [corpusCards[0]], [bad]]);
  const result = await annotateCorpusLines(corpusLines.slice(0, 1), []);
  assert.deepEqual(result.sentences, []);
  assert.equal(result.failure, 'rejected');
  assert.match(result.errors[0], /morphology: членение/);
  assert.equal(requests.length, 4);
});

test('keeps the original literary string and remaps links after removing punctuation', async t => {
  const kazakh = '  — Ол  келді. ';
  const card = { ...corpusCards[0], sentence: kazakh, words: [{ text: '—' }, ...corpusCards[0].words],
    syntaxLinks: [{ head: [2], dependent: [1], kind: 'subject', status: 'proposed', question: 'Кто?', evidence: 'Ол' }] };
  const requests = mockReading(t, [[card], [verdict]]);
  const result = await annotateCorpusLines([{ ...corpusLines[0], kazakh }], []);
  assert.equal(result.sentences[0].sentence, kazakh);
  assert.deepEqual(result.sentences[0].syntaxLinks?.[0].head, [1]);
  assert.deepEqual(result.sentences[0].syntaxLinks?.[0].dependent, [0]);
  assert.match(requests[1].input, /"head":\[1\],"dependent":\[0\]/);
});

test('preserves unknown legacy data separately from previously audited cards after quota failure', async t => {
  const legacyKey = 'papanda-kazakh-corpus-analysis-v1';
  const legacy = JSON.stringify({ [corpusLines[1].kazakh]: corpusCards[1] });
  const storage = new Map([[legacyKey, legacy]]);
  t.mock.method(AsyncStorage, 'getItem', async (key: string) => storage.get(key) ?? null);
  t.mock.method(AsyncStorage, 'setItem', async (key: string, value: string) => { storage.set(key, value); });
  mockReading(t, [[corpusCards[0]], [verdict], [corpusCards[0]], Response.json({}, { status: 429 })]);
  const first = await annotateCorpusLines(corpusLines.slice(0, 1), []);
  await writeCorpusAnalysisCache({ [first.sentences[0].sentence]: first.sentences[0] });
  const next = await annotateCorpusLines(corpusLines.slice(0, 1), []);
  assert.deepEqual(next.sentences, []);
  const { verified, unknown } = await readCorpusAnalysisCache();
  assert.deepEqual(Object.keys(verified), [corpusLines[0].kazakh]);
  assert.ok(unknown.has(corpusLines[1].kazakh));
  assert.equal(storage.get(legacyKey), legacy);
});
