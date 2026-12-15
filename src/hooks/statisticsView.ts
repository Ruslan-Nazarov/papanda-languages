import { create } from 'zustand';
import type { LongPeriod } from '../utils/longTermStatistics';

/** Language and period shared by the summary and the detailed statistics, kept across navigation. */
export type StatisticsTab = 'words' | 'sentences' | 'grammar' | 'activity' | 'analysis';
export const useStatisticsView = create<{ language?: string; period: LongPeriod; tab: StatisticsTab }>(() => ({ period: 'week', tab: 'words' }));
export const setStatisticsTab = (tab: StatisticsTab) => useStatisticsView.setState({ tab });
export const setStatisticsLanguage = (language: string) => useStatisticsView.setState({ language });
export const setStatisticsPeriod = (period: LongPeriod) => useStatisticsView.setState({ period });
