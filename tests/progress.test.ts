import './setup';
import { beforeEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { useStore } from '../src/store/useStore';
import { createDefaultProgress } from '../src/store/progressTypes';
import { getWordKey, getWordTranslation } from '../src/utils/words';
import { MAIN_PROGRESS_KEY, progressStorage } from '../src/services/progressStorage';

beforeEach(() => { assert.equal(useStore.getState().importProgress(createDefaultProgress()).ok, true); });

it('keeps legacy notes and drafts on reload and in exported backups', async () => {
  const languageNotes = [{ id: 'note', title: 'Падежи', body: 'Моя заметка' }];
  const noteDrafts = [{ id: 'draft', body: 'Черновик' }];
  try {
    assert.equal(useStore.getState().importProgress({ userWordProgress: {}, languageNotes, noteDrafts }).ok, true);
    await progressStorage.flush(MAIN_PROGRESS_KEY);
    await useStore.persist.rehydrate();
    assert.deepEqual(useStore.getState().exportProgress().languageNotes, languageNotes);
    assert.deepEqual(useStore.getState().exportProgress().noteDrafts, noteDrafts);
    assert.equal(useStore.getState().importProgress({ userWordProgress: {} }).ok, true);
    assert.deepEqual(useStore.getState().exportProgress().languageNotes, languageNotes);
    assert.deepEqual(useStore.getState().exportProgress().noteDrafts, noteDrafts);
  } finally {
    useStore.getState().importProgress({ userWordProgress: {}, languageNotes: [], noteDrafts: [] });
    await progressStorage.flush(MAIN_PROGRESS_KEY);
  }
});

it('rejects malformed imports atomically, including nested values', () => {
  const initial = useStore.getState();
  for (const value of [null, {}, [], { userWordProgress: [] }, { userWordProgress: { towel: { count: -1 } } },
    { userWordProgress: {}, customWords: [null] }, { userWordProgress: {}, customSentences: [{ words: [] }] },
    { userWordProgress: {}, activeLanguages: [5] }, { userWordProgress: {}, workoutWordCount: NaN },
    ...[0, -1, 101, 2.5, NaN, '10'].map(wordTourSize => ({ userWordProgress: {}, wordTourSize }))]) {
    assert.equal(useStore.getState().importProgress(value).ok, false);
    assert.equal(useStore.getState(), initial);
  }
});

it('keeps the progress key stable across rename, new progress and reload', () => {
  const word = useStore.getState().words[0];
  const key = getWordKey(word);
  useStore.getState().updateWordDetails(key, { word: 'renamed-word' });
  useStore.getState().incrementShowCount(key, 'en');
  useStore.getState().markWordKnown(key, 'en', true);
  const backup = useStore.getState().exportProgress();
  assert.equal(useStore.getState().importProgress(backup).ok, true);
  const restored = useStore.getState().words.find(item => getWordKey(item) === key)!;
  assert.equal(getWordTranslation(restored, 'en'), 'renamed-word');
  assert.equal(restored.count, 1);
  assert.deepEqual(restored.knowledge_stats, { en: true });
});

it('reset clears counters while preserving edits, favorites and associations', () => {
  const key = getWordKey(useStore.getState().words[0]);
  useStore.getState().updateWordDetails(key, { ru: 'перевод', personal_association: 'ассоциация' });
  useStore.getState().toggleWordFavorite(key);
  useStore.getState().incrementShowCount(key, 'en');
  useStore.getState().resetStatistics();
  const word = useStore.getState().words.find(item => getWordKey(item) === key)!;
  assert.equal(word.ru, 'перевод');
  assert.equal(word.personal_association, 'ассоциация');
  assert.equal(word.is_favorite, true);
  assert.equal(word.count, 0);
});

it('undo restores custom word translations and removes a newly added snooze', () => {
  const key = 'user:it:proprio-test';
  useStore.getState().addCustomWord({ eng: key, word: 'proprio', ru: 'свой', translations: { it: 'proprio' }, count: 0, is_learned: 0 });
  useStore.getState().snoozeWord(key, 'it', 7);
  useStore.getState().restoreWordProgress(key, null);
  const word = useStore.getState().words.find(item => item.eng === key)!;
  assert.equal(word.snoozed_until_by_lang, undefined);
  assert.equal(getWordTranslation(word, 'it'), 'proprio');
  useStore.getState().initializeStore();
  assert.deepEqual(useStore.getState().words.find(item => item.eng === key), word);
});

it('edited seed survives reload without duplicating its id', () => {
  const sentence = useStore.getState().sentences[0];
  useStore.getState().updateSentence(sentence.id, { ...sentence, sentence: 'Changed sentence.' });
  useStore.getState().initializeStore();
  const matches = useStore.getState().sentences.filter(item => item.id === sentence.id);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].sentence, 'Changed sentence.');
});

it('caps a single oversized batch in both persisted and displayed collections', () => {
  useStore.getState().addGeneratedSentences(Array.from({ length: 100 }, (_, index) => ({
    id: `batch-${index}`, language: 'English', sentence: `Unique sentence number ${index}`, words: [],
  })));
  assert.equal(useStore.getState().generatedSentences.length, 80);
  assert.equal(useStore.getState().sentences.filter(item => item.id.startsWith('batch-')).length, 80);
});

