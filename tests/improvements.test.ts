import './setup';
import { beforeEach, it } from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useStore } from '../src/store/useStore';
import { createDefaultProgress } from '../src/store/progressTypes';
import { parseProgress } from '../src/store/progressValidation';
import { previewBackup, MAX_BACKUP_BYTES } from '../src/services/backupFormat';
import { importWithRestorePoint, restoreBeforeImport } from '../src/services/progressRestore';
import { progressStorage } from '../src/services/progressStorage';
import { baseStaticWords, baseStaticSentences } from '../src/store/catalog';
import { sentenceFingerprint, tokensMatchSentence } from '../src/utils/sentenceValidation';

beforeEach(() => { useStore.getState().importProgress(createDefaultProgress()); });

it('migrates the empty legacy key without losing newer counters, edits or timestamps', () => {
  const data = createDefaultProgress();
  data.userWordProgress = {
    '': { count: 8, show_stats: { it: 8 }, last_shown: '2026-09-01', last_shown_by_lang: { it: '2026-09-01' }, custom_ru: 'мой перевод', is_favorite: true },
    blind: { count: 2, show_stats: { it: 2, en: 3 }, last_shown: '2026-10-01', last_shown_by_lang: { it: '2026-10-01' }, knowledge_stats: { en: true } },
  };
  const migrated = parseProgress(data).userWordProgress;
  assert.equal(migrated[''], undefined);
  assert.equal(migrated.blind.count, 8);
  assert.deepEqual(migrated.blind.show_stats, { it: 8, en: 3 });
  assert.equal(migrated.blind.last_shown_by_lang?.it, '2026-10-01');
  assert.equal(migrated.blind.custom_ru, 'мой перевод');
  assert.equal(migrated.blind.is_favorite, true);
  assert.ok(data.userWordProgress[''], 'caller data must remain detached');
});

it('previews collisions without writes and applies the last custom definition only once', () => {
  const data = createDefaultProgress();
  const word = baseStaticWords[0];
  data.customWords = [{ ...word, ru: 'первый' }, { ...word, ru: 'последний' }];
  const before = useStore.getState();
  const preview = previewBackup(JSON.stringify({ app: 'papanda', version: 1, data }));
  assert.equal(preview.conflicts, 2);
  assert.equal(preview.customWords, 1);
  assert.equal(useStore.getState(), before);
  useStore.getState().importProgress(preview.data);
  const matches = useStore.getState().words.filter(item => item.eng === word.eng);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].ru, 'последний');
});

it('rejects incompatible, oversized and malformed backup payloads before writes', () => {
  const before = useStore.getState();
  for (const raw of ['null', '{', '{"app":"other","version":1}', '{"app":"papanda","version":2}', '{"app":"papanda","version":1,"data":{}}']) assert.throws(() => previewBackup(raw));
  assert.throws(() => previewBackup('я'.repeat(MAX_BACKUP_BYTES / 2 + 1)), /10 МБ/);
  assert.equal(useStore.getState(), before);
});

it('keeps the current progress if the recovery snapshot cannot be saved', async () => {
  const original = AsyncStorage.setItem;
  const before = useStore.getState();
  AsyncStorage.setItem = async () => { throw new Error('Disk full'); };
  try { await assert.rejects(importWithRestorePoint(createDefaultProgress()), /Disk full/); }
  finally { AsyncStorage.setItem = original; }
  assert.equal(useStore.getState(), before);
});

it('saves old progress before import and restores it repeatedly across hydration', async () => {
  const originalGet = AsyncStorage.getItem, originalSet = AsyncStorage.setItem;
  const storage = new Map<string, string>();
  AsyncStorage.setItem = async (key, value) => { storage.set(key, value); };
  AsyncStorage.getItem = async key => storage.get(key) ?? null;
  try {
    useStore.getState().setWorkoutWordCount(7);
    const next = createDefaultProgress(); next.workoutWordCount = 20;
    await importWithRestorePoint(next);
    assert.equal(useStore.getState().workoutWordCount, 20);
    useStore.getState().initializeStore();
    await restoreBeforeImport();
    assert.equal(useStore.getState().workoutWordCount, 7);
    useStore.getState().setWorkoutWordCount(15);
    await restoreBeforeImport();
    assert.equal(useStore.getState().workoutWordCount, 7);
  } finally { AsyncStorage.getItem = originalGet; AsyncStorage.setItem = originalSet; }
});

it('serializes imports while a recovery write is pending', async () => {
  const original = AsyncStorage.setItem;
  let release!: () => void;
  AsyncStorage.setItem = async key => { if (key === 'papanda-before-import') await new Promise<void>(resolve => { release = resolve; }); };
  try {
    const first = importWithRestorePoint(createDefaultProgress());
    await assert.rejects(importWithRestorePoint(createDefaultProgress()), /Дождитесь/);
    release(); await first;
  } finally { AsyncStorage.setItem = original; }
});

