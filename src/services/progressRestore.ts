import AsyncStorage from '@react-native-async-storage/async-storage';
import { useStore } from '../store/useStore';
import { parseProgress } from '../store/progressValidation';
import { useBookStore } from '../store/bookStore';
import { parseBookProgress } from '../store/bookProgress';
import { useReadingStore } from '../store/readingStore';
import { parseReadingProgress, type ReadingProgress } from '../store/readingProgress';
import { progressStorage } from './progressStorage';
import type { PersistedProgress } from '../store/progressTypes';
import type { BookProgress } from '../store/bookProgress';
import { exportStatistics, importStatistics, parseStatisticsBackup, type StatisticsBackup } from '../store/statisticsBackup';

const KEY = 'papanda-before-import';
let busy = false;
const currentSnapshot = () => ({ data: useStore.getState().exportProgress(), book: useBookStore.getState().exportProgress(),
  reading: useReadingStore.getState().exportProgress(), statistics: exportStatistics() });
async function applySnapshot(data: PersistedProgress, book?: BookProgress, reading?: ReadingProgress,
  statistics?: StatisticsBackup): Promise<void> {
  const previous = currentSnapshot();
  try {
    const result = useStore.getState().importProgress(data);
    if (!result.ok) throw new Error(result.error);
    if (book) useBookStore.getState().importProgress(book);
    if (reading) useReadingStore.getState().importProgress(reading);
    if (statistics) await importStatistics(statistics);
    await progressStorage.flush();
  } catch (error) {
    // Restore both the visible state and the pending disk snapshots. A failed
    // import must not leave the learner working with a partially applied backup.
    useStore.getState().importProgress(previous.data);
    useBookStore.getState().importProgress(previous.book);
    useReadingStore.getState().importProgress(previous.reading);
    await importStatistics(previous.statistics).catch(() => {});
    await progressStorage.flush().catch(() => {});
    throw new Error('Восстановление не сохранено; изменения отменены. ' + (error instanceof Error ? error.message : 'Ошибка записи на устройство.'));
  }
}
export async function getRestorePointDate(): Promise<string | null> {
  const raw = await AsyncStorage.getItem(KEY);
  if (!raw) return null;
  const snapshot = JSON.parse(raw);
  parseProgress(snapshot.data);
  if (snapshot.book !== undefined) parseBookProgress(snapshot.book);
  if (snapshot.reading !== undefined) parseReadingProgress(snapshot.reading);
  if (snapshot.statistics !== undefined) parseStatisticsBackup(snapshot.statistics);
  return typeof snapshot.savedAt === 'string' ? snapshot.savedAt : null;
}
export async function importWithRestorePoint(data: unknown, book?: unknown, reading?: unknown, statistics?: unknown): Promise<void> {
  if (busy) throw new Error('Дождитесь завершения текущего восстановления.');
  const validated = parseProgress(data);
  const validatedBook = book === undefined ? undefined : parseBookProgress(book);
  const validatedReading = reading === undefined ? undefined : parseReadingProgress(reading);
  const validatedStatistics = statistics === undefined ? undefined : parseStatisticsBackup(statistics);
  busy = true;
  try {
    // If saving fails, do not replace the user's current progress.
    await AsyncStorage.setItem(KEY, JSON.stringify({ savedAt: new Date().toISOString(), ...currentSnapshot() }));
    await applySnapshot(validated, validatedBook, validatedReading, validatedStatistics);
  } finally { busy = false; }
}
export async function restoreBeforeImport(): Promise<void> {
  if (busy) throw new Error('Дождитесь завершения текущего восстановления.');
  busy = true;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) throw new Error('Нет сохранённого состояния до импорта.');
    const snapshot = JSON.parse(raw);
    const data = parseProgress(snapshot.data);
    const book = snapshot.book === undefined ? undefined : parseBookProgress(snapshot.book);
    // Restore points made before UI-01E1 have no reader place: keep the current one.
    const reading = snapshot.reading === undefined ? undefined : parseReadingProgress(snapshot.reading);
    // Restore points made before UI-01E2 rebuild the history from their own window.
    const statistics = snapshot.statistics === undefined ? undefined : parseStatisticsBackup(snapshot.statistics);
    await applySnapshot(data, book, reading, statistics);
    // Keep the point available after a crash/restart and for repeated recovery.
  } finally { busy = false; }
}
