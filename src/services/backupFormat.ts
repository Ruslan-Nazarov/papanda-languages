import { parseProgress } from '../store/progressValidation';
import { baseStaticWords } from '../store/catalog';
import { getWordKey } from '../utils/words';
import type { PersistedProgress } from '../store/progressTypes';
import { parseBookProgress, type BookProgress } from '../store/bookProgress';
import { parseReadingProgress, type ReadingProgress } from '../store/readingProgress';
import { parseStatisticsBackup, type StatisticsBackup } from '../store/statisticsBackup';

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
export interface BackupPreview { data: PersistedProgress; book?: BookProgress; reading?: ReadingProgress; statistics?: StatisticsBackup; exportedAt?: string; customWords: number; sentences: number; progressWords: number; conflicts: number; structureAttempts: number }
export function previewBackup(raw: string): BackupPreview {
  let bytes = 0;
  for (const char of raw) {
    const code = char.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes > MAX_BACKUP_BYTES) throw new Error('Файл больше 10 МБ.');
  }
  let file: { app?: unknown; version?: unknown; data?: unknown; book?: unknown; reading?: unknown; statistics?: unknown; exportedAt?: unknown };
  try { file = JSON.parse(raw); } catch { throw new Error('Файл не является корректным JSON.'); }
  if (!file || file.app !== 'papanda') throw new Error('Это не резервная копия Papanda.');
  if (file.version !== 1) throw new Error('Эта версия резервной копии не поддерживается.');
  const data = parseProgress(file.data);
  // Version 1 backups made before reader backup support keep the current book state.
  const book = file.book === undefined ? undefined : parseBookProgress(file.book);
  // UI-01E1: the same rule for the reader's place and bookmarks.
  const reading = file.reading === undefined ? undefined : parseReadingProgress(file.reading);
  // UI-01E2: without the long-term statistics the history is rebuilt from the backup's own window.
  const statistics = file.statistics === undefined ? undefined : parseStatisticsBackup(file.statistics);
  const seen = new Set(baseStaticWords.map(getWordKey));
  let conflicts = 0;
  const original = file.data as PersistedProgress;
  for (const word of original.customWords ?? []) { const key = getWordKey(word); if (seen.has(key)) conflicts++; seen.add(key); }
  return { data, book, reading, statistics, exportedAt: typeof file.exportedAt === 'string' ? file.exportedAt : undefined,
    customWords: data.customWords.length, sentences: data.customSentences.length + data.generatedSentences.length,
    progressWords: Object.keys(data.userWordProgress).length, conflicts, structureAttempts: data.structureAttempts.length };
}
