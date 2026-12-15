import './setup';
import { beforeEach, it } from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import seed from '../src/data/sentences.json';
import type { Sentence } from '../src/models/types';
import { useStore } from '../src/store/useStore';
import { createDefaultProgress } from '../src/store/progressTypes';
import {
  CORRECTION_WINDOW, compactStudyHistory, emptyStudyHistory, fingerprintHash, migrateLegacyHistory, parseStudyHistory,
  recordAnalysisFact, recordConsolidation, recordOutcome, retractConsolidation, reviseAnalysisFact, type StudyHistory,
} from '../src/store/studyHistory';
import { STUDY_HISTORY_STORAGE_KEY, hydrateStudyHistory, useStudyHistoryStore } from '../src/store/studyHistoryStore';
import { useStudyTimeStore, recordStudyTime, replaceStudyTime, STUDY_TIME_LANGUAGE_STORAGE_KEY } from '../src/store/studyTimeStore';
import { useReadingStore } from '../src/store/readingStore';
import { useBookStore } from '../src/store/bookStore';
import { observeSentence, OBSERVATION_VERSION, type Observation, type ObservedItem } from '../src/services/studyObservation';
import { PHENOMENA } from '../src/services/grammarRegistry';
import { previewBackup } from '../src/services/backupFormat';
import { importWithRestorePoint, restoreBeforeImport } from '../src/services/progressRestore';
import { progressStorage } from '../src/services/progressStorage';
import { exportStatistics } from '../src/store/statisticsBackup';
import {
  grammarRows, observedAnswers, qualitativeChanges, registryCoverage, summarizeLongTermAnalyses, wordConsolidation,
} from '../src/utils/longTermStatistics';

import { studyTimeLanguage, summarizeLanguageTime } from '../src/utils/studyTime';
import { summarizeProgress } from '../src/utils/progressSummary';

const kz = (seed as Sentence[]).filter(card => card.language === 'Қазақша');
const card = kz.find(item => item.sentence === 'Қыз қазір дүкенге бара жатыр.')!;
const day = (d: number, hour = 12) => new Date(2026, 11, d, hour).getTime();
const NOW = day(14, 18);
const item = (g: string, p: number, extra: Partial<ObservedItem> = {}): ObservedItem =>
  ({ g, p, w: 1, f: 'үйде', l: 'үй', r: 'Circumstance', co: [], c: 'Circumstance|simple|отыру', x: [1, 1, 1, 1], ...extra });
const projected = (items: ObservedItem[]): Observation => ({ status: 'projected', items, uncertain: 0, version: OBSERVATION_VERSION });
const fact = (id: string, text: string, time: number, items: ObservedItem[], language = 'Қазақша') =>
  ({ id, language, text, time, kind: 'reveal' as const, origin: 'seed' as const, observation: projected(items) });

beforeEach(() => {
  useStore.getState().importProgress(createDefaultProgress());
  useStudyHistoryStore.setState({ history: emptyStudyHistory(NOW) });
  useReadingStore.getState().importProgress({ bookmarks: [] });
});

