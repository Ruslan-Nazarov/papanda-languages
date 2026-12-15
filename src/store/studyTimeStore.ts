import { create } from 'zustand';
import type { StudyActivity, StudyTime, StudyTimeByLanguage } from '../models/studyTime';
import { progressStorage } from '../services/progressStorage';
import { addLanguageTime, addStudyTime } from '../utils/studyTime';
import { isStudyTime, isStudyTimeByLanguage } from './progressValidation';

export const STUDY_TIME_STORAGE_KEY = 'papanda-study-time';
/** Since UI-01E2: the same measured time, by language. Older time stays in the total only. */
export const STUDY_TIME_LANGUAGE_STORAGE_KEY = 'papanda-study-time-language';
export const useStudyTimeStore = create<{ history: StudyTime; byLanguage: StudyTimeByLanguage }>(() => ({ history: {}, byLanguage: {} }));

/** The language a study screen is currently showing, set by the screen while it is focused. */
export const useStudyLanguage = create<{ language?: string }>(() => ({}));
export const setStudyLanguage = (language?: string) => {
  if (useStudyLanguage.getState().language !== language) useStudyLanguage.setState({ language });
};

export function replaceStudyTime(history: StudyTime, byLanguage: StudyTimeByLanguage = {}) {
  useStudyTimeStore.setState({ history, byLanguage });
  return Promise.all([
    progressStorage.setItem(STUDY_TIME_STORAGE_KEY, JSON.stringify(history)),
    progressStorage.setItem(STUDY_TIME_LANGUAGE_STORAGE_KEY, JSON.stringify(byLanguage)),
  ]).then(() => undefined);
}

/** language: a language code, 'multi' for a screen with several languages at once, 'none' outside study. */
export function recordStudyTime(activity: StudyActivity, start: number, end: number, language = 'none') {
  const { history, byLanguage } = useStudyTimeStore.getState();
  void replaceStudyTime(addStudyTime(history, activity, start, end), addLanguageTime(byLanguage, language, start, end));
}

export async function hydrateStudyTime(legacy?: StudyTime, legacyByLanguage?: StudyTimeByLanguage) {
  const stored = await progressStorage.getItem(STUDY_TIME_STORAGE_KEY);
  const storedByLanguage = await progressStorage.getItem(STUDY_TIME_LANGUAGE_STORAGE_KEY);
  let byLanguage: StudyTimeByLanguage = {};
  if (storedByLanguage !== null) {
    const value: unknown = JSON.parse(storedByLanguage);
    if (!isStudyTimeByLanguage(value)) throw new Error('История времени по языкам повреждена.');
    byLanguage = value;
  }
  if (stored !== null) {
    const history: unknown = JSON.parse(stored);
    if (!isStudyTime(history)) throw new Error('История времени повреждена.');
    useStudyTimeStore.setState({ history, byLanguage });
  } else if (legacy && Object.keys(legacy).length) {
    await replaceStudyTime(legacy, legacyByLanguage ?? byLanguage);
    // The old snapshot can only be rewritten after its history is saved.
    await progressStorage.getItem(STUDY_TIME_STORAGE_KEY);
  } else {
    useStudyTimeStore.setState({ history: {}, byLanguage });
  }
}
