import { LANGUAGES } from '../constants/languages';
import type { StructureAttempt } from '../models/study';
import type { Sentence, SyntaxRole } from '../models/types';
import { localDateKey } from '../utils/date';
import { snapshotSentenceAnalysis, type SentenceAnalysis } from '../utils/sentenceStatistics';
import { sentenceFingerprint } from '../utils/sentenceValidation';
import { phenomenon } from '../services/grammarRegistry';
import type { Observation, ObservedItem } from '../services/studyObservation';

/**
 * Long-term study history (UI-01E2, S02–S06). A completed analysis, an
 * observed answer and a word reaching the consolidation criterion are folded
 * into per-language aggregates by local day. Days before the previous calendar
 * month are compacted into a month bin, which keeps every total exact for the
 * week, month and all-time periods. Distinct sentences, lemmas and contexts are
 * kept as indexes into append-only tables, so "distinct" stays exact without
 * copies of cards. Nothing here depends on the card cache.
 */
export const STUDY_HISTORY_VERSION = 1;
/** The last analyses whose projection can still be revised (S05). */
export const CORRECTION_WINDOW = 100;
export const MAX_EXAMPLE_FORMS = 3;

export const COMPLETION_KINDS = ['reveal', 'translation', 'exercise', 'legacy'] as const;
export type CompletionKind = typeof COMPLETION_KINDS[number];
export const EVENT_ORIGINS = ['seed', 'manual', 'generated', 'reading', 'legacy'] as const;
export type EventOrigin = typeof EVENT_ORIGINS[number];
export const OUTCOMES = ['independent', 'assisted', 'error', 'disputed', 'skipped'] as const;
export type Outcome = typeof OUTCOMES[number];

export interface PhenomenonBin {
  /** Occurrences: distinct positions or spans. */
  o: number;
  /** Encounters: analyses with at least one occurrence. */
  e: number;
  /** Distinct sentences, lemmas and context signatures (indexes into the tables). */
  s: number[];
  l: number[];
  c: number[];
  /** Occurrences by syntactic function, by co-expressed categories ('' = alone) and by complexity vector. */
  r: Record<string, number>;
  m: Record<string, number>;
  x: Record<string, number>;
  /** Up to three realised forms; the sentence itself is not copied. */
  f: string[];
  /** Last occurrence, ms. */
  t: number;
}

export interface Bin {
  /** Completed analyses, analyses per sentence (fingerprint index), by kind and by origin. */
  n: number;
  s: Record<string, number>;
  k: Partial<Record<CompletionKind, number>>;
  o: Partial<Record<EventOrigin, number>>;
  /** Analyses with a confirmed projection, with only counts (unsupported language or legacy), uncertain positions. */
  d: number;
  q: number;
  u: number;
  g: Record<string, PhenomenonBin>;
  /** Observed answers by role: independent, assisted, error, disputed, skipped. */
  a?: Record<string, number[]>;
  /** Words reaching the consolidation criterion: [word index, ms, 1 if reached again]. */
  w?: [number, number, 0 | 1][];
}

export interface RecentEvent {
  id: string;
  lang: string;
  t: number;
  fp: number;
  v: string;
  items: ObservedItem[];
  /** Provenance of the projection: from a matching surviving card, or revised later. */
  p?: 'restored' | 'revised';
}

export interface StudyHistory {
  version: typeof STUDY_HISTORY_VERSION;
  /** When this device started keeping the long-term history (new precision). */
  since: number;
  migration?: { at: number; events: number; restored: number; countsOnly: number; attempts: number; first?: number };
  tables: { fp: string[]; lemma: string[]; ctx: string[]; word: string[] };
  bins: Record<string, Record<string, Bin>>;
  recent: RecentEvent[];
  /** Words that have reached the criterion at least once, by language. */
  ever: Record<string, number[]>;
}

export const languageCode = (language: string) =>
  LANGUAGES.find(item => item.code === language || item.label === language)?.code ?? language;
export const binKey = (time: number) => localDateKey(new Date(time));
export const isMonthBin = (key: string) => key.length === 7;

export const emptyStudyHistory = (now = Date.now()): StudyHistory => ({
  version: STUDY_HISTORY_VERSION, since: now, tables: { fp: [], lemma: [], ctx: [], word: [] }, bins: {}, recent: [], ever: {},
});
const emptyBin = (): Bin => ({ n: 0, s: {}, k: {}, o: {}, d: 0, q: 0, u: 0, g: {} });
const emptyPhenomenon = (): PhenomenonBin => ({ o: 0, e: 0, s: [], l: [], c: [], r: {}, m: {}, x: {}, f: [], t: 0 });