it('T27/S07 synthetic A: 3 analyses, 2 distinct, 1 repeat; g has 5 occurrences, 3 encounters, 2 sentences', () => {
  const F = 'Асан үйде, ал Әлия үйде отыр.';
  let h = emptyStudyHistory(NOW);
  h = recordAnalysisFact(h, fact('e1', F, day(14, 9), [item('locative', 1), item('locative', 4, { l: 'үй' })]));
  h = recordAnalysisFact(h, fact('e2', F, day(14, 10), [item('locative', 1), item('locative', 4)]));
  const duplicate = recordAnalysisFact(h, fact('e2', F, day(14, 11), [item('locative', 1)]));
  assert.equal(duplicate, h, 'a repeated presentation ID changes nothing');
  h = recordAnalysisFact(h, fact('e3', 'Асан мектепте жүр.', day(14, 12), [item('locative', 1, { f: 'мектепте', l: 'мектеп' })]));
  const summary = summarizeLongTermAnalyses(h, 'kz', 'week', NOW);
  assert.deepEqual([summary.total, summary.unique, summary.repeats], [3, 2, 1]);
  assert.equal(summary.bars.reduce((sum, bar) => sum + bar.count, 0), summary.total, 'chart adds up to the total');
  const [g] = grammarRows(h, 'kz', 'week', NOW);
  assert.deepEqual([g.id, g.occurrences, g.encounters, g.sentences], ['locative', 5, 3, 2]);
  assert.deepEqual(g.lemmas, ['мектеп', 'үй']);
  // e3 in another language is separated by the filter.
  const other = recordAnalysisFact(h, fact('e4', 'Asan is at home.', day(14, 13), [], 'English'));
  assert.equal(summarizeLongTermAnalyses(other, 'kz', 'week', NOW).total, 3);
  assert.equal(summarizeLongTermAnalyses(other, 'en', 'week', NOW).total, 1);
});

it('T27/S02: a real completion is projected once; technical actions record nothing', () => {
  const observation = observeSentence(card);
  assert.equal(observation.status, 'projected');
  const ids = observation.items.map(i => i.g);
  for (const id of ['nominative', 'dative', 'actualPresent', 'converbA', 'personOther']) assert.ok(ids.includes(id), id);
  assert.equal(observation.items.filter(i => i.g === 'actualPresent').length, 1, 'a two-word construction counts once');

  const before = JSON.stringify(useStudyHistoryStore.getState().history);
  // Generation, opening a word, an experiment, a bookmark: no completion.
  useStore.getState().addGeneratedSentences([{ ...card, id: 'generated-1', sentence: 'Бала үйде отыр.', words: [] }]);
  useStore.getState().incrementShowCount('book', 'kz');
  useStore.getState().startExperiment('sentence-lessons' as never);
  useReadingStore.getState().toggleBookmark({ id: 'kazlit-1', sourceLabel: 's', sourceUrl: 'https://x', origin: 'dataset', offset: 1,
    lines: [{ rowIndex: 1, kazakh: 'а', russian: 'б' }] }, 1);
  assert.equal(JSON.stringify(useStudyHistoryStore.getState().history), before);

  // A reading line completed in the trainer, twice with the same presentation ID, counts once.
  const line = { ...card, id: 'reading-1', corpusSource: { kind: 'dataset' as const, label: 'KazLit', rowIndex: 7 } };
  useStore.getState().recordSentenceAnalysis(line, 'p1', 'translation');
  useStore.getState().recordSentenceAnalysis(line, 'p1', 'translation');
  useStore.getState().recordSentenceAnalysis(line, 'p2', 'reveal');
  const summary = summarizeLongTermAnalyses(useStudyHistoryStore.getState().history, 'kz', 'all', Date.now());
  assert.deepEqual([summary.total, summary.unique, summary.origins.reading, summary.kinds.translation, summary.kinds.reveal],
    [2, 1, 2, 1, 1]);
  assert.equal(useStore.getState().sentences.some(item => item.id === 'reading-1'), false, 'not added to the trainer');
});

it('T31/S08 synthetic D: denominator 4, disputed and skipped apart, no mastery percentage', () => {
  let h = emptyStudyHistory(NOW);
  h = recordOutcome(h, 'kz', 'Object', 'independent', day(14, 9));
  h = recordOutcome(h, 'kz', 'Object', 'assisted', day(14, 9));
  h = recordOutcome(h, 'kz', 'Subject', 'assisted', day(14, 9));
  h = recordOutcome(h, 'kz', 'Predicate', 'error', day(14, 9));
  h = recordOutcome(h, 'kz', 'Predicate', 'independent', day(14, 9));
  h = recordOutcome(h, 'kz', 'Predicate', 'disputed', day(14, 9), 'independent');
  h = recordOutcome(h, 'kz', 'Object', 'skipped', day(14, 9));
  const answers = observedAnswers(h, 'kz', 'week', NOW);
  assert.equal(answers.denominator, 4);
  assert.deepEqual(answers.totals, { independent: 1, assisted: 2, error: 1, disputed: 1, skipped: 1 });
  assert.equal(observedAnswers(emptyStudyHistory(NOW), 'kz', 'week', NOW).denominator, 0, '0 means no data');
});

