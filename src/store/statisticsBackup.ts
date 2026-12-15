import type { StudyTimeByLanguage } from '../models/studyTime';
import { isStudyTimeByLanguage } from './progressValidation';
import { parseStudyHistory, type StudyHistory } from './studyHistory';
import { exportStudyHistory, replaceStudyHistory } from './studyHistoryStore';
import { replaceStudyTime, useStudyTimeStore } from './studyTimeStore';

/** Optional field `statistics` of backup version 1 (UI-01E2). */
export interface StatisticsBackup {
  history: StudyHistory;
  studyTimeByLanguage: StudyTimeByLanguage;
}

export function parseStatisticsBackup(value: unknown): StatisticsBackup {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Статистика в копии повреждена.');
  const { history, studyTimeByLanguage } = value as Record<string, unknown>;
  if (!isStudyTimeByLanguage(studyTimeByLanguage)) throw new Error('Время по языкам в копии повреждено.');
  return { history: parseStudyHistory(history), studyTimeByLanguage: JSON.parse(JSON.stringify(studyTimeByLanguage)) };
}

export const exportStatistics = (): StatisticsBackup => ({
  history: exportStudyHistory(),
  studyTimeByLanguage: JSON.parse(JSON.stringify(useStudyTimeStore.getState().byLanguage)),
});

/** Applied after the main progress: the language split belongs to the time history just imported. */
export async function importStatistics(statistics: StatisticsBackup) {
  await replaceStudyHistory(statistics.history);
  await replaceStudyTime(useStudyTimeStore.getState().history, statistics.studyTimeByLanguage);
}
