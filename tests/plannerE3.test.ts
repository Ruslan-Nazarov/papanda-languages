import './setup';
import * as assert from 'node:assert/strict';
import { beforeEach, it } from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Sentence, SyntaxRole, Token } from '../src/models/types';
import { previewBackup } from '../src/services/backupFormat';
import { GOAL_REGISTRY, goalStates } from '../src/services/grammarGoalRegistry';
import { PHENOMENA, phenomenon } from '../src/services/grammarRegistry';
import { importWithRestorePoint } from '../src/services/progressRestore';
import { ADAPTIVE_PLAN_VERSION, adaptSentenceBatch, summarizeGrammarHistory, type SentencePlanningHistory } from '../src/services/sentenceAdaptivePlan';
import { analyzeSentence } from '../src/services/sentenceAnalysis';
import { planSentenceBatch, type SentenceTask } from '../src/services/sentenceCurriculum';
import { generateSentenceBatch } from '../src/services/sentenceGeneration';
import { grammarGoals, grammarOccurrences, grammarTargetIssue } from '../src/services/sentenceGrammarGoals';
import { buildStatisticsPrompt, buildStatisticsReport, generateHeuristicReport, type StatisticsReportPayload } from '../src/services/statisticsAiService';
import { observeSentence } from '../src/services/studyObservation';
import { createDefaultProgress } from '../src/store/progressTypes';
import { exportStatistics } from '../src/store/statisticsBackup';
import { emptyStudyHistory, recordAnalysisFact, type StudyHistory } from '../src/store/studyHistory';
import { planningHistory, replaceStudyHistory, useStudyHistoryStore } from '../src/store/studyHistoryStore';
import { useStore } from '../src/store/useStore';
import { grammarRows } from '../src/utils/longTermStatistics';
import { buildLearningSummary, learningFactGroups, learningFacts } from '../src/utils/statisticsReport';

const language = 'Қазақша';
const word = (parts: string[], role: SyntaxRole, dictionary_form: string, label: string, clauseIndex = 0): Token => ({
  text: parts.join(''), parts, role, dictionary_form, label, clauseIndex, translation: 'слово', is_in_my_dict: false,
});
const card = (id: string, sentence: string, words: Token[]): Sentence => ({ id, sentence, language, words });
const place = (parts: string[], lemma: string) => word(parts, 'Circumstance', lemma, 'Noun (Locative)');
const home = card('home', 'Асан үйде отыр.', [
  word(['Асан'], 'Subject', 'Асан', 'Proper'), place(['үй', 'де'], 'үй'), word(['отыр'], 'Predicate', 'отыру', 'Verb'),
]);
const school = card('school', 'Асан мектепте жүр.', [
  word(['Асан'], 'Subject', 'Асан', 'Proper'), place(['мектеп', 'те'], 'мектеп'), word(['жүр'], 'Predicate', 'жүру', 'Verb'),
]);
const question = (parts: string[]) => card('question', 'Сен ертең бізге ' + parts.join('') + ' бе?', [
  word(['Сен'], 'Subject', 'сен', 'Pronoun'), word(['ертең'], 'Adverbial', 'ертең', 'Time'),
  word(['бізге'], 'Adverbial', 'біз', 'Pronoun'), word(parts, 'Predicate', 'келу', 'Verb (Future)'),
  word(['бе'], 'Predicate', 'бе', 'Particle'),
]);
const willCome = question(['кел', 'е', 'сің']);
const unsegmented = question(['келесің']);

const day = (n: number) => Date.UTC(2026, 10, n, 9);
function longTerm(cards: [Sentence, string, number][], base: StudyHistory = emptyStudyHistory(day(1))) {
  return cards.reduce((history, [item, id, time]) => recordAnalysisFact(history, {
    id, language, text: item.sentence, time, kind: 'reveal', origin: 'generated', observation: observeSentence(item),
  }), base);
}
const withCards: SentencePlanningHistory = {
  sentences: [home, school],
  sentenceAnalyses: [],
  generatedSentences: [], studiedSentences: {},
};
// The same three presentations as the ENG-02C history fixture, now only in the long-term history.
const evicted = (): SentencePlanningHistory => ({
  sentences: [], sentenceAnalyses: [], generatedSentences: [], studiedSentences: {},
  studyHistory: longTerm([[home, 'p1', day(1)], [home, 'p2', day(2)], [school, 'p3', day(3)]]),
});
const trainer = planSentenceBatch(5, false, 'independent', 'kz');

