import './setup';
import { beforeEach, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Sentence, Token } from '../src/models/types';
import { snapshotSentenceAnalysis, summarizeSentenceAnalyses, formatTimes } from '../src/utils/sentenceStatistics';
import { isLanguageActive } from '../src/constants/languages';
import { useStore } from '../src/store/useStore';
import { createDefaultProgress } from '../src/store/progressTypes';
import { parseProgress } from '../src/store/progressValidation';
import { previewBackup } from '../src/services/backupFormat';

const now = new Date(2026, 10, 1, 12).getTime();
const token = (text: string, label: string): Token => ({ text, label, role: 'Predicate', translation: '', is_in_my_dict: false });
const sentence: Sentence = { id: 'sample', language: 'English', sentence: 'She read and wrote.',
  words: [token('She', 'Pronoun'), token('read', 'Verb (Past)'), token('wrote', 'Verb (Past)')] };
beforeEach(() => { useStore.getState().importProgress(createDefaultProgress()); });

it('counts token occurrences separately from analyses, ranks forms, and filters languages and days', () => {
  const first = snapshotSentenceAnalysis(sentence, 'one', now);
  const repeat = snapshotSentenceAnalysis(sentence, 'two', now - 86400000);
  const italian = snapshotSentenceAnalysis({ ...sentence, language: 'Italiano', words: [token('letto', 'Participle')] }, 'three', now);
  const summary = summarizeSentenceAnalyses([first, repeat, italian], undefined, now);
  assert.equal(summary.total, 3);
  assert.equal(summary.unique, 2);
  assert.equal(summary.today, 2);
  assert.deepEqual(summary.forms.map(row => [row.title, row.count, row.sentences]), [
    ['Прошедшее время', 4, 2], ['Причастие', 1, 1],
  ]);
  assert.deepEqual(summary.forms[0].examples, ['read', 'wrote']);
  assert.equal(summary.categories[0].title, 'Местоимение');
  assert.equal(summarizeSentenceAnalyses([first, repeat, italian], 'Italiano', now).total, 1);
});

it('merges equivalent labels without counting an analysis twice and preserves unknown annotations', () => {
  const snapshot = snapshotSentenceAnalysis({ ...sentence, words: [
    token('one', 'Verb (Neg)'), token('two', ' verb (Negative) '), token('three', 'Verb (Passato prossimo)'), token('four', 'Verb'),
  ] }, 'one', now);
  const summary = summarizeSentenceAnalyses([snapshot], undefined, now);
  assert.deepEqual(summary.forms[0], { title: 'Отрицательная форма', form: true, count: 2, sentences: 1, examples: ['one', 'two'] });
  assert.equal(summary.forms[1].title, 'Passato prossimo');
  assert.equal(summary.categories[0].title, 'Глагол');

  const kazakhCase = snapshotSentenceAnalysis({ ...sentence, words: [token('Қонақ', 'Noun (Nominative)')] }, 'kz', now);
  assert.equal(summarizeSentenceAnalyses([kazakhCase]).forms[0].title, 'Именительный падеж');
  assert.equal(formatTimes(1), '1 раз');
  assert.equal(formatTimes(2), '2 раза');
  assert.equal(formatTimes(4), '4 раза');
  assert.equal(formatTimes(5), '5 раз');
  assert.equal(formatTimes(12), '12 раз');
  assert.equal(formatTimes(22), '22 раза');
});

it('records once per presentation, allows a repeated analysis, and keeps snapshots after card changes or cache clearing', () => {
  const card = structuredClone(sentence);
  const store = useStore.getState();
  store.recordSentenceAnalysis(card, 'one');
  store.recordSentenceAnalysis(card, 'one');
  store.recordSentenceAnalysis(card, 'two');
  card.words[1].text = 'changed';
  card.words[1].label = 'Verb';
  store.clearGeneratedSentences();
  const analyses = useStore.getState().sentenceAnalyses;
  assert.equal(analyses.length, 2);
  assert.equal(analyses[0].labels[1].label, 'Verb (Past)');
  assert.deepEqual(analyses[0].labels[1].examples, ['read', 'wrote']);
});