it('T28/S04: 81st card and 501st event evicted, 10k events: totals exact, size and time measured, restart keeps it', async () => {
  const originalGet = AsyncStorage.getItem, originalSet = AsyncStorage.setItem;
  const storage = new Map<string, string>();
  AsyncStorage.setItem = async (key, value) => { storage.set(key, value); };
  AsyncStorage.getItem = async key => storage.get(key) ?? null;
  try {
    const lemmas = ['үй', 'мектеп', 'ауыл', 'қала', 'дүкен', 'бақ', 'өзен', 'тау'];
    let h = emptyStudyHistory(day(1) - 400 * 86_400_000);
    const started = performance.now();
    const N = 10_000;
    for (let i = 0; i < N; i++) {
      const time = day(14) - (N - i) * 3_456_000; // about 400 days
      const lemma = lemmas[i % lemmas.length];
      h = recordAnalysisFact(h, fact('e' + i, `Сөйлем ${i % 3000}.`, time, [
        item('locative', 1, { l: lemma, f: lemma + 'де', co: i % 5 ? [] : ['possession'], c: 'Circumstance|simple|' + (i % 40) }),
        item('nominative', 0, { l: 'бала', f: 'бала', r: 'Subject' }),
      ]));
      if (i % 250 === 0) h = compactStudyHistory(h, time);
    }
    h = compactStudyHistory(h, NOW);
    const elapsed = performance.now() - started;
    const json = JSON.stringify(h);
    const all = summarizeLongTermAnalyses(h, 'kz', 'all', NOW);
    assert.deepEqual([all.total, all.unique], [N, 3000], 'nothing lost beyond 80 cards / 500 events');
    const [locative] = grammarRows(h, 'kz', 'all', NOW).filter(row => row.id === 'locative');
    assert.deepEqual([locative.occurrences, locative.encounters, locative.sentences, locative.lemmas.length, locative.contexts],
      [N, N, 3000, 8, 40]);
    assert.ok(h.recent.length <= CORRECTION_WINDOW);
    const parseStart = performance.now();
    parseStudyHistory(JSON.parse(json));
    const parseMs = performance.now() - parseStart;
    console.log(`E2 measured: ${N} analyses over ~400 days → ${Buffer.byteLength(json)} bytes, ` +
      `${Object.keys(h.bins.kz).length} bins, record+compact ${elapsed.toFixed(0)} ms total, parse ${parseMs.toFixed(0)} ms`);
    assert.ok(Buffer.byteLength(json) < 1_500_000, `${Buffer.byteLength(json)} bytes`);

    // Restart: the stored history is read back as is.
    storage.set(STUDY_HISTORY_STORAGE_KEY, json);
    useStudyHistoryStore.setState({ history: emptyStudyHistory() });
    await hydrateStudyHistory(() => { throw new Error('must not migrate'); }, NOW);
    assert.equal(summarizeLongTermAnalyses(useStudyHistoryStore.getState().history, 'kz', 'all', NOW).total, N);
  } finally { AsyncStorage.getItem = originalGet; AsyncStorage.setItem = originalSet; }
});