beforeEach(async () => {
  useStore.getState().importProgress({ ...createDefaultProgress(), activeLanguages: ['kz'] });
  await replaceStudyHistory(emptyStudyHistory());
});

it('T33/S11: after the cards and the 500-event window are gone, the history still steers the existing plan', async () => {
  const { snapshotSentenceAnalysis } = await import('../src/utils/sentenceStatistics');
  const cards = summarizeGrammarHistory({ ...withCards, sentenceAnalyses: [
    snapshotSentenceAnalysis(home, 'p1', day(1)), snapshotSentenceAnalysis(home, 'p2', day(2)), snapshotSentenceAnalysis(school, 'p3', day(3))] });
  const history = summarizeGrammarHistory(evicted());
  const before = adaptSentenceBatch(trainer, cards);
  const after = adaptSentenceBatch(trainer, history);
  // Same targets as with the surviving cards: review on other lexis, new goals kept, the same complication.
  assert.deepEqual(after.tasks.map(task => task.grammarTarget), before.tasks.map(task => task.grammarTarget));
  assert.deepEqual(after.tasks.map(task => task.grammarTarget?.id), [undefined, 'actualPresent', 'locative', 'accusative', 'dative']);
  assert.equal(after.tasks[2].grammarTarget?.varyContext, true);
  assert.equal(after.tasks[2].grammarTarget?.variant, 'possessive-case');
  assert.deepEqual([...after.recent.get('task-3')!.lemmas].sort(), ['мектеп', 'үй']);
  // The programme itself is unchanged: only optional targets are added.
  assert.deepEqual(after.tasks.map(({ grammarTarget, ...task }) => task), trainer);
  const locative = history.goals.get('locative')!;
  assert.deepEqual([locative.encounters, locative.occurrences, locative.contexts.size, locative.source], [3, 3, 2, 'history']);
  // A development series keeps its four steps and order.
  const series = planSentenceBatch(4, false, 'development', 'kz');
  assert.deepEqual(adaptSentenceBatch(series, history).tasks.map(({ grammarTarget, ...task }) => task), series);
});

it('T33/S11: empty, unusable or foreign history gives the previous plan; only the goal function counts', () => {
  const empty = { ...evicted(), studyHistory: emptyStudyHistory() };
  assert.equal(adaptSentenceBatch(trainer, summarizeGrammarHistory(empty)).tasks, trainer);
  const { studyHistory, ...old } = evicted();
  assert.ok(studyHistory);
  assert.equal(adaptSentenceBatch(trainer, summarizeGrammarHistory(old)).tasks, trainer);
  const english = card('en', 'Tom is at home.', [word(['Tom'], 'Subject', 'Tom', 'Proper'), word(['is'], 'Predicate', 'be', 'Verb')]);
  const foreign = longTerm([[{ ...english, language: 'English' }, 'e1', day(1)]]);
  assert.equal(adaptSentenceBatch(trainer, summarizeGrammarHistory({ ...empty, studyHistory: foreign })).tasks, trainer);
  // A dative in the function of an object is not evidence for the "direction" goal.
  const object = card('object', 'Асан досына жазды.', [
    word(['Асан'], 'Subject', 'Асан', 'Proper'), word(['дос', 'ы', 'на'], 'Object', 'дос', 'Noun (Dative)'),
    word(['жаз', 'ды'], 'Predicate', 'жазу', 'Verb (Past)')]);
  const items = observeSentence(object).items;
  assert.ok(items.some(item => item.g === 'dative' && item.r === 'Object'));
  const evidence = summarizeGrammarHistory({ ...empty, studyHistory: longTerm([[object, 'o1', day(1)]]) });
  assert.equal(evidence.goals.has('dative'), false);
  assert.equal(evidence.goals.get('definitePast')?.encounters, 1);
});