it('round-trips history in backups and persisted fields and defaults legacy profiles to empty history', () => {
  useStore.getState().recordSentenceAnalysis(sentence, 'one');
  const exported = useStore.getState().exportProgress();
  const preview = previewBackup(JSON.stringify({ app: 'papanda', version: 1, data: exported }));
  assert.deepEqual(preview.data.sentenceAnalyses, exported.sentenceAnalyses);
  assert.deepEqual(useStore.persist.getOptions().partialize!(useStore.getState()).sentenceAnalyses, exported.sentenceAnalyses);
  assert.deepEqual(preview.data.studiedSentences, { 'english:she read and wrote': true });
  assert.deepEqual(useStore.persist.getOptions().partialize!(useStore.getState()).studiedSentences, preview.data.studiedSentences);
  const legacy = parseProgress({ userWordProgress: {} });
  assert.deepEqual(legacy.sentenceAnalyses, []);
  assert.deepEqual(legacy.studiedSentences, {});
  useStore.getState().resetStatistics();
  assert.deepEqual(useStore.getState().sentenceAnalyses, []);
  assert.deepEqual(useStore.getState().studiedSentences, {});
  assert.equal(useStore.getState().importProgress(preview.data).ok, true);
  assert.deepEqual(useStore.getState().sentenceAnalyses, exported.sentenceAnalyses);
});

it('rejects malformed and duplicate history entries before changing user data', () => {
  const entry = snapshotSentenceAnalysis(sentence, 'one', now);
  for (const sentenceAnalyses of [[{ ...entry, createdAt: 'bad' }], [entry, entry],
    [{ ...entry, labels: [{ label: 'Verb', count: -1, examples: [] }] }]]) {
    const previous = useStore.getState();
    assert.equal(previous.importProgress({ userWordProgress: {}, sentenceAnalyses }).ok, false);
    assert.equal(useStore.getState(), previous);
  }
});

it('keeps studied status after an older saved analysis leaves the history', () => {
  const sentenceAnalyses = Array.from({ length: 500 }, (_, index) => snapshotSentenceAnalysis(sentence, `${index}`, now));
  sentenceAnalyses[0].sentence = 'They read and wrote.';
  assert.equal(useStore.getState().importProgress({ userWordProgress: {}, sentenceAnalyses }).ok, true);
  useStore.getState().recordSentenceAnalysis({ ...sentence, sentence: 'Empty.', words: [] }, 'empty');
  useStore.getState().recordSentenceAnalysis({ ...sentence, sentence: 'We read and wrote.' }, 'new');
  const history = useStore.getState().sentenceAnalyses;
  assert.equal(history.length, 500);
  assert.equal(history[0].id, '1');
  assert.equal(history.at(-1)!.id, 'new');
  assert.deepEqual(useStore.getState().studiedSentences, {
    'english:they read and wrote': true,
    'english:she read and wrote': true,
    'english:we read and wrote': true,
  });
});

it('filters analyses by activeLanguages using either language codes or display labels', () => {
  const activeLanguages = ['kz', 'en'];
  assert.equal(isLanguageActive('kz', activeLanguages), true);
  assert.equal(isLanguageActive('Қазақша', activeLanguages), true);
  assert.equal(isLanguageActive('English', activeLanguages), true);
  assert.equal(isLanguageActive('it', activeLanguages), false);
  assert.equal(isLanguageActive('Italiano', activeLanguages), false);

  const kz = snapshotSentenceAnalysis({ ...sentence, language: 'Қазақша', words: [token('Қонақ', 'Noun (Nominative)')] }, 'kz-1', now);
  const it = snapshotSentenceAnalysis({ ...sentence, language: 'Italiano', words: [token('ragazzo', 'Noun (Masculine Singular)')] }, 'it-1', now);
  const filtered = [kz, it].filter(item => isLanguageActive(item.language, activeLanguages));
  const summary = summarizeSentenceAnalyses(filtered, undefined, now);
  assert.equal(summary.total, 1);
  assert.deepEqual(summary.forms.map(row => row.title), ['Именительный падеж']);
});

it('translates compound, possessive, negation, and affix grammar labels into Russian', () => {
  const snapshot = snapshotSentenceAnalysis({
    ...sentence,
    language: 'Қазақша',
    words: [
      token('басында', 'Noun (Locative + Possessive)'),
      token('жанында', 'Noun (Locative, Possessive)'),
      token('жоқ', 'Particle (Negation)'),
      token('Досым', 'Noun (Nominative, 1st Person Possessive)'),
      token('Қонақтар', 'Noun (Nominative, Plural)'),
      token('барған жоқ', 'Verb (Past Simple, Negative)'),
      token('оқып', 'Gerund (-p)'),
    ],
  }, 'kz-forms', now);
  const summary = summarizeSentenceAnalyses([snapshot], undefined, now);
  assert.deepEqual(
    summary.forms.map(row => [row.title, row.count]),
    [
      ['Местный падеж, притяжательная форма', 2],
      ['Герундий / деепричастие (-p)', 1],
      ['Именительный падеж, множественное число', 1],
      ['Именительный падеж, притяжательная форма (1-е лицо)', 1],
      ['Отрицательная форма', 1],
      ['Past Simple, отрицательная форма', 1],
    ]
  );
});