/** Copy-on-write access, so the previous state object stays unchanged. */
function draft(history: StudyHistory) {
  const next: StudyHistory = { ...history, tables: { ...history.tables }, bins: { ...history.bins }, ever: { ...history.ever } };
  const copiedTables = new Set<string>();
  const copiedBins = new Set<string>();
  const table = (name: keyof StudyHistory['tables'], value: string) => {
    let index = next.tables[name].indexOf(value);
    if (index >= 0) return index;
    if (!copiedTables.has(name)) { next.tables[name] = [...next.tables[name]]; copiedTables.add(name); }
    index = next.tables[name].push(value) - 1;
    return index;
  };
  const bin = (lang: string, key: string) => {
    const id = lang + '\u0000' + key;
    if (!copiedBins.has(id)) {
      next.bins[lang] = { ...next.bins[lang] };
      const old = next.bins[lang][key];
      next.bins[lang][key] = old ? { ...old, s: { ...old.s }, k: { ...old.k }, o: { ...old.o }, g: { ...old.g },
        ...(old.a ? { a: { ...old.a } } : {}), ...(old.w ? { w: [...old.w] } : {}) } : emptyBin();
      copiedBins.add(id);
    }
    return next.bins[lang][key];
  };
  return { next, table, bin };
}

const add = (target: Record<string, number>, key: string, value: number) => {
  const total = (target[key] ?? 0) + value;
  if (total) target[key] = total; else delete target[key];
};
const addUnique = (target: number[], value: number) => { if (!target.includes(value)) target.push(value); };

function applyItems(history: ReturnType<typeof draft>, bin: Bin, fp: number, items: ObservedItem[], sign: 1 | -1, time: number) {
  const seen = new Set<string>();
  for (const item of items) {
    const old = bin.g[item.g];
    const row = old ? { ...old, s: [...old.s], l: [...old.l], c: [...old.c], r: { ...old.r }, m: { ...old.m }, x: { ...old.x }, f: [...old.f] } : emptyPhenomenon();
    row.o += sign;
    if (!seen.has(item.g)) row.e += sign;
    seen.add(item.g);
    add(row.r, item.r, sign);
    add(row.m, [...item.co].sort().join('+'), sign);
    add(row.x, item.x.join('.'), sign);
    if (sign > 0) {
      // Distinct sets only grow: a revision may refine counts, never un-see a sentence.
      addUnique(row.s, fp);
      if (item.l) addUnique(row.l, history.table('lemma', item.l));
      addUnique(row.c, history.table('ctx', item.c));
      if (!row.f.includes(item.f) && row.f.length < MAX_EXAMPLE_FORMS) row.f.push(item.f);
      row.t = Math.max(row.t, time);
    }
    if (row.o <= 0) delete bin.g[item.g]; else bin.g[item.g] = row;
  }
}

export interface AnalysisFact {
  id: string;
  language: string;
  text: string;
  time: number;
  kind: CompletionKind;
  origin: EventOrigin;
  observation?: Observation;
  provenance?: RecentEvent['p'];
}

/** One presentation ID → one record. A repeated ID changes nothing. */
export function recordAnalysisFact(history: StudyHistory, fact: AnalysisFact): StudyHistory {
  if (history.recent.some(event => event.id === fact.id)) return history;
  const lang = languageCode(fact.language);
  const state = draft(history);
  const fp = state.table('fp', fingerprintHash(lang, fact.text));
  const bin = state.bin(lang, binKey(fact.time));
  bin.n++;
  add(bin.s, String(fp), 1);
  bin.k[fact.kind] = (bin.k[fact.kind] ?? 0) + 1;
  bin.o[fact.origin] = (bin.o[fact.origin] ?? 0) + 1;
  const observation = fact.observation;
  if (observation?.status === 'projected') {
    bin.d++;
    bin.u += observation.uncertain;
    applyItems(state, bin, fp, observation.items, 1, fact.time);
  } else bin.q++;
  state.next.recent = [...history.recent, { id: fact.id, lang, t: fact.time, fp, v: observation?.version ?? 'none',
    items: observation?.status === 'projected' ? observation.items : [], ...(fact.provenance ? { p: fact.provenance } : {}) }]
    .slice(-CORRECTION_WINDOW);
  return state.next;
}

/**
 * Replace the projection of a recorded analysis after a confirmed correction:
 * the fact (count, date, sentence) stays, only the derived phenomenon counts
 * change, once. Outside the correction window the old projection is kept.
 */