it('T33/S11: queued cards wait, already analysed ones (even outside the window) do not, reservations exclude goals', () => {
  const queued = { ...home, id: 'queued', sentence: 'Асан ауылда отыр.', source: 'generated' as const,
    words: [home.words[0], place(['ауыл', 'да'], 'ауыл'), home.words[2]] };
  const waiting = summarizeGrammarHistory({ ...evicted(), generatedSentences: [queued] });
  assert.deepEqual([...waiting.waiting.get('locative')!], ['ауыл']);
  assert.ok(adaptSentenceBatch(trainer, waiting).tasks.every(task => task.grammarTarget?.id !== 'locative'));
  // Analysed long ago: in the long-term history, no longer in the window or in studiedSentences.
  const studied = evicted();
  studied.studyHistory = longTerm([[queued, 'q1', day(4)]], studied.studyHistory);
  assert.equal(summarizeGrammarHistory({ ...studied, generatedSentences: [queued] }).waiting.size, 0);
  assert.ok(adaptSentenceBatch(trainer, summarizeGrammarHistory(evicted()), new Set(['locative']))
    .tasks.every(task => task.grammarTarget?.id !== 'locative'));
  const states = goalStates(waiting);
  assert.equal(states.find(state => state.id === 'locative')?.state, 'waiting');
  assert.equal(states.find(state => state.id === 'ablative')?.state, 'new');
  assert.equal(goalStates(summarizeGrammarHistory(evicted())).find(state => state.id === 'locative')?.harder, true);
});

it('S11: registry of goals — supported goals have a rule, a check and a task; every other phenomenon has a reason', () => {
  assert.equal(GOAL_REGISTRY.length, PHENOMENA.length);
  const goals = GOAL_REGISTRY.filter(item => item.support.status === 'goal').map(item => item.id).sort();
  assert.deepEqual(goals, Object.keys(grammarGoals).sort());
  assert.equal(goals.length, 8);
  for (const item of GOAL_REGISTRY) {
    if (item.support.status === 'goal') assert.ok(item.support.tasks && item.support.basis, item.id);
    else assert.ok(item.support.reason.length > 20, item.id);
  }
  assert.equal(phenomenon('plural')?.category, 'number');
  // The eighth goal is given only to a present-tense question; past questions keep definitePast.
  const ten = planSentenceBatch(10, false, 'independent', 'kz');
  const plan = adaptSentenceBatch(ten, summarizeGrammarHistory(evicted()));
  assert.equal(ten[8].focus, 'question');
  assert.equal(plan.tasks[8].grammarTarget?.id, 'presentFuture');
});

it('T34/S11: the present-future goal is accepted only when the form and its function are confirmed', () => {
  const target = { id: 'presentFuture' as const, instruction: grammarGoals.presentFuture.instruction };
  const evidence = (item: Sentence) => grammarOccurrences(analyzeSentence({ taskId: item.id, sentence: item.sentence }, item));
  assert.equal(grammarTargetIssue(target, evidence(willCome), undefined), undefined);
  // A label without matching segmentation is not proof; the form is not called an error either.
  const issue = grammarTargetIssue(target, evidence(unsegmented), undefined)!;
  assert.match(issue, /не подтверждены разметкой и локальным чтением/);
  assert.doesNotMatch(issue, /ошибк|неправильн|неверн/);
  assert.match(grammarTargetIssue(target, evidence(home), undefined)!, /не подтверждены/);
});

const hubEnv = (t: { after: (fn: () => void) => void }) => {
  const keys = ['PAPANDA_TEST_AI_HUB_URL', 'PAPANDA_TEST_AI_HUB_TOKEN'];
  const old = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, index) => {
    if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index];
  }));
  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://hub.test.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'mock-token';
};

