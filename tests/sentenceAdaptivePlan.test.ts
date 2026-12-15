import './setup';
import * as assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Sentence, SyntaxRole, Token } from '../src/models/types';
import { explainSentenceWithAI } from '../src/services/aiService';
import { previewBackup } from '../src/services/backupFormat';
import { cardContext, sentenceExplanation } from '../src/services/grammarExplanation';
import { analyzeSentence } from '../src/services/sentenceAnalysis';
import { adaptSentenceBatch, summarizeGrammarHistory, type SentencePlanningHistory } from '../src/services/sentenceAdaptivePlan';
import { planSentenceBatch, type SentenceTask } from '../src/services/sentenceCurriculum';
import { discussSentence } from '../src/services/sentenceDiscussion';
import { generateSentenceBatch } from '../src/services/sentenceGeneration';
import { grammarOccurrences, grammarTargetIssue } from '../src/services/sentenceGrammarGoals';
import { DRAFT_ARRAY_SCHEMA, SENTENCE_ARRAY_SCHEMA } from '../src/services/sentencePrompts';
import { QUALITY_VERDICT_SCHEMA } from '../src/services/sentenceQuality';
import { explainWordForm } from '../src/services/wordFormExplanation';
import { createDefaultProgress } from '../src/store/progressTypes';
import { useStore } from '../src/store/useStore';
import { snapshotSentenceAnalysis } from '../src/utils/sentenceStatistics';
import { sentenceFingerprint } from '../src/utils/sentenceValidation';

const language = 'Қазақша';
const word = (parts: string[], role: SyntaxRole, dictionary_form: string, label: string, clauseIndex = 0): Token => ({
  text: parts.join(''), parts, role, dictionary_form, label, clauseIndex, translation: 'слово', is_in_my_dict: false,
});
const card = (id: string, sentence: string, words: Token[]): Sentence => ({ id, sentence, language, words });
const place = (parts: string[], lemma: string, clause = 0) => word(parts, 'Circumstance', lemma, 'Noun (Locative)', clause);
const past = (parts: string[], lemma: string, clause = 0) => word(parts, 'Predicate', lemma, 'Verb (Past)', clause);
const home = card('home', 'Асан үйде отыр.', [
  word(['Асан'], 'Subject', 'Асан', 'Proper'), place(['үй', 'де'], 'үй'), word(['отыр'], 'Predicate', 'отыру', 'Verb'),
]);
const school = card('school', 'Асан мектепте жүр.', [
  word(['Асан'], 'Subject', 'Асан', 'Proper'), place(['мектеп', 'те'], 'мектеп'), word(['жүр'], 'Predicate', 'жүру', 'Verb'),
]);
const expanded = (possessive: boolean) => card('village',
  possessive ? 'Жаңбыр қатты жауды, сондықтан Асан өз ауылында қалды.' : 'Жаңбыр қатты жауды, сондықтан бүгін Асан ауылда қалды.', [
    word(['Жаңбыр'], 'Subject', 'жаңбыр', 'Noun'), word(['қатты'], 'Circumstance', 'қатты', 'Adverb'), past(['жау', 'ды'], 'жауу'),
    word(['сондықтан'], 'Conjunction', 'сондықтан', 'Conjunction', 1),
    ...(possessive ? [word(['Асан'], 'Subject', 'Асан', 'Proper', 1), word(['өз'], 'Attribute', 'өз', 'Pronoun', 1)] :
      [word(['бүгін'], 'Circumstance', 'бүгін', 'Adverb', 1), word(['Асан'], 'Subject', 'Асан', 'Proper', 1)]),
    place(possessive ? ['ауыл', 'ы', 'нда'] : ['ауыл', 'да'], 'ауыл', 1), past(['қал', 'ды'], 'қалу', 1),
  ]);
const history: SentencePlanningHistory = {
  sentences: [home, school],
  sentenceAnalyses: [
    snapshotSentenceAnalysis(home, 'present-1', Date.UTC(2026, 10, 1)),
    snapshotSentenceAnalysis(home, 'present-2', Date.UTC(2026, 10, 2)),
    snapshotSentenceAnalysis(school, 'present-3', Date.UTC(2026, 10, 3)),
  ],
  generatedSentences: [],
  studiedSentences: {},
};
const trainer = planSentenceBatch(5, false, 'independent', 'kz');
const evidenceFor = (s: Sentence) => grammarOccurrences(analyzeSentence({ taskId: s.id, sentence: s.sentence }, s));
const expandedTarget = () => adaptSentenceBatch(trainer, summarizeGrammarHistory(history)).tasks[2].grammarTarget!;