it('S04: compaction keeps every total and distinct set exact', () => {
  let h = emptyStudyHistory(day(1));
  for (let i = 0; i < 200; i++) {
    const time = new Date(2026, 6 + (i % 5), 1 + (i % 27), 9).getTime();
    h = recordAnalysisFact(h, fact('c' + i, 'Фраза ' + (i % 37), time, [item('dative', 2, { l: 'l' + (i % 11), c: 'ctx' + (i % 7) })]));
    h = recordConsolidation(h, 'kz', 'word' + (i % 13), time);
  }
  const compacted = compactStudyHistory(h, NOW);
  assert.ok(Object.keys(compacted.bins.kz).some(key => key.length === 7), 'old days became month bins');
  assert.deepEqual(summarizeLongTermAnalyses(compacted, 'kz', 'all', NOW), summarizeLongTermAnalyses(h, 'kz', 'all', NOW));
  assert.deepEqual(grammarRows(compacted, 'kz', 'all', NOW).map(r => ({ ...r, first: '' })),
    grammarRows(h, 'kz', 'all', NOW).map(r => ({ ...r, first: '' })));
  assert.deepEqual(wordConsolidation(compacted, 'kz', 'all', NOW).reached, 13);
  assert.notEqual(compacted, h);
  assert.ok(Object.keys(h.bins.kz).every(key => key.length === 10), 'the previous state is not mutated');
});

it('T29/S05: old events keep their count; details only from one matching surviving card; corrections never double', () => {
  const other = kz.find(item => item.id !== card.id && observeSentence(item).items.length)!;
  const snapshot = (sentence: Sentence, id: string, createdAt: string) => {
    const labels = new Map<string, { label: string; count: number; examples: string[] }>();
    for (const token of sentence.words) {
      const key = token.label.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!key) continue;
      const row = labels.get(key) ?? { label: token.label.trim(), count: 0, examples: [] };
      row.count++;
      if (!row.examples.includes(token.text) && row.examples.length < 3) row.examples.push(token.text);
      labels.set(key, row);
    }
    return { id, language: sentence.language, sentence: sentence.sentence, createdAt, labels: [...labels.values()] };
  };
  const history = migrateLegacyHistory({
    sentenceAnalyses: [
      snapshot(card, 'old-1', '2026-03-02T10:00:00.000Z'),
      { ...snapshot(card, 'old-2', '2026-03-03T10:00:00.000Z'), labels: [{ label: 'stale', count: 1, examples: ['x'] }] },
      snapshot(other, 'old-3', '2026-03-04T10:00:00.000Z'),
      { id: 'old-4', language: 'Қазақша', sentence: 'Карточки уже нет.', createdAt: '2026-03-05T10:00:00.000Z', labels: [] },
    ],
    structureAttempts: [{ id: 'a1', sentenceId: 'x', language: 'Қазақша', role: 'Object', clauseIndex: 0, selected: [1],
      expected: [1], result: 'correct', hintLevel: 0, createdAt: '2026-03-02T10:00:00.000Z' }],
    // Two surviving cards with the same text as `other`: ambiguous, so no details.
    cards: [card, other, { ...other, id: 'copy' }],
    observe: observeSentence,
  }, NOW);
  assert.deepEqual(history.migration, { at: NOW, events: 4, restored: 1, countsOnly: 3, attempts: 1,
    first: Date.parse('2026-03-02T10:00:00.000Z') });
  const all = summarizeLongTermAnalyses(history, 'kz', 'all', NOW);
  assert.deepEqual([all.total, all.unique, all.projected, all.countsOnly, all.kinds.legacy], [4, 3, 1, 3, 4]);
  const dative = grammarRows(history, 'kz', 'all', NOW).find(row => row.id === 'dative')!;
  assert.equal(dative.encounters, 1, 'only the restored event contributes details');
  assert.equal(history.recent.find(event => event.id === 'old-1')?.p, 'restored');
  assert.equal(observedAnswers(history, 'kz', 'all', NOW).totals.independent, 1);

  // A confirmed correction replaces the projection once.
  const corrected = projected(observeSentence(card).items.filter(i => i.g !== 'dative'));
  const revised = reviseAnalysisFact(history, 'old-1', corrected);
  assert.equal(reviseAnalysisFact(revised, 'old-1', corrected), revised, 'idempotent');
  assert.equal(grammarRows(revised, 'kz', 'all', NOW).find(row => row.id === 'dative'), undefined);
  assert.equal(summarizeLongTermAnalyses(revised, 'kz', 'all', NOW).total, 4, 'the fact itself stays');
  assert.equal(grammarRows(revised, 'kz', 'all', NOW).find(row => row.id === 'nominative')!.occurrences,
    grammarRows(history, 'kz', 'all', NOW).find(row => row.id === 'nominative')!.occurrences);
});