it('T34/T38/K13: history → plan → DRAFT → ANNOTATION → local check → AUDIT → card → completion → next plan → backup', async t => {
  hubEnv(t);
  const storage = new Map<string, string>();
  t.mock.method(AsyncStorage, 'setItem', async (key: string, value: string) => { storage.set(key, value); });
  t.mock.method(AsyncStorage, 'getItem', async (key: string) => storage.get(key) ?? null);
  await replaceStudyHistory(evicted().studyHistory!);
  const stages: string[] = [];
  let round = 0;
  t.mock.method(globalThis, 'fetch', async (_: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.max_output_tokens, 2048);
    assert.equal(body.store, false);
    const prompt: string = body.input;
    // The history itself is never sent: no event ids, dates, earlier sentences or counts.
    assert.doesNotMatch(prompt, /\bp[123]\b|2026-11-0|Асан үйде отыр|Асан мектепте жүр|"encounters"|"occurrences"/);
    const stage = prompt.split('\n')[0];
    stages.push(stage);
    const tasks: SentenceTask[] = JSON.parse(/^TASKS: (.+)$/m.exec(prompt)![1]);
    const fixture = round === 1 ? unsegmented : willCome;
    const draft = { taskId: 'task-9', sentence: fixture.sentence };
    let items: unknown[];
    if (stage === 'COMPOSE_SENTENCES') {
      round++;
      assert.deepEqual(tasks.find(task => task.id === 'task-9')?.grammarTarget,
        { id: 'presentFuture', instruction: grammarGoals.presentFuture.instruction });
      items = [{ ...draft, sentence: (round === 1 ? unsegmented : willCome).sentence }];
    } else if (stage === 'REVIEW_AND_ANNOTATE') {
      items = [{ ...draft, words: (round === 1 ? unsegmented : willCome).words, literalTranslation: 'Ты завтра придёшь к нам?',
        review: { natural: true, taskFit: true, analysisReliable: true } }];
    } else {
      assert.equal(stage, 'AUDIT_SENTENCE_CARDS');
      assert.match(prompt, /presentFuture/);
      items = [{ taskId: 'task-9', natural: true, translation: true, roles: true, morphology: true, chain: true, reason: '' }];
    }
    return Response.json({ model: 'mock', output_text: JSON.stringify({ items }) });
  });

  const warnings: string[] = [];
  const generated = await generateSentenceBatch('kz', [], 10, undefined, [], undefined, 'independent',
    message => warnings.push(message), planningHistory(useStore.getState()));
  // The false combination is rejected locally before AUDIT; one AUDIT for the confirmed card; no extra mandatory call.
  assert.deepEqual(stages, ['COMPOSE_SENTENCES', 'REVIEW_AND_ANNOTATE', 'COMPOSE_SENTENCES', 'REVIEW_AND_ANNOTATE', 'AUDIT_SENTENCE_CARDS']);
  assert.deepEqual(generated.map(item => item.sentence), [willCome.sentence]);
  assert.match(warnings[0], /Получено 1 из 10/);
  useStore.getState().addGeneratedSentences(generated);
  const [saved] = useStore.getState().generatedSentences;
  assert.equal(goalStates(summarizeGrammarHistory(planningHistory(useStore.getState())))
    .find(state => state.id === 'presentFuture')?.state, 'waiting');

  // Completion writes the new history; the next plan reviews the goal on another lemma.
  useStore.getState().recordSentenceAnalysis(saved, 'done-1');
  useStore.getState().recordSentenceAnalysis(saved, 'done-1');
  const next = summarizeGrammarHistory(planningHistory(useStore.getState()));
  assert.equal(next.waiting.has('presentFuture'), false);
  assert.equal(next.goals.get('presentFuture')?.encounters, 1);
  const plan = adaptSentenceBatch(planSentenceBatch(10, false, 'independent', 'kz'), next);
  assert.equal(plan.tasks[8].grammarTarget?.varyContext, true);
  assert.ok(plan.recent.get('task-9')!.lemmas.has('келу'));

  // Backup v1 with statistics restores the same history and the same next plan.
  const backup = previewBackup(JSON.stringify({ app: 'papanda', version: 1, data: useStore.getState().exportProgress(), statistics: exportStatistics() }));
  await importWithRestorePoint(createDefaultProgress(), undefined, undefined, { history: emptyStudyHistory(), studyTimeByLanguage: {} });
  assert.equal(summarizeGrammarHistory(planningHistory(useStore.getState())).goals.size, 0);
  await importWithRestorePoint(backup.data, backup.book, backup.reading, backup.statistics);
  assert.deepEqual(adaptSentenceBatch(planSentenceBatch(10, false, 'independent', 'kz'),
    summarizeGrammarHistory(planningHistory(useStore.getState()))).tasks, plan.tasks);
});

