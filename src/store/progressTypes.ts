import type { StructureAttempt } from '../models/study';
import type { Sentence, Word, WordReview } from '../models/types';
import type { DailyShows, ImwSnapshot, WorkoutSnapshot } from '../utils/statistics';
import type { ExperimentProgress } from '../models/experiments';
import type { SentenceLessonProgress } from '../models/sentenceLessons';
import type { SentenceAnalysis } from '../utils/sentenceStatistics';
import type { StudyTime } from '../models/studyTime';

export interface WordAiIssue {
  lang: string;
  issue: string;
  suggestion?: string;
}

export const CURRENT_DICT_VERSION = 2;

export interface WordAiVerification {
  status: 'verified' | 'flagged';
  issues?: WordAiIssue[];
  checkedAt: string;
  checkedLanguages?: string[];
  dictVersion?: number;
}

export interface UserWordProgress {
  count?: number;
  is_learned?: number;
  knowledge_stats?: Record<string, boolean>;
  show_stats?: Record<string, number>;
  review_by_lang?: Record<string, WordReview>;
  last_shown?: string;
  last_shown_by_lang?: Record<string, string>;
  personal_association?: string;
  custom_word?: string;
  custom_ru?: string;
  custom_translations?: Record<string, string>;
  is_favorite?: boolean;
  snoozed_until_by_lang?: Record<string, string>;
  ai_verification?: WordAiVerification;
}

export interface PersistedProgress {
  sentenceAnalyses: SentenceAnalysis[];
  studiedSentences: Record<string, true>;
  sentenceLessons: Record<string, SentenceLessonProgress>;
  experiments: Record<string, ExperimentProgress>;
  // Archived data from the removed notes screen, retained in storage and backups.
  languageNotes?: Record<string, unknown>[];
  noteDrafts?: Record<string, unknown>[];
  structureAttempts: StructureAttempt[];
  userWordProgress: Record<string, UserWordProgress>;
  customSentences: Sentence[];
  generatedSentences: Sentence[];
  customWords: Word[];
  deletedWordKeys: string[];
  activeLanguages: string[];
  dailyShows: DailyShows;
  studyTime: StudyTime;
  workoutSnapshots: WorkoutSnapshot[];
  imwSnapshots: ImwSnapshot[];
  wordTourSize: number;
  sentenceWorkoutCount: number;
  workoutWordCount: number;
  workoutLearnedWordCount: number;
  workoutFavoritesOnly: boolean;
  wordsFavoritesOnly: boolean;
  hasSeenSnoozeHint: boolean;
}

export const createDefaultProgress = (): PersistedProgress => ({
  sentenceAnalyses: [],
  studiedSentences: {},
  sentenceLessons: {},
  experiments: {},
  structureAttempts: [],
  userWordProgress: {}, customSentences: [], generatedSentences: [], customWords: [], deletedWordKeys: [],
  activeLanguages: ['en', 'kz', 'it'], dailyShows: {}, studyTime: {}, workoutSnapshots: [], imwSnapshots: [],
  wordTourSize: 10, sentenceWorkoutCount: 5, workoutWordCount: 10, workoutLearnedWordCount: 5,
  workoutFavoritesOnly: false, wordsFavoritesOnly: false, hasSeenSnoozeHint: false,
});

export type MainProgress = Omit<PersistedProgress, 'studyTime'>;

export const pickMainProgress = (state: MainProgress): MainProgress => ({
  sentenceAnalyses: state.sentenceAnalyses,
  studiedSentences: state.studiedSentences,
  sentenceLessons: state.sentenceLessons,
  experiments: state.experiments,
  languageNotes: state.languageNotes,
  noteDrafts: state.noteDrafts,
  structureAttempts: state.structureAttempts,
  userWordProgress: state.userWordProgress,
  customSentences: state.customSentences,
  generatedSentences: state.generatedSentences,
  customWords: state.customWords,
  deletedWordKeys: state.deletedWordKeys,
  activeLanguages: state.activeLanguages,
  dailyShows: state.dailyShows,
  workoutSnapshots: state.workoutSnapshots,
  imwSnapshots: state.imwSnapshots,
  wordTourSize: state.wordTourSize,
  sentenceWorkoutCount: state.sentenceWorkoutCount ?? 5,
  workoutWordCount: state.workoutWordCount,
  workoutLearnedWordCount: state.workoutLearnedWordCount,
  workoutFavoritesOnly: state.workoutFavoritesOnly,
  wordsFavoritesOnly: Boolean(state.wordsFavoritesOnly),
  hasSeenSnoozeHint: state.hasSeenSnoozeHint,
});

export const pickPersistedFields = (state: PersistedProgress): PersistedProgress => ({
  ...pickMainProgress(state),
  studyTime: state.studyTime,
});