it('T32/S10: phenomenon shows observed forms, lemmas, contexts and first-time combinations without levels', () => {
  let h = emptyStudyHistory(day(1));
  h = recordAnalysisFact(h, fact('q1', 'Асан үйде отыр.', day(2), [item('locative', 1)]));
  h = recordAnalysisFact(h, fact('q2', 'Асан мектепте жүр.', day(9), [item('locative', 1, { f: 'мектепте', l: 'мектеп', c: 'Circumstance|simple|жүру' })]));
  h = recordAnalysisFact(h, fact('q3', 'Ол ауылында тұрады, бірақ қалада оқиды.', day(14, 9), [
    item('locative', 1, { f: 'ауылында', l: 'ауыл', co: ['possession'], x: [2, 2, 1, 2], c: 'Circumstance|complex|тұру' }),
  ]));
  const { changes, observedBefore } = qualitativeChanges(h, 'kz', 'locative', 'week', NOW);
  assert.deepEqual(changes.map(change => [change.kind, change.value, change.first, change.count]), [
    ['combination', 'possession', '2026-12-14', 1], ['complex', 'complex', '2026-12-14', 1], ['lemma', 'ауыл', '2026-12-14', 1],
  ]);
  assert.ok(observedBefore.every(change => change.first < '2026-12-14'));
  const coverage = registryCoverage(h, 'kz');
  assert.equal(coverage.total, PHENOMENA.length);
  assert.equal(coverage.observed, 1);
  assert.ok(coverage.missing.some(row => row.id === 'ablative'), 'zero rows of the registry are listed');
});