it('K13/S11: a requested lemma keeps the previous plan; the request key carries the plan version and history', async t => {
  hubEnv(t);
  const drafts: SentenceTask[][] = [];
  t.mock.method(globalThis, 'fetch', async (_: RequestInfo | URL, init?: RequestInit) => {
    const prompt: string = JSON.parse(String(init?.body)).input;
    if (prompt.startsWith('COMPOSE_SENTENCES')) drafts.push(JSON.parse(/^TASKS: (.+)$/m.exec(prompt)![1]));
    return Response.json({ output_text: JSON.stringify({ items: [] }) });
  });
  await assert.rejects(generateSentenceBatch('kz', [], 5, { lemma: 'үй', translation: 'дом' }, [], undefined, 'independent', undefined, evicted()));
  assert.ok(drafts[0].every(task => !task.grammarTarget));
  assert.equal(typeof ADAPTIVE_PLAN_VERSION, 'string');
  const first = generateSentenceBatch('kz', [], 5, undefined, [], undefined, 'independent', undefined, evicted());
  const same = generateSentenceBatch('kz', [], 5, undefined, [], undefined, 'independent', undefined, evicted());
  const other = generateSentenceBatch('kz', [], 5, undefined, [], undefined, 'independent', undefined,
    { ...evicted(), studyHistory: emptyStudyHistory() });
  assert.equal(first, same);
  assert.notEqual(first, other);
  await Promise.allSettled([first, other]);
});

it('T33: concurrent long-term plans reserve goals; cancellation and a failed batch release them', { timeout: 5000 }, async t => {
  hubEnv(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  let started!: () => void;
  const workshopStarted = new Promise<void>(resolve => { started = resolve; });
  const drafts: SentenceTask[][] = [];
  t.mock.method(globalThis, 'fetch', async (_: RequestInfo | URL, init?: RequestInit) => {
    const prompt: string = JSON.parse(String(init?.body)).input;
    const tasks: SentenceTask[] = JSON.parse(/^TASKS: (.+)$/m.exec(prompt)![1]);
    if (tasks.some(task => task.develops)) {
      started();
      return new Promise((_, reject) => init?.signal?.addEventListener('abort', () =>
        reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })), { once: true }));
    }
    if (prompt.startsWith('COMPOSE_SENTENCES')) drafts.push(tasks);
    return Response.json({ output_text: JSON.stringify({ items: [] }) });
  });
  const workshop = generateSentenceBatch('kz', [], 4, undefined, [], { signal: controller.signal, phase() {} }, 'development', undefined, evicted());
  const cancelled = assert.rejects(workshop, { name: 'AbortError' });
  await workshopStarted;
  await assert.rejects(generateSentenceBatch('kz', [], 5, undefined, ['a'], undefined, 'independent', undefined, evicted()));
  const reserved = adaptSentenceBatch(planSentenceBatch(4, false, 'development', 'kz'), summarizeGrammarHistory(evicted()))
    .tasks.flatMap(task => task.grammarTarget ? [task.grammarTarget.id] : []);
  assert.ok(reserved.length);
  assert.ok(drafts[0].every(task => !reserved.includes(task.grammarTarget?.id as never)));
  controller.abort();
  await cancelled;
  // After the cancellation and the failed (empty) batch, nothing stays reserved.
  await assert.rejects(generateSentenceBatch('kz', [], 5, undefined, ['b'], undefined, 'independent', undefined, evicted()));
  assert.deepEqual(drafts.at(-1)!.map(task => task.grammarTarget?.id),
    adaptSentenceBatch(trainer, summarizeGrammarHistory(evicted())).tasks.map(task => task.grammarTarget?.id));
});

const payload = (history: StudyHistory): StatisticsReportPayload => ({
  summary: { totalWords: 10, seenWords: 2, learnedWords: 1, showsToday: 0 },
  activity: { totalShows14Days: 0, activeDays: 0 },
  languages: [], repetition: { unseenWords: 8, buckets: [] }, imw: { overall: 0, byLanguage: [] },
  longTerm: buildLearningSummary(history, ['kz'], 'all', day(10), { kz: 30 * 60_000 }),
});