it('uses finished presentations, distinguishing repeated encounters, occurrences, lexical heads and unique sentences', () => {
  const double = card('two', 'Үйде Асан отыр, ал мектепте балалар жүр.', [
    place(['Үй', 'де'], 'үй'), home.words[0]!, home.words[2]!, word(['ал'], 'Conjunction', 'ал', 'Conjunction', 1),
    place(['мектеп', 'те'], 'мектеп', 1), word(['балалар'], 'Subject', 'бала', 'Noun', 1),
    word(['жүр'], 'Predicate', 'жүру', 'Verb', 1),
  ]);
  const event = snapshotSentenceAnalysis(double, 'present-4', Date.UTC(2026, 10, 4));
  const { goals } = summarizeGrammarHistory({ ...history, sentences: [...history.sentences, double],
    sentenceAnalyses: [...history.sentenceAnalyses, event, event, { ...event, id: 'elsewhere', language: 'English' }] });
  const observed = goals.get('locative')!;
  assert.equal(observed.encounters, 4);
  assert.equal(observed.occurrences, 5);
  assert.equal(observed.contexts.size, 3);
  assert.equal(observed.simpleContexts.size, 2);
  assert.deepEqual([...observed.lemmas.keys()], ['үй', 'мектеп']);
});

it('uses the ENG-02B plan for empty, unavailable, altered-label or foreign-language history', () => {
  const corrected = { ...home, words: home.words.map(w => ({ ...w, label: 'Other' })) };
  const event = history.sentenceAnalyses[0];
  for (const input of [
    { ...history, sentenceAnalyses: [] },
    { ...history, sentences: [] },
    { ...history, sentences: [corrected] },
    { ...history, sentenceAnalyses: [{ ...event, language: 'English' }] },
  ]) assert.equal(adaptSentenceBatch(trainer, summarizeGrammarHistory(input)).tasks, trainer);
});

it('adds review and new goals while keeping base tasks, short practice and the four-step sequence', () => {
  const observed = summarizeGrammarHistory(history);
  const plan = adaptSentenceBatch(trainer, observed);
  assert.deepEqual(plan.tasks.map(t => t.grammarTarget?.id),
    [undefined, 'actualPresent', 'locative', 'accusative', 'dative']);
  assert.deepEqual(plan.tasks.map(({ grammarTarget, ...task }) => task), trainer);
  assert.equal(plan.tasks[2].grammarTarget?.variant, 'possessive-case');
  assert.deepEqual([...plan.recent.get('task-3')!.lemmas], ['мектеп', 'үй']);
  const series = planSentenceBatch(4, false, 'development', 'kz');
  const chain = adaptSentenceBatch(series, observed).tasks;
  assert.deepEqual(chain.map(({ grammarTarget, ...task }) => task), series);
  assert.deepEqual(chain.map(t => t.grammarTarget?.id), [undefined, undefined, 'accusative', 'locative']);
  assert.equal(chain[3].grammarTarget?.variant, undefined);
});

it('prefers older compatible encounters and avoids repeating queued or already reserved goals', () => {
  const from = card('from', 'Асан мектептен келді.', [
    home.words[0]!, word(['мектеп', 'тен'], 'Circumstance', 'мектеп', 'Noun (Ablative)'), past(['кел', 'ді'], 'келу'),
  ]);
  const unseen = { ...expanded(true), source: 'generated' as const };
  const olderHistory = { ...history, sentences: [...history.sentences, from],
    sentenceAnalyses: [...history.sentenceAnalyses, snapshotSentenceAnalysis(from, 'old', Date.UTC(2026, 9, 1))] };
  const older = adaptSentenceBatch(trainer, summarizeGrammarHistory(olderHistory));
  assert.equal(older.tasks[2].grammarTarget?.id, 'ablative');
  const queued = summarizeGrammarHistory({ ...history, generatedSentences: [unseen, unseen] });
  assert.deepEqual([...queued.waiting.get('locative')!], ['ауыл']);
  assert.equal(queued.goals.get('locative')?.encounters, 3);
  assert.ok(adaptSentenceBatch(trainer, queued).tasks.every(t => t.grammarTarget?.id !== 'locative'));
  assert.ok(adaptSentenceBatch(trainer, summarizeGrammarHistory(history), new Set(['locative']))
    .tasks.every(t => t.grammarTarget?.id !== 'locative'));
  const studied = summarizeGrammarHistory({ ...history, generatedSentences: [unseen],
    studiedSentences: { [sentenceFingerprint(language, unseen.sentence)]: true } });
  assert.equal(studied.waiting.size, 0);
});

