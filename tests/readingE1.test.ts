import './setup';
import { beforeEach, it } from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useStore } from '../src/store/useStore';
import { createDefaultProgress } from '../src/store/progressTypes';
import { useReadingStore, READING_STORAGE_KEY } from '../src/store/readingStore';
import {
  MAX_READING_BOOKMARKS, parseReadingProgress, readingBookmarkId, salvageReadingProgress, type ReadingProgress,
} from '../src/store/readingProgress';
import { previewBackup } from '../src/services/backupFormat';
import { importWithRestorePoint, restoreBeforeImport } from '../src/services/progressRestore';
import { progressStorage } from '../src/services/progressStorage';
import { getOfflineCorpusPassage, verifyCorpusPassage, type CorpusPassage } from '../src/services/kazakhCorpusService';

const dataset = (first: number, suffix = ''): CorpusPassage => ({
  id: `kazlit-${first}`, sourceLabel: `SagiAbd / KazLit-Parallel (CC BY 4.0) · строки ${first + 1}–${first + 4}`,
  sourceUrl: 'https://huggingface.co/datasets/SagiAbd/KazLit-Parallel', origin: 'dataset', offset: first,
  lines: [0, 1, 2, 3].map(i => ({
    rowIndex: first + i,
    kazakh: `Бұл ${first + i}-жолдағы ұзын қазақша сөйлем, оны оқу керек.${suffix}`,
    russian: `Это длинное русское предложение в строке ${first + i}.`,
  })),
});
const empty = (): ReadingProgress => ({ bookmarks: [] });

beforeEach(() => {
  useReadingStore.getState().importProgress(empty());
  useStore.getState().importProgress(createDefaultProgress());
});

it('E104: a bookmark has a stable source identity and toggles off without touching study progress', () => {
  const passage = dataset(40);
  const before = useStore.getState().exportProgress();
  useReadingStore.getState().toggleBookmark(passage, 42);
  const [bookmark] = useReadingStore.getState().bookmarks;
  assert.equal(bookmark.id, 'dataset:kazlit-40:42');
  assert.equal(readingBookmarkId({ ...passage, lines: [...passage.lines].reverse() }, 42), bookmark.id);
  assert.equal(readingBookmarkId(getOfflineCorpusPassage(1), 101), 'local:offline-abay-1:101');
  // A row outside the passage is not bookmarked.
  useReadingStore.getState().toggleBookmark(passage, 99);
  assert.equal(useReadingStore.getState().bookmarks.length, 1);
  useReadingStore.getState().toggleBookmark(passage, 42);
  assert.deepEqual(useReadingStore.getState().bookmarks, []);
  assert.deepEqual(useStore.getState().exportProgress(), before, 'bookmarks never count as reading or analysis');
});

it('E104: bookmarks keep only the read fragment, are capped and measured', () => {
  for (let i = 0; i < MAX_READING_BOOKMARKS + 5; i++) useReadingStore.getState().toggleBookmark(dataset(i * 10), i * 10 + 1);
  const { bookmarks } = useReadingStore.getState();
  assert.equal(bookmarks.length, MAX_READING_BOOKMARKS);
  assert.equal(bookmarks[0].rowIndex, 51, 'the oldest go first');
  const bytes = Buffer.byteLength(JSON.stringify(useReadingStore.getState().exportProgress()));
  console.log(`E1 measured size: ${MAX_READING_BOOKMARKS} bookmarks with 4-line fragments = ${bytes} bytes`);
  assert.ok(bytes < 150_000, `${bytes} bytes`);
  // Runtime extras on a passage are never stored.
  useReadingStore.getState().toggleBookmark({ ...dataset(5000), extra: 'x' } as CorpusPassage, 5000);
  assert.equal('extra' in useReadingStore.getState().bookmarks.at(-1)!.passage, false);
});

