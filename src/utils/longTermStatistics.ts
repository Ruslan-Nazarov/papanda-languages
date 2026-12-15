import { CATEGORY_ORDER, PHENOMENA, GRAMMAR_REGISTRY_VERSION, phenomenon, type PhenomenonCategory } from '../services/grammarRegistry';
import {
  COMPLETION_KINDS, EVENT_ORIGINS, OUTCOMES, isMonthBin,
  type Bin, type CompletionKind, type EventOrigin, type Outcome, type StudyHistory,
} from '../store/studyHistory';
import { localDateKey } from './date';
import { studyPeriodBuckets, yearlyBuckets } from './studyTime';

/**
 * Formulas of UI-01E2 (S07, S08, S10, S14) over the long-term history. Every
 * number is computed from the same bins for the selected language and period;
 * the chart bars therefore always add up to the totals.
 */
export type LongPeriod = 'week' | 'month' | 'all';

const start = (key: string) => (isMonthBin(key) ? key + '-01' : key) + 'T00';

export function periodEntries(history: StudyHistory, language: string, period: LongPeriod, now: number) {
  const days = history.bins[language] ?? {};
  const keys = Object.keys(days).sort();
  const { buckets, title, end } = period === 'all'
    ? { buckets: yearlyBuckets(keys.map(start)), title: 'За всё время', end: undefined }
    : studyPeriodBuckets(period, 0, new Date(now));
  const first = buckets[0]?.start;
  const entries = keys.filter(key => first !== undefined && start(key) >= first && (!end || start(key) < end))
    .map(key => [key, days[key]] as [string, Bin]);
  const bucketOf = (key: string) => buckets.findIndex((_, i) => !buckets[i + 1] || start(key) < buckets[i + 1].start);
  return { title, buckets, entries, bucketOf };
}

export function summarizeLongTermAnalyses(history: StudyHistory, language: string, period: LongPeriod, now: number) {
  const { title, buckets, entries, bucketOf } = periodEntries(history, language, period, now);
  const bars = buckets.map(bucket => ({ ...bucket, count: 0 }));
  const sentences = new Set<string>();
  const kinds = Object.fromEntries(COMPLETION_KINDS.map(kind => [kind, 0])) as Record<CompletionKind, number>;
  const origins = Object.fromEntries(EVENT_ORIGINS.map(origin => [origin, 0])) as Record<EventOrigin, number>;
  let total = 0, projected = 0, countsOnly = 0, uncertain = 0;
  for (const [key, bin] of entries) {
    if (bars.length) bars[bucketOf(key)].count += bin.n;
    total += bin.n;
    projected += bin.d;
    countsOnly += bin.q;
    uncertain += bin.u;
    for (const fp of Object.keys(bin.s)) sentences.add(fp);
    for (const kind of COMPLETION_KINDS) kinds[kind] += bin.k[kind] ?? 0;
    for (const origin of EVENT_ORIGINS) origins[origin] += bin.o[origin] ?? 0;
  }
  return { title, bars, total, unique: sentences.size, repeats: total - sentences.size, kinds, origins, projected, countsOnly, uncertain };
}

export interface GrammarRow {
  id: string;
  title: string;
  category: PhenomenonCategory;
  termId?: string;
  occurrences: number;
  encounters: number;
  sentences: number;
  lemmas: string[];
  contexts: number;
  last: number;
  /** First bin where the phenomenon was ever observed (day, or month for compacted history). */
  first: string;
  roles: Record<string, number>;
  combinations: Record<string, number>;
  complexity: Record<string, number>;
  forms: string[];
}

interface Accumulator { row: GrammarRow; sentences: Set<number>; lemmas: Set<number>; contexts: Set<number> }

export function grammarRows(history: StudyHistory, language: string, period: LongPeriod, now: number): GrammarRow[] {
  const firsts = new Map<string, string>();
  for (const key of Object.keys(history.bins[language] ?? {}).sort()) {
    for (const id of Object.keys(history.bins[language][key].g)) if (!firsts.has(id)) firsts.set(id, key);
  }
  const rows = new Map<string, Accumulator>();
  for (const [, bin] of periodEntries(history, language, period, now).entries) {
    for (const [id, item] of Object.entries(bin.g)) {
      const info = phenomenon(id);
      if (!info) continue;
      const entry = rows.get(id) ?? { row: { id, title: info.title, category: info.category, termId: info.termId, occurrences: 0,
        encounters: 0, sentences: 0, lemmas: [], contexts: 0, last: 0, first: firsts.get(id)!, roles: {}, combinations: {},
        complexity: {}, forms: [] }, sentences: new Set<number>(), lemmas: new Set<number>(), contexts: new Set<number>() };
      const { row } = entry;
      row.occurrences += item.o;
      row.encounters += item.e;
      row.last = Math.max(row.last, item.t);
      item.s.forEach(value => entry.sentences.add(value));
      item.l.forEach(value => entry.lemmas.add(value));
      item.c.forEach(value => entry.contexts.add(value));
      for (const [key, value] of Object.entries(item.r)) row.roles[key] = (row.roles[key] ?? 0) + value;
      for (const [key, value] of Object.entries(item.m)) row.combinations[key] = (row.combinations[key] ?? 0) + value;
      for (const [key, value] of Object.entries(item.x)) row.complexity[key] = (row.complexity[key] ?? 0) + value;
      for (const form of item.f) if (!row.forms.includes(form) && row.forms.length < 3) row.forms.push(form);
      rows.set(id, entry);
    }
  }
  return [...rows.values()].map(({ row, sentences, lemmas, contexts }) => ({
    ...row, sentences: sentences.size, contexts: contexts.size,
    lemmas: [...lemmas].map(index => history.tables.lemma[index]).sort((a, b) => a.localeCompare(b, 'kk')),
  })).sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) ||
    b.occurrences - a.occurrences || a.title.localeCompare(b.title, 'ru'));
}

