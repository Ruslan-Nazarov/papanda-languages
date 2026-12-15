import { isLanguageActive } from '../constants/languages';
import { localDateKey } from './date';
import type { SentenceAnalysis } from './sentenceStatistics';
import { sentenceFingerprint } from './sentenceValidation';
import { studyPeriodBuckets, yearlyBuckets } from './studyTime';

export type SummaryPeriod = 'week' | 'month' | 'all';

// The event log is shared across languages. Derive both the series and the
// counts from exactly the same presentations, without looking up evicted cards.
export function summarizeProgress(events: SentenceAnalysis[], language: string, period: SummaryPeriod, now: number) {
  const seen = new Set<string>();
  const entries = [];
  for (const event of events) {
    if (!isLanguageActive(event.language, [language]) || seen.has(event.id)) continue;
    const date = new Date(event.createdAt);
    if (!Number.isFinite(date.getTime()) || date.getTime() > now) continue;
    seen.add(event.id);
    entries.push({ day: localDateKey(date) + 'T00', text: event.sentence });
  }
  const { buckets, title, end } = period === 'all'
    ? { buckets: yearlyBuckets(entries.map(entry => entry.day)), title: 'За всё время', end: undefined }
    : studyPeriodBuckets(period, 0, new Date(now));
  const bars = buckets.map(bucket => ({ ...bucket, count: 0 }));
  const distinct = new Set<string>();
  let total = 0;
  for (const { day, text } of entries) {
    if (day < bars[0].start || (end && day >= end)) continue;
    const index = bars.findIndex((_, i) => !bars[i + 1] || day < bars[i + 1].start);
    bars[index].count++;
    total++;
    distinct.add(sentenceFingerprint(language, text));
  }
  return { title, bars, total, unique: distinct.size };
}