it('T30/S06: backups with and without statistics, re-import, failed write rollback, reset', async () => {
  const originalGet = AsyncStorage.getItem, originalSet = AsyncStorage.setItem;
  const storage = new Map<string, string>();
  AsyncStorage.setItem = async (key, value) => { storage.set(key, value); };
  AsyncStorage.getItem = async key => storage.get(key) ?? null;
  try {
    useStore.getState().recordSentenceAnalysis(card, 'b1');
    useStore.getState().recordSentenceAnalysis(card, 'b2');
    const stats = exportStatistics();
    const data = useStore.getState().exportProgress();
    const bytes = Buffer.byteLength(JSON.stringify({ app: 'papanda', version: 1, data, statistics: stats }));
    console.log(`E2 measured backup with 2 analyses and statistics: ${bytes} bytes`);

    // Old backup v1 without the field (with and without book): history is rebuilt from its own window.
    const old = previewBackup(JSON.stringify({ app: 'papanda', version: 1, data }));
    assert.equal(old.statistics, undefined);
    await importWithRestorePoint(old.data, old.book, old.reading, old.statistics);
    let summary = summarizeLongTermAnalyses(useStudyHistoryStore.getState().history, 'kz', 'all', Date.now());
    assert.deepEqual([summary.total, summary.kinds.legacy], [2, 2]);
    const withBook = previewBackup(JSON.stringify({ app: 'papanda', version: 1, data, book: useBookStore.getState().exportProgress() }));
    assert.equal(withBook.statistics, undefined);

    // New backup: the exact history, and re-importing it does not double anything.
    const fresh = previewBackup(JSON.stringify({ app: 'papanda', version: 1, data, statistics: stats }));
    await importWithRestorePoint(fresh.data, fresh.book, fresh.reading, fresh.statistics);
    await importWithRestorePoint(fresh.data, fresh.book, fresh.reading, fresh.statistics);
    assert.deepEqual(useStudyHistoryStore.getState().history, stats.history);
    summary = summarizeLongTermAnalyses(useStudyHistoryStore.getState().history, 'kz', 'all', Date.now());
    assert.deepEqual([summary.total, summary.kinds.reveal], [2, 2]);
    await restoreBeforeImport();
    assert.deepEqual(useStudyHistoryStore.getState().history, stats.history);

    assert.throws(() => previewBackup(JSON.stringify({ app: 'papanda', version: 1, data,
      statistics: { history: { ...stats.history, version: 9 }, studyTimeByLanguage: {} } })), /История изучения/);
  } finally { AsyncStorage.getItem = originalGet; AsyncStorage.setItem = originalSet; }

  // A failed write rolls the statistics back with the progress.
  const before = exportStatistics();
  AsyncStorage.setItem = async key => { if (key === STUDY_HISTORY_STORAGE_KEY) throw new Error('Disk full'); };
  try {
    await assert.rejects(importWithRestorePoint(createDefaultProgress(), undefined, undefined,
      { history: emptyStudyHistory(), studyTimeByLanguage: {} }));
  } finally { AsyncStorage.setItem = originalSet; }
  assert.deepEqual(exportStatistics(), before);
  await progressStorage.flush().catch(() => {});

  // Reset clears the statistics only; bookmarks and the dictionary stay.
  useReadingStore.getState().toggleBookmark({ id: 'kazlit-9', sourceLabel: 's', sourceUrl: 'https://x', origin: 'dataset', offset: 9,
    lines: [{ rowIndex: 9, kazakh: 'а', russian: 'б' }] }, 9);
  const words = useStore.getState().words.length;
  useStore.getState().resetStatistics();
  assert.equal(summarizeLongTermAnalyses(useStudyHistoryStore.getState().history, 'kz', 'all', Date.now()).total, 0);
  assert.deepEqual(useStudyTimeStore.getState().byLanguage, {});
  assert.equal(useReadingStore.getState().bookmarks.length, 1);
  assert.equal(useStore.getState().words.length, words);
  useReadingStore.getState().importProgress({ bookmarks: [] });
});

it('S13: time by language with old unattributed time, day boundary and period filter', async () => {
  await replaceStudyTime({ '2026-12-14T08': { words: 60_000 } }, {});
  recordStudyTime('sentences', day(14, 9), day(14, 9) + 30_000, 'kz');
  recordStudyTime('wink', day(14, 23) + 3_590_000, day(15, 0) + 10_000, 'en'); // crosses midnight into next week day
  recordStudyTime('words', day(14, 10), day(14, 10) + 20_000, 'multi');
  recordStudyTime('other', day(14, 11), day(14, 11) + 5_000, 'none');
  const { history, byLanguage } = useStudyTimeStore.getState();
  const week = summarizeLanguageTime(history, byLanguage, 'week', 0, day(14, 18));
  assert.equal(week.total, 60_000 + 30_000 + 20_000 + 20_000 + 5_000);
  assert.deepEqual(week.languages, { kz: 30_000, en: 20_000, multi: 20_000, none: 5_000 });
  assert.equal(week.unattributed, 60_000, 'time measured before language attribution stays in the total');
  const day15 = summarizeLanguageTime(history, byLanguage, 'day', 0, day(15, 8));
  assert.deepEqual(day15.languages, { en: 10_000 });
  const empty = summarizeLanguageTime({}, {}, 'week', 0, NOW);
  assert.equal(empty.measured, false, 'no measurement is different from zero');
  await replaceStudyTime({}, {});
  assert.equal(studyTimeLanguage('Reading', 'sentences', undefined, ['en', 'kz']), 'kz');
  assert.equal(studyTimeLanguage('Brain Workout', 'wink', 'it', ['en', 'it']), 'it');
  assert.equal(studyTimeLanguage('Word Triples', 'words', 'it', ['en', 'it']), 'multi', 'several languages are not guessed');
  assert.equal(studyTimeLanguage('Word Triples', 'words', undefined, ['kz']), 'kz');
  assert.equal(studyTimeLanguage('Settings', 'other', 'kz', ['kz']), 'none');
  assert.ok(STUDY_TIME_LANGUAGE_STORAGE_KEY);
});