export function reviseAnalysisFact(history: StudyHistory, id: string, observation: Observation): StudyHistory {
  const index = history.recent.findIndex(event => event.id === id);
  const event = history.recent[index];
  if (!event || observation.status !== 'projected' || (event.v === observation.version &&
    JSON.stringify(event.items) === JSON.stringify(observation.items))) return history;
  // The event's day may already be compacted into its month.
  const day = binKey(event.t);
  const key = history.bins[event.lang]?.[day] ? day : day.slice(0, 7);
  if (!history.bins[event.lang]?.[key]) return history;
  const state = draft(history);
  const bin = state.bin(event.lang, key);
  const hadProjection = event.v !== 'none';
  applyItems(state, bin, event.fp, event.items, -1, event.t);
  applyItems(state, bin, event.fp, observation.items, 1, event.t);
  if (!hadProjection) { bin.d++; bin.q = Math.max(0, bin.q - 1); }
  state.next.recent = history.recent.map((item, i) => i === index
    ? { ...item, v: observation.version, items: observation.items, p: 'revised' as const } : item);
  return state.next;
}

export const outcomeOf = (attempt: Pick<StructureAttempt, 'result' | 'hintLevel'>): Outcome =>
  attempt.result === 'disputed' ? 'disputed' : attempt.result === 'incorrect' ? 'error' : attempt.hintLevel ? 'assisted' : 'independent';

export function recordOutcome(history: StudyHistory, language: string, role: SyntaxRole, outcome: Outcome, time: number,
  previous?: Outcome): StudyHistory {
  const state = draft(history);
  const bin = state.bin(languageCode(language), binKey(time));
  bin.a = { ...bin.a };
  const row = [...(bin.a[role] ?? [0, 0, 0, 0, 0])];
  row[OUTCOMES.indexOf(outcome)]++;
  if (previous) row[OUTCOMES.indexOf(previous)] = Math.max(0, row[OUTCOMES.indexOf(previous)] - 1);
  bin.a[role] = row;
  return state.next;
}

/** A word reached the current criterion (knowledge mark for the language). */
export function recordConsolidation(history: StudyHistory, language: string, key: string, time: number): StudyHistory {
  const lang = languageCode(language);
  const state = draft(history);
  const word = state.table('word', key);
  const ever = history.ever[lang] ?? [];
  const bin = state.bin(lang, binKey(time));
  bin.w = [...(bin.w ?? []), [word, time, ever.includes(word) ? 1 : 0]];
  if (!ever.includes(word)) state.next.ever[lang] = [...ever, word];
  return state.next;
}

/** Undo of the answer that just set the mark: remove its consolidation record, not a later one. */
export function retractConsolidation(history: StudyHistory, language: string, key: string, after: number): StudyHistory {
  const lang = languageCode(language);
  const word = history.tables.word.indexOf(key);
  if (word < 0 || !history.bins[lang]) return history;
  for (const binId of Object.keys(history.bins[lang]).sort().reverse()) {
    const list = history.bins[lang][binId].w ?? [];
    let index = -1;
    for (let i = list.length - 1; i >= 0; i--) if (list[i][0] === word && list[i][1] >= after) { index = i; break; }
    if (index < 0) continue;
    const state = draft(history);
    const bin = state.bin(lang, binId);
    const [, , repeat] = list[index];
    bin.w = list.filter((_, i) => i !== index);
    if (!bin.w.length) delete bin.w;
    if (!repeat) state.next.ever[lang] = (history.ever[lang] ?? []).filter(item => item !== word);
    return state.next;
  }
  return history;
}

function mergeBins(target: Bin, source: Bin) {
  target.n += source.n; target.d += source.d; target.q += source.q; target.u += source.u;
  for (const [key, value] of Object.entries(source.s)) add(target.s, key, value);
  for (const [key, value] of Object.entries(source.k)) target.k[key as CompletionKind] = (target.k[key as CompletionKind] ?? 0) + (value ?? 0);
  for (const [key, value] of Object.entries(source.o)) target.o[key as EventOrigin] = (target.o[key as EventOrigin] ?? 0) + (value ?? 0);
  for (const [id, row] of Object.entries(source.g)) {
    const old = target.g[id] ?? emptyPhenomenon();
    const merged = { ...old, s: [...old.s], l: [...old.l], c: [...old.c], r: { ...old.r }, m: { ...old.m }, x: { ...old.x }, f: [...old.f] };
    merged.o += row.o; merged.e += row.e; merged.t = Math.max(merged.t, row.t);
    for (const value of row.s) addUnique(merged.s, value);
    for (const value of row.l) addUnique(merged.l, value);
    for (const value of row.c) addUnique(merged.c, value);
    for (const [key, value] of Object.entries(row.r)) add(merged.r, key, value);
    for (const [key, value] of Object.entries(row.m)) add(merged.m, key, value);
    for (const [key, value] of Object.entries(row.x)) add(merged.x, key, value);
    for (const form of row.f) if (!merged.f.includes(form) && merged.f.length < MAX_EXAMPLE_FORMS) merged.f.push(form);
    target.g[id] = merged;
  }
  if (source.a) {
    target.a = { ...target.a };
    for (const [role, row] of Object.entries(source.a)) {
      target.a[role] = (target.a[role] ?? [0, 0, 0, 0, 0]).map((value, i) => value + (row[i] ?? 0));
    }
  }
  if (source.w) target.w = [...(target.w ?? []), ...source.w];
}

