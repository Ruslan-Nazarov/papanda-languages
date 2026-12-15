import { STUDY_ACTIVITIES, type StudyActivity, type StudyTime, type StudyTimeByLanguage } from '../models/studyTime';
import { localDateKey } from './date';

const slotKey = (date: Date, hour = date.getHours()) =>
  `${localDateKey(date)}T${String(hour).padStart(2, '0')}`;

export function addStudyTime(history: StudyTime, activity: StudyActivity, start: number, end: number): StudyTime {
  const first = slotKey(new Date(start));
  const last = slotKey(new Date(end - 1));
  const add = (key: string, duration: number) => ({
    ...history[key], [activity]: (history[key]?.[activity] ?? 0) + duration,
  });
  if (first === last) return { ...history, [first]: add(first, end - start) };

  // A checkpoint is short enough to cross at most one slot boundary.
  // Search by local time so the split also works at a daylight-saving change.
  let before = start;
  let after = end - 1;
  while (after - before > 1) {
    const middle = before + Math.floor((after - before) / 2);
    if (slotKey(new Date(middle)) === first) before = middle;
    else after = middle;
  }
  return { ...history, [first]: add(first, after - start), [last]: add(last, end - after) };
}

export type StudyPeriod = 'day' | 'week' | 'month' | 'year' | 'all';
type DateBucket = { start: string; label: string; title: string };
const shortDate = (date: Date) => date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
const longDate = (date: Date) => date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const dayBucket = (date: Date, label: string, title: string): DateBucket => ({
  start: slotKey(date, 0), label, title,
});
const padHour = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

export function studyPeriodBuckets(period: Exclude<StudyPeriod, 'all'>, offset: number, date: Date) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  if (period === 'day') {
    const start = new Date(year, month, day - offset);
    const end = new Date(year, month, day - offset + 1);
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      start: slotKey(start, hour), label: padHour(hour), title: `${padHour(hour)}–${padHour(hour + 1)}`,
    }));
    return { buckets, title: longDate(start), end: slotKey(end, 0) };
  }
  if (period === 'week') {
    const monday = day - (date.getDay() + 6) % 7 - 7 * offset;
    const first = new Date(year, month, monday);
    const last = new Date(year, month, monday + 6);
    const buckets = Array.from({ length: 7 }, (_, index) => {
      const current = new Date(year, month, monday + index);
      return dayBucket(current, current.toLocaleDateString('ru-RU', { weekday: 'short' }), longDate(current));
    });
    const title = first.getMonth() === last.getMonth()
      ? `${first.getDate()}–${longDate(last)}`
      : `${shortDate(first)} — ${longDate(last)}`;
    return { buckets, title, end: slotKey(new Date(year, month, monday + 7), 0) };
  }
  if (period === 'month') {
    const start = new Date(year, month - offset, 1);
    const end = new Date(year, month - offset + 1, 1);
    const days = new Date(year, month - offset + 1, 0).getDate();
    const buckets = Array.from({ length: Math.ceil(days / 5) }, (_, index) => {
      const first = 1 + index * 5;
      const last = Math.min(first + 4, days);
      const current = new Date(year, month - offset, first);
      const lastDate = new Date(year, month - offset, last)
        .toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
      const label = first === last ? String(first) : `${first}–${last}`;
      return dayBucket(current, label, first === last ? lastDate : `${first}–${lastDate}`);
    });
    return { buckets, title: start.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }), end: slotKey(end, 0) };
  }
  const selectedYear = year - offset;
  const buckets = Array.from({ length: 12 }, (_, index) => {
    const current = new Date(selectedYear, index, 1);
    return dayBucket(current, current.toLocaleDateString('ru-RU', { month: 'short' }).replace(/\.$/, ''),
      current.toLocaleDateString('ru-RU', { month: 'long' }));
  });
  return { buckets, title: String(selectedYear), end: slotKey(new Date(selectedYear + 1, 0, 1), 0) };
}