it('requires case and possessive marking in the same word, plus a different head for review', () => {
  const advanced = expandedTarget();
  const simple = { ...advanced, variant: undefined };
  assert.equal(advanced.id, 'locative');
  assert.match(grammarTargetIssue(advanced, evidenceFor(expanded(false)), undefined)!, /принадлежности/);
  const recent = adaptSentenceBatch(trainer, summarizeGrammarHistory(history)).recent.get('task-3');
  assert.equal(grammarTargetIssue(advanced, evidenceFor(expanded(true)), recent), undefined);
  assert.match(grammarTargetIssue(simple, evidenceFor(home), recent)!, /другую лексему/);
  const clone = card('clone', 'Асан ауылда отыр.', [home.words[0]!, place(['ауыл', 'да'], 'ауыл'), home.words[2]!]);
  assert.match(grammarTargetIssue(simple, evidenceFor(clone), recent)!, /состав участников/);
  assert.match(grammarTargetIssue(simple, evidenceFor(home), undefined, evidenceFor(home))!, /добавленной детали/);
});

it('does not treat a label, homonymous ending, ambiguous segmentation or detached auxiliary as proof', () => {
  const object = word(['ауыл', 'ды'], 'Object', 'ауыл', 'Verb (Past)');
  const predicate = past(['жаз', 'ды'], 'жазу');
  const minimal = card('minimal', 'Асан ауылды жазды.', [home.words[0]!, object, predicate]);
  assert.deepEqual(evidenceFor(minimal).map(o => o.id), ['accusative', 'definitePast']);
  const wrong = { ...minimal, words: [home.words[0]!, { ...object, role: 'Predicate' as const }, predicate] };
  assert.deepEqual(evidenceFor(wrong).map(o => o.id), ['definitePast']);
  const ambiguous = card('ambiguous', 'Асан келген.', [home.words[0]!, past(['кел', 'ген'], 'келу')]);
  assert.ok(!evidenceFor(ambiguous).some(o => o.id === 'definitePast'));
  const continuous = card('now', 'Асан жазып отыр.', [
    home.words[0]!, word(['жаз', 'ып'], 'Predicate', 'жазу', 'Converb'), home.words[2]!,
  ]);
  assert.ok(evidenceFor(continuous).some(o => o.id === 'actualPresent'));
  const disconnected = { ...continuous, words: continuous.words.map((w, i) => ({ ...w, clauseIndex: i === 2 ? 1 : 0 })) };
  assert.ok(!evidenceFor(disconnected).some(o => o.id === 'actualPresent'));
});