it('corrects the known Italian departure translation when loading a generated card', () => {
  const card = {
    id: 'generated-it-train', language: 'Italiano', source: 'generated' as const,
    sentence: 'Il treno non parte.', literalTranslation: 'Поезд не отправляется.',
    words: [{ text: 'parte', role: 'Predicate' as const, label: 'Verb', dictionary_form: 'partire',
      translation: 'отправляется', is_in_my_dict: false }],
  };
  const progress = createDefaultProgress();
  const question = { ...card, id: 'generated-it-question', sentence: 'Il treno non parte?',
    literalTranslation: 'Поезд не отправляется?' };
  progress.generatedSentences.push(card, question);
  assert.equal(useStore.getState().importProgress(progress).ok, true);
  const restored = useStore.getState().sentences.find(sentence => sentence.id === card.id);
  assert.deepEqual(restored, {
    ...card, literalTranslation: 'Поезд не отходит.',
    words: [{ ...card.words[0], translation: 'отходит' }],
  });
  assert.deepEqual(useStore.getState().sentences.find(sentence => sentence.id === question.id), question);
});

it('repairs the known Italian compound-predicate glosses when loading a generated card', () => {
  const card = {
    id: 'generated-it-phone', language: 'Italiano', source: 'generated' as const,
    sentence: 'L’amico non ha telefonato ieri.', literalTranslation: 'Друг не позвонил вчера.',
    words: [
      { text: 'ha', role: 'Predicate' as const, label: 'Verb', translation: 'имеет', is_in_my_dict: false },
      { text: 'telefonato', role: 'Predicate' as const, label: 'Participle', translation: 'позвонивший', is_in_my_dict: false },
    ],
  };
  const progress = createDefaultProgress();
  progress.generatedSentences.push(card);
  assert.equal(useStore.getState().importProgress(progress).ok, true);
  const restored = useStore.getState().sentences.find(sentence => sentence.id === card.id);
  assert.deepEqual(restored, { ...card, words: [
    { ...card.words[0], translation: 'вспом. гл.' },
    { ...card.words[1], translation: 'позвонил' },
  ] });
});

it('does not expose a foreign word persistence key as its English translation', () => {
  assert.equal(getWordTranslation({ eng: 'user:kz:сөз', word: 'сөз', source_language: 'kz', count: 0, is_learned: 0 }, 'en'), '');
});

it('persists a validated series prefix with model provenance and drops duplicate or orphaned cards', async () => {
  const card = {
    id: 'test-prefix-1', language: 'English', source: 'generated' as const,
    sentence: 'Robin repairs clocks.', generationBatchId: 'test-prefix', chainStep: 0,
    generationSource: 'OpenAI · test-model',
    words: [{ text: 'Robin', role: 'Subject' as const, label: 'Noun', translation: 'Робин', is_in_my_dict: false }],
  };
  const duplicate = { ...card, id: 'test-prefix-2', chainStep: 1 };
  const orphan = { ...card, id: 'test-prefix-3', sentence: 'Robin repairs clocks upstairs.', chainStep: 2 };
  const before = useStore.getState().exportProgress();
  useStore.getState().addGeneratedSentences([card, duplicate, orphan]);
  useStore.getState().addGeneratedSentences([card]);
  await progressStorage.flush(MAIN_PROGRESS_KEY);
  await useStore.persist.rehydrate();
  const after = useStore.getState().exportProgress();
  assert.deepEqual(after, { ...before, generatedSentences: [card] });
});

it('clamps learned slots when total workout size decreases', () => {
  useStore.getState().setWorkoutLearnedWordCount(10);
  useStore.getState().setWorkoutWordCount(5);
  assert.equal(useStore.getState().workoutLearnedWordCount, 5);
});

it('defaults old profiles to ten word cards and preserves a chosen tour size in backups', () => {
  const store = useStore.getState();
  assert.equal(store.importProgress({ userWordProgress: {} }).ok, true);
  assert.equal(useStore.getState().wordTourSize, 10);
  store.setWordTourSize(20);
  const backup = store.exportProgress();
  assert.equal(backup.wordTourSize, 20);
  store.setWordTourSize(5);
  assert.equal(store.importProgress(backup).ok, true);
  assert.equal(useStore.getState().wordTourSize, 20);
  assert.equal(useStore.getState().workoutWordCount, 10);
  store.resetStatistics();
  assert.equal(useStore.getState().wordTourSize, 20);
});

it('rejects invalid tour sizes without changing the stored preference', () => {
  const store = useStore.getState();
  store.setWordTourSize(15);
  for (const value of [0, -1, 101, 1.5, NaN, Infinity]) {
    store.setWordTourSize(value);
    assert.equal(useStore.getState().wordTourSize, 15);
  }
});

it('export and import do not retain caller-owned references', () => {
  const data = useStore.getState().exportProgress();
  data.activeLanguages.push('invalid');
  assert.equal(useStore.getState().activeLanguages.includes('invalid'), false);
  const valid = createDefaultProgress();
  useStore.getState().importProgress(valid);
  valid.activeLanguages.push('invalid');
  assert.equal(useStore.getState().activeLanguages.includes('invalid'), false);
});

it('defaults sentenceWorkoutCount to 5 and preserves user configuration in export/import', () => {
  const store = useStore.getState();
  assert.equal(store.sentenceWorkoutCount, 5);
  store.setSentenceWorkoutCount(7);
  assert.equal(useStore.getState().sentenceWorkoutCount, 7);
  const backup = store.exportProgress();
  assert.equal(backup.sentenceWorkoutCount, 7);

  store.setSentenceWorkoutCount(10);
  assert.equal(useStore.getState().sentenceWorkoutCount, 10);
  assert.equal(store.importProgress(backup).ok, true);
  assert.equal(useStore.getState().sentenceWorkoutCount, 7);

  // Rejects invalid values
  store.setSentenceWorkoutCount(-1);
  assert.equal(useStore.getState().sentenceWorkoutCount, 7);
  store.setSentenceWorkoutCount(101);
  assert.equal(useStore.getState().sentenceWorkoutCount, 7);
  store.setSentenceWorkoutCount(5);
  assert.equal(useStore.getState().sentenceWorkoutCount, 5);
});