export function yearlyBuckets(keys: string[]): DateBucket[] {
  const years = [...new Set(keys.map(key => key.slice(0, 4)))].sort();
  const recent = years.slice(-6).map(year => ({ start: `${year}-01-01T00`, label: year, title: year }));
  if (years.length <= 6) return recent;
  return [{ start: `${years[0]}-01-01T00`, label: 'Ранее', title: `До ${recent[0].label} года` }, ...recent];
}

export function summarizeStudyTime(history: StudyTime, period: StudyPeriod, offset: number, now: number) {
  const { buckets, title, end } = period === 'all'
    ? { buckets: yearlyBuckets(Object.keys(history)), title: 'За всё время', end: undefined }
    : studyPeriodBuckets(period, offset, new Date(now));
  const bars = buckets.map(bucket => ({ ...bucket, duration: 0 }));
  const totals: Partial<Record<StudyActivity, number>> = {};
  let total = 0;
  let hasEarlier = false;
  for (const [key, entry] of Object.entries(history)) {
    if (key < bars[0].start) { hasEarlier = true; continue; }
    if (end && key >= end) continue;
    const index = bars.findIndex((_, index) => !bars[index + 1] || key < bars[index + 1].start);
    for (const activity of STUDY_ACTIVITIES) {
      const duration = entry[activity];
      if (!duration) continue;
      totals[activity] = (totals[activity] ?? 0) + duration;
      bars[index].duration += duration;
      total += duration;
    }
  }
  const breakdown = STUDY_ACTIVITIES
    .map(activity => ({ activity, duration: totals[activity] ?? 0 }))
    .filter(entry => entry.duration > 0)
    .sort((a, b) => b.duration - a.duration);
  return { title, bars, total, breakdown, hasEarlier };
}

export function formatStudyDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds === 0) return ms === 0 ? '0 мин' : '< 1 с';
  if (seconds < 60) return `${seconds} с`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  if (hours === 0) return `${minutes} мин`;
  return minutes ? `${hours} ч ${minutes} мин` : `${hours} ч`;
}

/** The same hourly split for the language history (UI-01E2): keys are language codes, 'multi' or 'none'. */
export const addLanguageTime = (history: StudyTimeByLanguage, language: string, start: number, end: number) =>
  addStudyTime(history as StudyTime, language as StudyActivity, start, end) as StudyTimeByLanguage;

/**
 * S13: the measured time of a period split by language. The total is the
 * existing time metric; time measured before language attribution existed
 * (or imported without it) stays in the total as "без привязки к языку".
 */
export function summarizeLanguageTime(history: StudyTime, byLanguage: StudyTimeByLanguage, period: StudyPeriod,
  offset: number, now: number) {
  const report = summarizeStudyTime(history, period, offset, now);
  const { bars } = report;
  const end = period === 'all' ? undefined : studyPeriodBuckets(period, offset, new Date(now)).end;
  const languages: Record<string, number> = {};
  let attributed = 0;
  for (const [key, entry] of Object.entries(byLanguage)) {
    if (!bars.length || key < bars[0].start || (end && key >= end)) continue;
    for (const [language, duration] of Object.entries(entry)) {
      languages[language] = (languages[language] ?? 0) + duration;
      attributed += duration;
    }
  }
  return { title: report.title, total: report.total, languages, unattributed: Math.max(0, report.total - attributed),
    measured: Object.keys(history).length > 0 };
}

// Routes always about one language, and routes whose screen reports the language it shows.
const fixedLanguages: Partial<Record<string, string>> = { Reading: 'kz', KazakhReading: 'kz' };
const reportingRoutes = new Set(['Sentence Trainer', 'ReadingStudy', 'Brain Workout', 'SentenceWorkshop']);

/** Language of the measured time: never guessed for a screen that shows several languages at once. */
export function studyTimeLanguage(route: string | undefined, activity: StudyActivity | null, reported: string | undefined,
  activeLanguages: string[]) {
  if (!route || !activity || activity === 'other') return 'none';
  const fixed = fixedLanguages[route];
  if (fixed) return fixed;
  if (reportingRoutes.has(route) && reported) return reported;
  return activeLanguages.length === 1 ? activeLanguages[0] : 'multi';
}
