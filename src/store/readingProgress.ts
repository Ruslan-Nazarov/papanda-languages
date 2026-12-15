import type { CorpusLine, CorpusPassage } from '../services/kazakhCorpusService';

/**
 * UI-01E1: the reader's own place and bookmarks. A passage is kept as the small fragment the
 * learner actually read (at most MAX_PASSAGE_LINES lines), never the external corpus. Bookmarks
 * hold no study progress: they do not count as reading, analysis or word exposure.
 */
export interface ReadingPlace {
  passage: CorpusPassage;
  rowIndex: number;
  showTranslation: boolean;
  scrollY: number;
  savedAt: string;
}
export interface ReadingBookmark {
  id: string;
  passage: CorpusPassage;
  rowIndex: number;
  createdAt: string;
}
export interface ReadingProgress { lastPlace?: ReadingPlace; bookmarks: ReadingBookmark[] }

export const MAX_READING_BOOKMARKS = 100;
export const MAX_PASSAGE_LINES = 25;
export const defaultReadingProgress = (): ReadingProgress => ({ bookmarks: [] });

const ORIGINS = new Set(['dataset', 'adapted', 'local']);
const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max;
const index = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const isDate = (value: unknown) => typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));

function isCorpusLine(value: unknown): value is CorpusLine {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const line = value as CorpusLine;
  return index(line.rowIndex) && text(line.kazakh, 2000) && text(line.russian, 4000) &&
    (line.similarity === undefined || (typeof line.similarity === 'number' && Number.isFinite(line.similarity)));
}

export function isCorpusPassage(value: unknown): value is CorpusPassage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const passage = value as CorpusPassage;
  return text(passage.id, 200) && text(passage.sourceLabel, 300) && index(passage.offset) &&
    (passage.sourceUrl === undefined || text(passage.sourceUrl, 500)) &&
    (passage.isOfflineFallback === undefined || typeof passage.isOfflineFallback === 'boolean') &&
    (passage.origin === undefined || ORIGINS.has(passage.origin)) &&
    Array.isArray(passage.lines) && passage.lines.length > 0 && passage.lines.length <= MAX_PASSAGE_LINES &&
    passage.lines.every(isCorpusLine);
}

/** Only the known fields: a passage object may carry runtime extras. */
export function snapshotPassage(passage: CorpusPassage): CorpusPassage {
  return {
    id: passage.id, sourceLabel: passage.sourceLabel, offset: passage.offset,
    ...(passage.sourceUrl !== undefined && { sourceUrl: passage.sourceUrl }),
    ...(passage.isOfflineFallback !== undefined && { isOfflineFallback: passage.isOfflineFallback }),
    ...(passage.origin !== undefined && { origin: passage.origin }),
    lines: passage.lines.slice(0, MAX_PASSAGE_LINES).map(line => ({
      rowIndex: line.rowIndex, kazakh: line.kazakh, russian: line.russian,
      ...(line.similarity !== undefined && { similarity: line.similarity }),
    })),
  };
}

/** Stable identity: the source, the passage within it and the row, never a list position. */
export function readingBookmarkId(passage: CorpusPassage, rowIndex: number) {
  const source = passage.origin ?? (passage.isOfflineFallback ? 'local' : 'dataset');
  return `${source}:${passage.id}:${rowIndex}`;
}

const hasRow = (passage: CorpusPassage, rowIndex: number) => passage.lines.some(line => line.rowIndex === rowIndex);

export function isReadingPlace(value: unknown): value is ReadingPlace {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const place = value as ReadingPlace;
  return isCorpusPassage(place.passage) && index(place.rowIndex) && hasRow(place.passage, place.rowIndex) &&
    typeof place.showTranslation === 'boolean' && typeof place.scrollY === 'number' &&
    Number.isFinite(place.scrollY) && place.scrollY >= 0 && isDate(place.savedAt);
}

export function isReadingBookmark(value: unknown): value is ReadingBookmark {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const bookmark = value as ReadingBookmark;
  return isCorpusPassage(bookmark.passage) && index(bookmark.rowIndex) && hasRow(bookmark.passage, bookmark.rowIndex) &&
    bookmark.id === readingBookmarkId(bookmark.passage, bookmark.rowIndex) && isDate(bookmark.createdAt);
}

const clean = (progress: ReadingProgress): ReadingProgress => JSON.parse(JSON.stringify({
  lastPlace: progress.lastPlace && { ...progress.lastPlace, passage: snapshotPassage(progress.lastPlace.passage) },
  bookmarks: progress.bookmarks.map(bookmark => ({ ...bookmark, passage: snapshotPassage(bookmark.passage) })),
})) as ReadingProgress;

/** Strict: a backup with damaged reading data is refused, not partly applied. */
export function parseReadingProgress(input: unknown): ReadingProgress {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Некорректные данные чтения.');
  const value = input as Partial<ReadingProgress>;
  if ((value.lastPlace !== undefined && !isReadingPlace(value.lastPlace)) ||
      !Array.isArray(value.bookmarks) || value.bookmarks.length > MAX_READING_BOOKMARKS ||
      !value.bookmarks.every(isReadingBookmark) ||
      new Set(value.bookmarks.map(bookmark => bookmark.id)).size !== value.bookmarks.length) {
    throw new Error('Некорректная позиция чтения или закладки.');
  }
  return clean({ lastPlace: value.lastPlace, bookmarks: value.bookmarks });
}

/** Lenient: what was stored on this device keeps every valid entry. */
export function salvageReadingProgress(input: unknown): ReadingProgress {
  const value = (input && typeof input === 'object' ? input : {}) as Partial<ReadingProgress>;
  const seen = new Set<string>();
  const bookmarks = (Array.isArray(value.bookmarks) ? value.bookmarks : []).filter(isReadingBookmark)
    .filter(bookmark => !seen.has(bookmark.id) && !!seen.add(bookmark.id)).slice(-MAX_READING_BOOKMARKS);
  return clean({ lastPlace: isReadingPlace(value.lastPlace) ? value.lastPlace : undefined, bookmarks });
}