/** Days before the previous calendar month become one month bin. Totals and distinct sets are unchanged. */
export function compactStudyHistory(history: StudyHistory, now = Date.now()): StudyHistory {
  const date = new Date(now);
  const limit = localDateKey(new Date(date.getFullYear(), date.getMonth() - 1, 1));
  let changed = false;
  const bins: StudyHistory['bins'] = {};
  for (const [lang, days] of Object.entries(history.bins)) {
    const next: Record<string, Bin> = {};
    for (const [key, bin] of Object.entries(days)) {
      if (isMonthBin(key) || key >= limit) { next[key] = next[key] ?? bin; continue; }
      changed = true;
      const month = key.slice(0, 7);
      // Never merge into the stored month object itself: the previous state stays unchanged.
      const target = next[month] && next[month] !== days[month] ? next[month] : structuredCopy(days[month] ?? emptyBin());
      mergeBins(target, bin);
      next[month] = target;
    }
    bins[lang] = next;
  }
  return changed ? { ...history, bins } : history;
}
const structuredCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** 64-bit FNV-1a over the existing sentence fingerprint: identity without keeping the text. */
export function fingerprintHash(language: string, text: string) {
  const input = sentenceFingerprint(languageCode(language), text);
  let a = 0x811c9dc5, b = 0xcbf29ce4;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ (code + 0x9e), 0x01000193) >>> 0;
  }
  return a.toString(36).padStart(7, '0') + b.toString(36).padStart(7, '0');
}

export interface LegacyInput {
  sentenceAnalyses: SentenceAnalysis[];
  structureAttempts: StructureAttempt[];
  cards: readonly Sentence[];
  observe: (card: Sentence) => Observation;
}

/**
 * Carry an old profile over with the precision it has (S05): every old event
 * keeps its count, date and sentence identity. A projection is taken only from
 * exactly one surviving card with the same text and the same stored labels,
 * marked as restored; otherwise only counts are kept, never guessed details.
 */
export function migrateLegacyHistory(input: LegacyInput, now = Date.now()): StudyHistory {
  let history = emptyStudyHistory(now);
  const byText = new Map<string, Sentence[]>();
  for (const card of input.cards) {
    const key = languageCode(card.language) + '\u0000' + card.sentence;
    byText.set(key, [...byText.get(key) ?? [], card]);
  }
  const labels = (items: SentenceAnalysis['labels']) =>
    JSON.stringify(items.map(({ label, count, examples }) => [label, count, examples]).sort());
  let restored = 0, countsOnly = 0, events = 0, first: number | undefined;
  const seen = new Set<string>();
  for (const event of input.sentenceAnalyses) {
    const time = Date.parse(event.createdAt);
    if (seen.has(event.id) || !Number.isFinite(time)) continue;
    seen.add(event.id);
    events++;
    first = Math.min(first ?? time, time);
    const matches = byText.get(languageCode(event.language) + '\u0000' + event.sentence);
    const card = matches?.length === 1 ? matches[0] : undefined;
    const observation = card && labels(snapshotSentenceAnalysis(card, event.id, time).labels) === labels(event.labels)
      ? input.observe(card) : undefined;
    if (observation?.status === 'projected') restored++; else countsOnly++;
    history = recordAnalysisFact(history, { id: event.id, language: event.language, text: event.sentence, time,
      kind: 'legacy', origin: 'legacy', ...(observation?.status === 'projected' ? { observation, provenance: 'restored' as const } : {}) });
  }
  let attempts = 0;
  for (const attempt of input.structureAttempts) {
    const time = Date.parse(attempt.createdAt);
    if (!Number.isFinite(time)) continue;
    attempts++;
    history = recordOutcome(history, attempt.language, attempt.role, outcomeOf(attempt), time);
  }
  return compactStudyHistory({ ...history, migration: { at: now, events, restored, countsOnly, attempts, ...(first !== undefined ? { first } : {}) } }, now);
}