it('restores previously hidden cards from legacy backups without keeping reports', () => {
  const sentence = { ...baseStaticSentences[0], id: 'reported', sentence: 'Unique reported card', source: 'generated' as const };
  const key = sentenceFingerprint(sentence.language, sentence.sentence);
  const legacy = { ...createDefaultProgress(), sentenceReports: {
    [key]: { sentence, reason: 'Проверить перевод', tokenIndex: 0, reportedAt: '2026-10-01' },
  } };
  assert.equal(useStore.getState().importProgress(legacy).ok, true);
  assert.ok(useStore.getState().sentences.some(item => item.id === sentence.id));
  const backup = useStore.getState().exportProgress();
  assert.equal('sentenceReports' in backup, false);
  assert.equal('sentenceReports' in useStore.getState(), false);
  assert.equal(useStore.getState().importProgress(backup).ok, true);
  assert.equal(useStore.getState().sentences.filter(item => item.id === sentence.id).length, 1);
  assert.equal(Object.keys(legacy.sentenceReports).length, 1, 'migration leaves caller data untouched');
});

it('legacy reports preserve current edits and do not duplicate seeds or cached cards', () => {
  const { syntaxLinks: _authoredLinks, ...seed } = baseStaticSentences[0];
  const wordsFor = (text: string) => text.split(' ').map(word => ({ ...seed.words[0], text: word }));
  const cached = { ...seed, id: 'cached-card', sentence: 'Unique cached card', words: wordsFor('Unique cached card') };
  const edited = { ...seed, sentence: 'My updated card', words: wordsFor('My updated card') };
  const progress = parseProgress({ ...createDefaultProgress(), customSentences: [edited], generatedSentences: [cached],
    sentenceReports: Object.fromEntries([seed, cached, { ...cached, id: 'cached-copy' }].map(sentence => [sentence.id,
      { sentence, reason: 'Old report', reportedAt: '2026-10-01' }])) });
  assert.deepEqual(progress.customSentences, [edited]);
  assert.deepEqual(progress.generatedSentences, [cached]);
  assert.equal('sentenceReports' in progress, false);
});

it('rebuilds a cached card whose sentence text contradicts its annotated tokens', () => {
  const seed = baseStaticSentences[0];
  const words = ['Il', 'postino', 'ha', 'abbaiato'].map(text => ({ ...seed.words[0], text }));
  const stale = { ...seed, id: 'contaminated', source: 'generated' as const, sentence: 'postino è arrivato.', words };
  const [card] = parseProgress({ ...createDefaultProgress(), generatedSentences: [stale] }).generatedSentences;
  assert.equal(card.sentence, 'Il postino ha abbaiato.');
  assert.equal(card.syntaxLinks, undefined);
  assert.ok(tokensMatchSentence(card.sentence, card.words));
});

it('migrates hidden cards and study time during storage hydration', async () => {
  await progressStorage.flush();
  const originalGet = AsyncStorage.getItem, originalSet = AsyncStorage.setItem;
  const sentence = { ...baseStaticSentences[0], id: 'hidden-on-device', sentence: 'Previously hidden card' };
  const studyTime = { '2026-11-21T12': { book: 10000 } };
  const legacy = { ...createDefaultProgress(), studyTime, sentenceReports: {
    legacy: { sentence, reason: 'Old report', reportedAt: '2026-10-01' },
  } };
  const disk = new Map([['papanda-storage', JSON.stringify({ state: legacy, version: 0 })]]);
  AsyncStorage.getItem = async key => disk.get(key) ?? null;
  AsyncStorage.setItem = async (key, value) => { disk.set(key, value); };
  try {
    await useStore.persist.rehydrate();
    await progressStorage.flush();
    assert.ok(useStore.getState().sentences.some(card => card.id === sentence.id));
    const progress = JSON.parse(disk.get('papanda-storage')!).state;
    assert.equal('sentenceReports' in progress, false);
    assert.ok(progress.customSentences.some((card: { id: string }) => card.id === sentence.id));
    assert.equal('studyTime' in progress, false);
    assert.deepEqual(JSON.parse(disk.get('papanda-study-time')!), studyTime);
    assert.deepEqual(useStore.getState().exportProgress().studyTime, studyTime);
  } finally { AsyncStorage.getItem = originalGet; AsyncStorage.setItem = originalSet; }
});

it('offline additions cover their complete written text', () => {
  for (const card of baseStaticSentences.filter(card => card.id.startsWith('offline_'))) {
    assert.ok(tokensMatchSentence(card.sentence, card.words), card.id);
    assert.ok(card.words.every(token => token.translation && token.dictionary_form), card.id);
  }
});