it('S14: words reaching the criterion by period, again counted apart, undo retracts, old profile has no history', () => {
  const key = useStore.getState().words.find(word => word.eng)!.eng!;
  useStore.getState().markWordKnown(key, 'kz', true);
  useStore.getState().markWordKnown(key, 'kz', true); // no new transition
  let h = useStudyHistoryStore.getState().history;
  assert.equal(wordConsolidation(h, 'kz', 'week', Date.now()).reached, 1);
  useStore.getState().markWordKnown(key, 'kz', false);
  useStore.getState().markWordKnown(key, 'kz', true); // reached again
  h = useStudyHistoryStore.getState().history;
  assert.deepEqual([wordConsolidation(h, 'kz', 'week', Date.now()).reached, wordConsolidation(h, 'kz', 'week', Date.now()).again], [1, 1]);
  assert.equal(wordConsolidation(h, 'en', 'week', Date.now()).reached, 0, 'other language is separate');

  // Calendar boundaries: Sunday 13 Dec belongs to the previous week, 30 Nov to the previous month.
  let b = emptyStudyHistory(day(1));
  b = recordConsolidation(b, 'kz', 'a', new Date(2026, 10, 30, 23, 59).getTime());
  b = recordConsolidation(b, 'kz', 'b', day(13, 23));
  b = recordConsolidation(b, 'kz', 'c', day(14, 0) + 1);
  b = recordConsolidation(b, 'kz', 'c', day(14, 5));
  assert.equal(wordConsolidation(b, 'kz', 'week', NOW).reached, 1);
  assert.equal(wordConsolidation(b, 'kz', 'month', NOW).reached, 2);
  assert.equal(wordConsolidation(b, 'kz', 'all', NOW).reached, 3);
  const retracted = retractConsolidation(b, 'kz', 'c', day(14, 4));
  assert.deepEqual([wordConsolidation(retracted, 'kz', 'week', NOW).events, wordConsolidation(retracted, 'kz', 'week', NOW).reached], [1, 1]);
  assert.equal(emptyStudyHistory(NOW).since, NOW, 'history of consolidation starts at a stated date');
});

it('V01: the summary now reads the long-term history; the old window metric stays available', () => {
  for (let i = 0; i < 3; i++) useStore.getState().recordSentenceAnalysis(card, 's' + i);
  const legacy = summarizeProgress(useStore.getState().sentenceAnalyses, 'kz', 'week', Date.now());
  const long = summarizeLongTermAnalyses(useStudyHistoryStore.getState().history, 'kz', 'week', Date.now());
  assert.deepEqual([legacy.total, legacy.unique], [long.total, long.unique]);
  assert.equal(fingerprintHash('kz', card.sentence), fingerprintHash('Қазақша', card.sentence + ' '), 'same identity as the existing fingerprint');
});

it('S06: a damaged stored history is rejected, never half-read', () => {
  const valid: StudyHistory = recordAnalysisFact(emptyStudyHistory(NOW), fact('v1', 'А.', NOW, [item('locative', 0)]));
  assert.doesNotThrow(() => parseStudyHistory(JSON.parse(JSON.stringify(valid))));
  const broken = JSON.parse(JSON.stringify(valid));
  broken.bins.kz['2026-12-14'].g.locative.s = [99];
  assert.throws(() => parseStudyHistory(broken));
  const unknown = JSON.parse(JSON.stringify(valid));
  unknown.bins.kz['2026-12-14'].g.invented = unknown.bins.kz['2026-12-14'].g.locative;
  assert.throws(() => parseStudyHistory(unknown), 'no phenomenon outside the registry');
});