it('carried goals keep the schema and budget, reject an incomplete target locally, and still require AUDIT', async t => {
  const env = { ...process.env };
  t.after(() => {
    for (const key of ['PAPANDA_TEST_AI_HUB_URL', 'PAPANDA_TEST_AI_HUB_TOKEN']) {
      if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key];
    }
  });
  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://hub.test.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'mock-token';
  const prompts: string[] = [];
  const budgets: number[] = [];
  let rounds = 0;
  let adaptive = false;
  let rejectOnAudit = false;
  t.mock.method(globalThis, 'fetch', async (_: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string);
    const prompt: string = body.input;
    const schema = body.text.format.schema;
    const stage = prompt.split('\n')[0];
    const tasks: SentenceTask[] = JSON.parse(/^TASKS: (.+)$/m.exec(prompt)![1]);
    prompts.push(prompt);
    budgets.push(body.max_output_tokens);
    assert.equal(Boolean(tasks.find(item => item.id === 'task-3')?.grammarTarget), adaptive);
    assert.doesNotMatch(prompt, /present-[123]|2026-11-0|Асан үйде отыр|Асан мектепте жүр/);
    if (adaptive) assert.match(prompt, /nounPlaceDirection.*verified/);
    if (stage === 'COMPOSE_SENTENCES') {
      assert.deepEqual(Object.keys(schema.properties.items.items.properties), Object.keys(DRAFT_ARRAY_SCHEMA.items.properties));
      rounds++;
    }
    const fixture = expanded(adaptive && rounds > 1);
    const draft = { taskId: 'task-3', sentence: fixture.sentence };
    let data: unknown[];
    if (stage === 'COMPOSE_SENTENCES') {
      data = rounds > (adaptive ? 2 : 1) || !tasks.some(item => item.id === draft.taskId) ? [] : [draft];
    } else if (stage === 'REVIEW_AND_ANNOTATE') {
      assert.deepEqual(Object.keys(schema.properties.items.items.properties), Object.keys(SENTENCE_ARRAY_SCHEMA.items.properties));
      data = [{ ...draft, words: fixture.words, literalTranslation: 'Сильно шёл дождь, поэтому Асан остался в селе.',
        review: { natural: true, taskFit: true, analysisReliable: true } }];
    } else {
      assert.deepEqual(Object.keys(schema.properties.items.items.properties), Object.keys(QUALITY_VERDICT_SCHEMA.items.properties));
      data = [{ taskId: draft.taskId, natural: true, translation: true, roles: !rejectOnAudit, morphology: true, chain: true,
        reason: rejectOnAudit ? 'Неверная смысловая функция обстоятельства.' : '' }];
    }
    return Response.json({ model: 'mock', output_text: JSON.stringify({ items: data }) });
  });

  const old = await generateSentenceBatch('kz', [], 5);
  assert.equal(old[0]?.sentence, expanded(false).sentence);
  assert.deepEqual(budgets, [2048, 2048, 2048, 2048]);
  const oldPrompts = prompts.splice(0);
  budgets.length = rounds = 0;
  adaptive = true;
  const current = generateSentenceBatch('kz', [], 5, undefined, [], undefined, 'independent', undefined, history);
  assert.equal(current, generateSentenceBatch('kz', [], 5, undefined, [], undefined, 'independent', undefined, history));
  assert.equal((await current)[0]?.sentence, expanded(true).sentence);
  assert.deepEqual(budgets, [2048, 2048, 2048, 2048, 2048]);
  assert.match(prompts[2], /показатель принадлежности/);
  assert.ok(prompts[4].startsWith('AUDIT_SENTENCE_CARDS'));
  assert.doesNotMatch(prompts[4], /analysisReliable|taskFit/);
  assert.ok(prompts[0].length - oldPrompts[0].length < 1800);
  const chars = (prompt: string) => prompt.replace(/\r\n/g, '\n').trim().length;
  t.diagnostic(`Prompt characters (DRAFT / ANNOTATION / AUDIT): baseline ${[0, 1, 2].map(i => chars(oldPrompts[i])).join(' / ')}, adaptive ${[0, 1, 4].map(i => chars(prompts[i])).join(' / ')}.`);

  budgets.length = rounds = prompts.length = 0;
  rejectOnAudit = true;
  await assert.rejects(generateSentenceBatch('kz', [], 5, undefined, [], undefined, 'independent', undefined, history),
    /Неверная смысловая функция/);
  assert.equal(prompts.filter(prompt => prompt.startsWith('AUDIT_SENTENCE_CARDS')).length, 1);
});