/** Coverage only against the versioned registry, with the phenomena never observed. */
export function registryCoverage(history: StudyHistory, language: string) {
  const observed = new Set<string>();
  for (const bin of Object.values(history.bins[language] ?? {})) for (const id of Object.keys(bin.g)) observed.add(id);
  return { version: GRAMMAR_REGISTRY_VERSION, total: PHENOMENA.length, observed: observed.size,
    missing: PHENOMENA.filter(item => !observed.has(item.id)) };
}

export interface QualitativeChange { kind: 'combination' | 'role' | 'complex' | 'construction' | 'lemma'; value: string; first: string; count: number }

/** S10: what was observed for the first time in the period, with its date and count. No levels, no ranking. */
export function qualitativeChanges(history: StudyHistory, language: string, id: string, period: LongPeriod, now: number) {
  const days = history.bins[language] ?? {};
  const inPeriod = new Set(periodEntries(history, language, period, now).entries.map(([key]) => key));
  const seen = new Map<string, QualitativeChange>();
  const lemmasBefore = new Set<number>();
  const newLemmas: QualitativeChange[] = [];
  for (const key of Object.keys(days).sort()) {
    const row = days[key].g[id];
    if (!row) continue;
    const note = (kind: QualitativeChange['kind'], value: string, count: number) => {
      const name = kind + ':' + value;
      const existing = seen.get(name);
      if (!existing) seen.set(name, { kind, value, first: key, count: inPeriod.has(key) ? count : 0 });
      else if (inPeriod.has(key)) existing.count += count;
    };
    for (const [combination, count] of Object.entries(row.m)) note('combination', combination, count);
    for (const [role, count] of Object.entries(row.r)) note('role', role, count);
    for (const [vector, count] of Object.entries(row.x)) {
      const [, , words, clauses] = vector.split('.').map(Number);
      if (clauses > 1) note('complex', 'complex', count);
      if (words > 1) note('construction', String(words), count);
    }
    for (const lemma of row.l) {
      if (lemmasBefore.has(lemma)) continue;
      lemmasBefore.add(lemma);
      if (inPeriod.has(key)) newLemmas.push({ kind: 'lemma', value: history.tables.lemma[lemma], first: key, count: 1 });
    }
  }
  const changes = [...seen.values()].filter(change => inPeriod.has(change.first));
  return { changes: [...changes, ...newLemmas].sort((a, b) => a.first.localeCompare(b.first)),
    observedBefore: [...seen.values()].filter(change => !inPeriod.has(change.first) && change.count > 0) };
}

/** S08: denominator = independent + assisted + errors; disputed and skipped are reported apart. */
export function observedAnswers(history: StudyHistory, language: string, period: LongPeriod, now: number) {
  const byRole = new Map<string, number[]>();
  for (const [, bin] of periodEntries(history, language, period, now).entries) {
    for (const [role, row] of Object.entries(bin.a ?? {})) {
      byRole.set(role, (byRole.get(role) ?? [0, 0, 0, 0, 0]).map((value, i) => value + row[i]));
    }
  }
  const totals = Object.fromEntries(OUTCOMES.map((outcome, i) =>
    [outcome, [...byRole.values()].reduce((sum, row) => sum + row[i], 0)])) as Record<Outcome, number>;
  return { byRole, totals, denominator: totals.independent + totals.assisted + totals.error };
}

/** S14: distinct words that reached the current criterion in the period; reaching it again is counted apart. */
export function wordConsolidation(history: StudyHistory, language: string, period: LongPeriod, now: number) {
  const words = new Set<number>();
  let again = 0, events = 0;
  const { entries, buckets, bucketOf } = periodEntries(history, language, period, now);
  const bars = buckets.map(bucket => ({ ...bucket, count: 0 }));
  for (const [key, bin] of entries) {
    for (const [word, , repeat] of bin.w ?? []) {
      events++;
      if (repeat) again++;
      if (!words.has(word) && bars.length) bars[bucketOf(key)].count++;
      words.add(word);
    }
  }
  return { reached: words.size, again, events, bars, since: history.since };
}

export const formatBinDate = (key: string) => {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year, month - 1, day ?? 1);
  return isMonthBin(key)
    ? date.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' })
    : date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
};
export const formatSince = (time: number) => formatBinDate(localDateKey(new Date(time)));