it('E103: the exact place (passage, line, translation, scroll) is kept and unchanged places are not rewritten', () => {
  const passage = dataset(7);
  const store = useReadingStore.getState();
  store.rememberPlace({ passage, rowIndex: 9, showTranslation: true, scrollY: 312.6 });
  const place = useReadingStore.getState().lastPlace!;
  assert.deepEqual([place.passage, place.rowIndex, place.showTranslation, place.scrollY], [passage, 9, true, 313]);
  store.rememberPlace({ passage, rowIndex: 9, showTranslation: true, scrollY: 313 });
  assert.equal(useReadingStore.getState().lastPlace, place);
  store.rememberPlace({ passage, rowIndex: 70, showTranslation: false, scrollY: 0 });
  assert.equal(useReadingStore.getState().lastPlace, place, 'a row outside the passage is ignored');
  // A revised source text is a different place: it replaces the saved fragment.
  store.rememberPlace({ passage: dataset(7, ' Новая.'), rowIndex: 9, showTranslation: true, scrollY: 313 });
  assert.notEqual(useReadingStore.getState().lastPlace, place);
});

it('E104/T25: the place and bookmarks survive a restart; damaged entries are dropped, not repaired', async () => {
  const originalGet = AsyncStorage.getItem, originalSet = AsyncStorage.setItem;
  const storage = new Map<string, string>();
  AsyncStorage.setItem = async (key, value) => { storage.set(key, value); };
  AsyncStorage.getItem = async key => storage.get(key) ?? null;
  try {
  const passage = dataset(3);
  useReadingStore.getState().rememberPlace({ passage, rowIndex: 4, showTranslation: false, scrollY: 120 });
  useReadingStore.getState().toggleBookmark(passage, 5);
  await progressStorage.flush(READING_STORAGE_KEY);
  const raw = JSON.parse((await AsyncStorage.getItem(READING_STORAGE_KEY))!);
  raw.state.lastPlace.scrollY = 140; // written by the previous run of the app
  raw.state.bookmarks.push({ id: 'dataset:kazlit-3:99', passage, rowIndex: 99, createdAt: new Date().toISOString() });
  await AsyncStorage.setItem(READING_STORAGE_KEY, JSON.stringify(raw));
  await useReadingStore.persist.rehydrate();
  const state = useReadingStore.getState();
  assert.equal(state.lastPlace?.rowIndex, 4);
  assert.equal(state.lastPlace?.scrollY, 140);
  assert.deepEqual(state.bookmarks.map(item => item.id), ['dataset:kazlit-3:5']);
  assert.deepEqual(salvageReadingProgress({ bookmarks: 'x', lastPlace: { rowIndex: 1 } }), { bookmarks: [] });
  } finally { AsyncStorage.getItem = originalGet; AsyncStorage.setItem = originalSet; }
});

it('T30: backups carry the reader state; an older backup without it keeps the current one', async () => {
  const originalGet = AsyncStorage.getItem, originalSet = AsyncStorage.setItem;
  const storage = new Map<string, string>();
  AsyncStorage.setItem = async (key, value) => { storage.set(key, value); };
  AsyncStorage.getItem = async key => storage.get(key) ?? null;
  try {
    const current = dataset(100);
    useReadingStore.getState().toggleBookmark(current, 101);
    useReadingStore.getState().rememberPlace({ passage: current, rowIndex: 102, showTranslation: true, scrollY: 50 });
    const reading = useReadingStore.getState().exportProgress();
    const data = createDefaultProgress();

    const old = previewBackup(JSON.stringify({ app: 'papanda', version: 1, data }));
    assert.equal(old.reading, undefined);
    await importWithRestorePoint(old.data, old.book, old.reading);
    assert.deepEqual(useReadingStore.getState().exportProgress(), reading, 'older backup keeps the reader state');

    const other = dataset(200);
    const fresh = previewBackup(JSON.stringify({ app: 'papanda', version: 1, data,
      reading: { bookmarks: [{ id: readingBookmarkId(other, 201), passage: other, rowIndex: 201, createdAt: '2026-12-14T10:00:00.000Z' }] } }));
    await importWithRestorePoint(fresh.data, fresh.book, fresh.reading);
    assert.deepEqual(useReadingStore.getState().bookmarks.map(item => item.id), ['dataset:kazlit-200:201']);
    assert.equal(useReadingStore.getState().lastPlace, undefined);
    // Re-importing the same backup does not duplicate bookmarks.
    await importWithRestorePoint(fresh.data, fresh.book, fresh.reading);
    assert.equal(useReadingStore.getState().bookmarks.length, 1);

    await restoreBeforeImport();
    assert.equal(useReadingStore.getState().bookmarks.length, 1, 'restore point is the state before the last import');

    assert.throws(() => previewBackup(JSON.stringify({ app: 'papanda', version: 1, data,
      reading: { bookmarks: [{ id: 'forged', passage: other, rowIndex: 201, createdAt: '2026-12-14T10:00:00.000Z' }] } })), /закладки/);
    assert.throws(() => parseReadingProgress({ bookmarks: [], lastPlace: { passage: other, rowIndex: 999,
      showTranslation: false, scrollY: 0, savedAt: '2026-12-14T10:00:00.000Z' } }));
  } finally { AsyncStorage.getItem = originalGet; AsyncStorage.setItem = originalSet; }
});