// ---- validation -----------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const counts = (value: unknown) => isRecord(value) && Object.values(value).every(count);
const indexes = (value: unknown, size: number) => Array.isArray(value) &&
  value.every(item => count(item) && (item as number) < size);
const strings = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === 'string');
const binKeyPattern = /^\d{4}-\d{2}(-\d{2})?$/;

function isPhenomenonBin(value: unknown, tables: StudyHistory['tables']) {
  return isRecord(value) && count(value.o) && count(value.e) && indexes(value.s, tables.fp.length) &&
    indexes(value.l, tables.lemma.length) && indexes(value.c, tables.ctx.length) && counts(value.r) && counts(value.m) &&
    counts(value.x) && strings(value.f) && count(value.t);
}

function isBin(value: unknown, tables: StudyHistory['tables']) {
  if (!isRecord(value) || !count(value.n) || !count(value.d) || !count(value.q) || !count(value.u) || !counts(value.s) ||
    !Object.keys(value.s as object).every(key => Number(key) < tables.fp.length)) return false;
  if (!isRecord(value.k) || !Object.entries(value.k).every(([key, item]) => (COMPLETION_KINDS as readonly string[]).includes(key) && count(item))) return false;
  if (!isRecord(value.o) || !Object.entries(value.o).every(([key, item]) => (EVENT_ORIGINS as readonly string[]).includes(key) && count(item))) return false;
  if (!isRecord(value.g) || !Object.entries(value.g).every(([id, row]) => !!phenomenon(id) && isPhenomenonBin(row, tables))) return false;
  if (value.a !== undefined && !(isRecord(value.a) && Object.values(value.a).every(row =>
    Array.isArray(row) && row.length === OUTCOMES.length && row.every(count)))) return false;
  return value.w === undefined || (Array.isArray(value.w) && value.w.every(item => Array.isArray(item) && item.length === 3 &&
    count(item[0]) && item[0] < tables.word.length && count(item[1]) && (item[2] === 0 || item[2] === 1)));
}

function isItem(value: unknown) {
  return isRecord(value) && typeof value.g === 'string' && !!phenomenon(value.g) && count(value.p) && count(value.w) &&
    typeof value.f === 'string' && (value.l === undefined || typeof value.l === 'string') && typeof value.r === 'string' &&
    strings(value.co) && typeof value.c === 'string' && Array.isArray(value.x) && value.x.length === 4 && value.x.every(count);
}

/** Strict: a damaged history is rejected as a whole, never half-imported. */
export function parseStudyHistory(value: unknown): StudyHistory {
  const fail = () => { throw new Error('История изучения повреждена или имеет неверный формат.'); };
  if (!isRecord(value) || value.version !== STUDY_HISTORY_VERSION || !count(value.since) || !isRecord(value.tables)) return fail();
  const tables = value.tables as StudyHistory['tables'];
  if (!(['fp', 'lemma', 'ctx', 'word'] as const).every(name => strings(tables[name]) && new Set(tables[name]).size === tables[name].length)) return fail();
  if (!isRecord(value.bins) || !Object.values(value.bins).every(days => isRecord(days) &&
    Object.entries(days).every(([key, bin]) => binKeyPattern.test(key) && isBin(bin, tables)))) return fail();
  if (!Array.isArray(value.recent) || value.recent.length > CORRECTION_WINDOW || !value.recent.every(event => isRecord(event) &&
    typeof event.id === 'string' && typeof event.lang === 'string' && count(event.t) && count(event.fp) &&
    (event.fp as number) < tables.fp.length && typeof event.v === 'string' && Array.isArray(event.items) && event.items.every(isItem) &&
    (event.p === undefined || event.p === 'restored' || event.p === 'revised'))) return fail();
  if (new Set((value.recent as RecentEvent[]).map(event => event.id)).size !== value.recent.length) return fail();
  if (!isRecord(value.ever) || !Object.values(value.ever).every(list => indexes(list, tables.word.length))) return fail();
  const migration = value.migration;
  if (migration !== undefined && !(isRecord(migration) && count(migration.at) && count(migration.events) &&
    count(migration.restored) && count(migration.countsOnly) && count(migration.attempts) &&
    (migration.first === undefined || count(migration.first)))) return fail();
  return JSON.parse(JSON.stringify(value)) as StudyHistory;
}