it('T35/S12: one programmatic summary for the screen, the local report and the prompt; empty and small history', () => {
  const empty = learningFacts(payload(emptyStudyHistory(day(1))).longTerm!);
  assert.match(empty.join('\n'), /0 завершённых разборов/);
  assert.match(empty.join('\n'), /наблюдений недостаточно — разборов меньше 5 \(0\), оцениваемых ответов меньше 10 \(0\)/i);
  assert.match(empty.join('\n'), /оцениваемых ответов в «Разбери сам» нет/i);

  const small = evicted().studyHistory!;
  const facts = learningFacts(payload(small).longTerm!);
  const locative = grammarRows(small, 'kz', 'all', day(10)).find(row => row.id === 'locative')!;
  assert.ok(facts.some(line => line.includes(`«${locative.title}» — ${locative.encounters} встречи, ${locative.contexts} разных контекста`)));
  assert.ok(facts.some(line => /3 завершённых разбора \(2 разных предложения\)/.test(line)));
  assert.ok(facts.some(line => /явлений реестра kz-2 наблюдалось \d+ из 31/i.test(line)));
  assert.ok(facts.some(line => /время изучения 30 мин/i.test(line)));
  // UI-01F: language and period are named once per language, not on every line.
  const groups = learningFactGroups(payload(small).longTerm!);
  assert.deepEqual(groups.map(group => group.heading), ['Қазақша · за всё время']);
  assert.equal(facts.filter(line => line.includes('Қазақша')).length, 1);
  assert.equal(facts[0], 'Қазақша · за всё время:');
  const report = generateHeuristicReport(payload(small));
  for (const line of facts) assert.ok(report.includes(line), line);
  for (const heading of ['### 📊 Оценка темпа и словарного запаса', '### 🎯 Грамматика и разбор предложений', '### 💡 Персональные рекомендации и план']) {
    assert.ok(report.includes(heading));
  }
  assert.doesNotMatch(report, /освоил|уровень владения|балл/);
  const prompt = buildStatisticsPrompt(payload(small));
  for (const line of facts) assert.ok(prompt.includes(line), line);
  assert.match(prompt, /Не вычисляй новые проценты/);
  assert.match(prompt, /не меняют план генерации/);
  assert.equal(prompt.match(/"longTerm"/g), null);
});

it('T35/S12/K13: local report needs no call; quota failure and missing gateway are shown; cancellation stays a cancellation', async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push(String(url));
    if (String(url).includes('abort')) return new Promise((_, reject) => init?.signal?.addEventListener('abort', () =>
      reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })), { once: true }));
    return new Response(JSON.stringify({ error: 'quota' }), { status: 429 });
  });
  const keys = ['PAPANDA_TEST_AI_HUB_URL', 'PAPANDA_TEST_AI_HUB_TOKEN'];
  const old = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, index) => {
    if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index];
  }));
  keys.forEach(key => delete process.env[key]);
  const data = payload(evicted().studyHistory!);
  const unconfigured = await buildStatisticsReport(data);
  assert.equal(unconfigured.source, 'local');
  assert.match(unconfigured.notice!, /не настроен/);
  assert.equal(calls.length, 0);

  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://hub.test.invalid/v1';
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = 'mock-token';
  const local = await buildStatisticsReport(data, undefined, 'local');
  assert.deepEqual([local.source, local.notice, calls.length], ['local', undefined, 0]);
  const quota = await buildStatisticsReport(data);
  assert.equal(quota.source, 'local');
  assert.match(quota.notice!, /Модель недоступна/);
  assert.equal(quota.text, generateHeuristicReport(data));
  assert.ok(calls.length >= 1);

  process.env.PAPANDA_TEST_AI_HUB_URL = 'https://abort.test.invalid/v1';
  const controller = new AbortController();
  const pending = buildStatisticsReport(data, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

it('E3: the history read by the planner is the stored one; the store adds it next to the progress fields', () => {
  useStudyHistoryStore.setState({ history: evicted().studyHistory! });
  const planning = planningHistory(useStore.getState());
  assert.equal(planning.studyHistory, useStudyHistoryStore.getState().history);
  assert.equal(planning.sentenceAnalyses, useStore.getState().sentenceAnalyses);
});