it('reserves goals across workshop and trainer requests, releases them on cancellation, and respects the Hub budget', { timeout: 5000 }, async t => {
  const keys = ['PAPANDA_TEST_AI_HUB_URL', 'PAPANDA_TEST_AI_HUB_TOKEN'];
  const old = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, index) => {
    if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index];
  }));
  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://hub.test.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'mock-token';
  const controller = new AbortController();
  t.after(() => controller.abort());
  let started!: () => void;
  const workshopStarted = new Promise<void>(resolve => { started = resolve; });
  const standaloneDrafts: SentenceTask[][] = [];
  const stages: string[] = [];
  let afterCancellation = false;
  t.mock.method(globalThis, 'fetch', async (_: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.max_output_tokens, 2048);
    assert.equal(body.store, false);
    const stage = body.input.split('\n')[0];
    const tasks: SentenceTask[] = JSON.parse(/^TASKS: (.+)$/m.exec(body.input)![1]);
    if (tasks.some(task => task.develops)) {
      assert.deepEqual(tasks.map(task => task.grammarTarget?.id), [undefined, undefined, 'accusative', 'locative']);
      started();
      return new Promise((_, reject) => init?.signal?.addEventListener('abort', () =>
        reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })), { once: true }));
    }
    if (stage === 'COMPOSE_SENTENCES') standaloneDrafts.push(tasks);
    if (!afterCancellation) return Response.json({ output_text: JSON.stringify({ items: [] }) });
    stages.push(stage);
    const fixture = expanded(true);
    const draft = { taskId: 'task-3', sentence: fixture.sentence };
    const items = stage === 'COMPOSE_SENTENCES' ? (stages.length === 1 ? [draft] : []) :
      stage === 'REVIEW_AND_ANNOTATE' ? [{ ...draft, words: fixture.words, literalTranslation: 'Асан остался в родном селе.',
        review: { natural: true, taskFit: true, analysisReliable: true } }] :
        [{ taskId: draft.taskId, natural: true, translation: true, roles: true, morphology: true, chain: true, reason: '' }];
    return Response.json({ model: 'mock', output_text: JSON.stringify({ items }) });
  });

  const workshop = generateSentenceBatch('kz', [], 4, undefined, [], { signal: controller.signal, phase() {} },
    'development', undefined, history);
  const cancelled = assert.rejects(workshop, { name: 'AbortError' });
  await workshopStarted;
  await assert.rejects(generateSentenceBatch('kz', [], 5, undefined, [], undefined, 'independent', undefined, history),
    /Не получены тексты/);
  assert.equal(standaloneDrafts.length, 2);
  assert.ok(standaloneDrafts[0].every(task => !['locative', 'accusative'].includes(task.grammarTarget?.id ?? '')));
  controller.abort();
  await cancelled;
  afterCancellation = true;
  const result = await generateSentenceBatch('kz', [], 5, undefined, [], undefined, 'independent', undefined, history);
  assert.equal(standaloneDrafts[2][2].grammarTarget?.id, 'locative');
  assert.equal(result[0]?.sentence, expanded(true).sentence);
  assert.deepEqual(stages, ['COMPOSE_SENTENCES', 'REVIEW_AND_ANNOTATE', 'AUDIT_SENTENCE_CARDS', 'COMPOSE_SENTENCES']);
});