it('T30: a failed write rolls back the reader state together with progress', async () => {
  const original = AsyncStorage.setItem;
  const keep = dataset(300);
  useReadingStore.getState().toggleBookmark(keep, 301);
  const before = useReadingStore.getState().exportProgress();
  const other = dataset(400);
  AsyncStorage.setItem = async key => { if (key === READING_STORAGE_KEY) throw new Error('Disk full'); };
  try {
    await assert.rejects(importWithRestorePoint(createDefaultProgress(), undefined,
      { bookmarks: [{ id: readingBookmarkId(other, 401), passage: other, rowIndex: 401, createdAt: '2026-12-14T10:00:00.000Z' }] }));
  } finally { AsyncStorage.setItem = original; }
  assert.deepEqual(useReadingStore.getState().exportProgress(), before);
  await progressStorage.flush().catch(() => {});
});

it('T25: resetting statistics leaves bookmarks and the reading place alone', () => {
  const passage = dataset(500);
  useReadingStore.getState().toggleBookmark(passage, 501);
  useReadingStore.getState().rememberPlace({ passage, rowIndex: 502, showTranslation: false, scrollY: 0 });
  const before = useReadingStore.getState().exportProgress();
  useStore.getState().resetStatistics();
  assert.deepEqual(useReadingStore.getState().exportProgress(), before);
});

it('E103/T25: a vanished or changed source is reported, never substituted', async () => {
  const builtIn = getOfflineCorpusPassage(1);
  assert.equal(await verifyCorpusPassage(builtIn), 'same');
  assert.equal(await verifyCorpusPassage({ ...builtIn, id: 'offline-removed' }), 'missing');
  assert.equal(await verifyCorpusPassage({ ...builtIn, lines: [{ ...builtIn.lines[0], russian: 'Другой перевод.' }] }), 'changed');

  const saved = dataset(10);
  const originalFetch = globalThis.fetch;
  const respond = (rows: { kazakh: string; russian: string; rowIndex: number }[]) => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ num_rows_total: 71096, rows: rows.map(row => ({
      row_idx: row.rowIndex, row: { X: row.kazakh, y: row.russian, X_lang: 'kaz_Cyrl', y_lang: 'rus_Cyrl', Similarity: 0.95 },
    })) }), { status: 200 })) as typeof fetch;
  };
  try {
    respond(saved.lines);
    assert.equal(await verifyCorpusPassage(saved), 'same');
    respond(saved.lines.map(line => ({ ...line, russian: line.russian.replace('.', ' (новая версия).') })));
    assert.equal(await verifyCorpusPassage(saved), 'changed');
    respond(saved.lines.slice(1));
    assert.equal(await verifyCorpusPassage(saved), 'missing');
    globalThis.fetch = (async () => { throw new TypeError('offline'); }) as typeof fetch;
    assert.equal(await verifyCorpusPassage(saved), 'unavailable');
  } finally { globalThis.fetch = originalFetch; }
});
