import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { progressStorage } from '../services/progressStorage';
import type { CorpusPassage } from '../services/kazakhCorpusService';
import {
  defaultReadingProgress, MAX_READING_BOOKMARKS, parseReadingProgress, readingBookmarkId, salvageReadingProgress,
  snapshotPassage, type ReadingPlace, type ReadingProgress,
} from './readingProgress';

export const READING_STORAGE_KEY = 'papanda-corpus-reading';

interface ReadingState extends ReadingProgress {
  /** Free reading only: a passage opened from a word context does not move the reader's place. */
  rememberPlace: (place: Omit<ReadingPlace, 'savedAt'>) => void;
  toggleBookmark: (passage: CorpusPassage, rowIndex: number) => void;
  removeBookmark: (id: string) => void;
  exportProgress: () => ReadingProgress;
  importProgress: (progress: unknown) => void;
}

export const useReadingHydrationState = create<{ ready: boolean; error: string | null }>(() => ({ ready: false, error: null }));

export const useReadingStore = create<ReadingState>()(persist((set, get) => ({
  ...defaultReadingProgress(),
  rememberPlace: place => {
    if (!place.passage.lines.some(line => line.rowIndex === place.rowIndex)) return;
    const scrollY = Math.max(0, Math.round(place.scrollY));
    const previous = get().lastPlace;
    if (previous && previous.passage.id === place.passage.id && previous.rowIndex === place.rowIndex &&
        previous.showTranslation === place.showTranslation && previous.scrollY === scrollY &&
        previous.passage.lines.length === place.passage.lines.length &&
        previous.passage.lines.every((line, i) => line.kazakh === place.passage.lines[i]?.kazakh &&
          line.russian === place.passage.lines[i]?.russian)) return;
    set({ lastPlace: { passage: snapshotPassage(place.passage), rowIndex: place.rowIndex,
      showTranslation: place.showTranslation, scrollY, savedAt: new Date().toISOString() } });
  },
  toggleBookmark: (passage, rowIndex) => {
    if (!passage.lines.some(line => line.rowIndex === rowIndex)) return;
    const id = readingBookmarkId(passage, rowIndex);
    set(state => ({ bookmarks: state.bookmarks.some(bookmark => bookmark.id === id)
      ? state.bookmarks.filter(bookmark => bookmark.id !== id)
      : [...state.bookmarks, { id, passage: snapshotPassage(passage), rowIndex, createdAt: new Date().toISOString() }]
        .slice(-MAX_READING_BOOKMARKS) }));
  },
  removeBookmark: id => set(state => ({ bookmarks: state.bookmarks.filter(bookmark => bookmark.id !== id) })),
  exportProgress: () => parseReadingProgress({ lastPlace: get().lastPlace, bookmarks: get().bookmarks }),
  importProgress: progress => {
    const parsed = parseReadingProgress(progress);
    set({ lastPlace: parsed.lastPlace, bookmarks: parsed.bookmarks });
  },
}), {
  name: READING_STORAGE_KEY,
  storage: createJSONStorage(() => progressStorage),
  partialize: ({ lastPlace, bookmarks }) => ({ lastPlace, bookmarks }),
  merge: (persisted, current) => ({ ...current, ...salvageReadingProgress(persisted) }),
  onRehydrateStorage: () => (_state, error) => {
    useReadingHydrationState.setState({ ready: !error, error: error ? 'Не удалось прочитать позицию чтения и закладки. Повторите загрузку.' : null });
  },
}));
