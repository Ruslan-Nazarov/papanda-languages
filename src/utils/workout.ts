import type { Word } from '../models/types';
import { buildStudyQueue, type StudyCard } from './wordStudy';

export interface WorkoutOptions {
  words: Word[];
  activeLanguages: string[];
  workoutWordCount: number;
  workoutLearnedWordCount?: number;
  workoutFavoritesOnly?: boolean;
}

export function buildWorkoutQueue(options: WorkoutOptions, now = Date.now(), random = Math.random): StudyCard[] {
  return buildStudyQueue({
    words: options.words,
    languages: options.activeLanguages,
    count: Math.min(100, options.workoutWordCount),
    mode: 'workout',
    favoritesOnly: options.workoutFavoritesOnly,
  }, now, random);
}