it('carries an audited Kazakh revision from study history through explanation, completion and backup v1', async t => {
  const keys = ['PAPANDA_TEST_AI_HUB_URL', 'PAPANDA_TEST_AI_HUB_TOKEN'];
  const oldEnv = keys.map(key => process.env[key]);
  const original = useStore.getState().exportProgress();
  t.after(() => {
    useStore.getState().importProgress(original);
    keys.forEach((key, index) => {
      if (oldEnv[index] === undefined) delete process.env[key]; else process.env[key] = oldEnv[index];
    });
  });
  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://hub.test.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'test-token';
  const defaults = { ...createDefaultProgress(), activeLanguages: ['kz'] };
  assert.ok(useStore.getState().importProgress(defaults).ok);
  for (const example of [home, school]) {
    useStore.getState().addSentence(example);
    useStore.getState().recordSentenceAnalysis(example, 'completed-' + example.id);
  }

  const revised = expanded(true);
  const approved = { taskId: 'task-3', natural: true, translation: true, roles: true, morphology: true, chain: true, reason: '' };
  let round = 0;
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(url), 'https://hub.test.invalid/v1/responses');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 2048);
    const prompt: string = body.input;
    const stage = prompt.split('\n')[0];
    const response = (output_text: string) => Response.json({ output_text, model: 'test-model' });
    const items = (cards: unknown[]) => response(JSON.stringify({ items: cards }));
    const annotation = (taskId: string, example: Sentence) => ({
      taskId, sentence: example.sentence, words: example.words, literalTranslation: 'Учебная имитация перевода.',
      review: { natural: true, taskFit: true, analysisReliable: true },
    });
    if (stage === 'COMPOSE_SENTENCES') {
      requests.push('draft');
      const tasks: SentenceTask[] = JSON.parse(/^TASKS: (.+)$/m.exec(prompt)![1]);
      assert.deepEqual(tasks[2].grammarTarget, expandedTarget());
      if (++round === 1) {
        // A new sentence with a plain locative does not meet the combined goal.
        return items([{ taskId: 'task-3', sentence: expanded(false).sentence }]);
      }
      assert.match(prompt, /показатель принадлежности/);
      return items([{ taskId: 'task-1', sentence: 'Асан хат жазды.' }, { taskId: 'task-3', sentence: revised.sentence }]);
    }
    if (stage === 'REVIEW_AND_ANNOTATE') {
      requests.push('annotation');
      assert.match(prompt, /LOCAL_ANALYSIS/);
      if (round === 1) return items([annotation('task-3', expanded(false))]);
      if (prompt.includes('Асан хат жазды.') && /^TASKS: .*"id":"task-1"/m.test(prompt)) {
        return items([annotation('task-1', card('unverified', 'Асан хат жазды.', [
          home.words[0], word(['хат'], 'Object', 'хат', 'Noun'), past(['жаз', 'ды'], 'жазу'),
        ]))]);
      }
      return items([annotation('task-3', revised)]);
    }
    if (stage === 'AUDIT_SENTENCE_CARDS') {
      requests.push('audit');
      assert.equal(round, 2);
      assert.match(prompt, /poss3/);
      assert.match(prompt, /"taskId":"task-1"/);
      assert.equal(useStore.getState().generatedSentences.length, 0);
      return items([approved]); // No verdict for the otherwise valid first card.
    }
    if (body.prompt_cache_key === 'papanda-explain-sentence-v3') {
      requests.push('explain');
      assert.match(prompt, /ауылында/);
      assert.match(prompt, /poss3/);
      return response('Показатель принадлежности стоит перед падежным окончанием.');
    }
    assert.equal(body.prompt_cache_key, 'papanda-discuss-sentence-v3');
    requests.push('discuss');
    assert.match(prompt, /ауылында/);
    assert.match(prompt, /poss3/);
    return response('Условный ответ обсуждения.');
  });

  const warnings: string[] = [];
  const generated = await generateSentenceBatch('kz', [], 5, undefined, [], undefined, 'independent',
    message => warnings.push(message), useStore.getState());
  assert.deepEqual(requests, ['draft', 'annotation', 'draft', 'annotation', 'annotation', 'audit']);
  assert.deepEqual(generated.map(item => item.generationTaskId), ['task-3']);
  assert.match(warnings[0], /Получено 1 из 5.*противоречивый результат/);
  useStore.getState().addGeneratedSentences(generated);
  const [saved] = useStore.getState().generatedSentences;
  assert.equal(saved.sentence, revised.sentence);
  const before = summarizeGrammarHistory(useStore.getState());
  assert.equal(before.goals.get('locative')?.encounters, 2);
  assert.deepEqual([...before.waiting.get('locative')!], ['ауыл']);

  const context = cardContext(saved);
  const packet = sentenceExplanation('kz', saved.sentence, saved.words, context);
  const index = saved.words.findIndex(token => token.text === 'ауылында');
  const occurrence = packet?.occurrences[index];
  assert.equal(occurrence?.detail?.recognition, 'ауыл + ы + нда');
  assert.ok(occurrence?.detail?.changes.some(change => change.text === 'ауылда'));
  const short = await explainWordForm({ sentence: saved.sentence, language, token: saved.words[index],
    tokens: saved.words, index, evidence: context });
  assert.match(short, /ауыл \+ ы \+ нда/);
  const summary = () => explainSentenceWithAI(saved.sentence, language, saved.literalTranslation!, saved.words, undefined, 'summary', context);
  const explanation = await summary();
  assert.equal(await summary(), explanation);
  assert.equal(requests.filter(stage => stage === 'explain').length, 1);
  await discussSentence({ sentence: saved.sentence, language, tokens: saved.words, explanation,
    translation: saved.literalTranslation!, evidence: context }, [], 'Почему выбрано это окончание?');
  assert.deepEqual(requests.slice(-2), ['explain', 'discuss']);

  useStore.getState().recordSentenceAnalysis(saved, 'completed-revision');
  useStore.getState().recordSentenceAnalysis(saved, 'completed-revision');
  const after = summarizeGrammarHistory(useStore.getState());
  assert.equal(after.goals.get('locative')?.encounters, 3);
  assert.equal(after.goals.get('locative')?.possessiveCaseSeen, true);
  assert.equal(after.waiting.has('locative'), false);
  assert.equal(adaptSentenceBatch(trainer, after).tasks.find(task => task.grammarTarget?.id === 'locative')?.grammarTarget?.variant, undefined);

  const backup = previewBackup(JSON.stringify({ app: 'papanda', version: 1, data: useStore.getState().exportProgress() }));
  assert.equal(backup.book, undefined);
  assert.ok(useStore.getState().importProgress(defaults).ok);
  assert.ok(useStore.getState().importProgress(backup.data).ok);
  assert.deepEqual(summarizeGrammarHistory(useStore.getState()), after);
  assert.deepEqual(useStore.getState().generatedSentences, [saved]);
});
