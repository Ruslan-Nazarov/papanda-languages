import { isLanguageActive } from '../constants/languages';
import type { Sentence } from '../models/types';
import type { PersistedProgress } from '../store/progressTypes';
import { fingerprintHash, type StudyHistory } from '../store/studyHistory';
import { snapshotSentenceAnalysis, type SentenceAnalysis as StudyEvent } from '../utils/sentenceStatistics';
import { sentenceFingerprint } from '../utils/sentenceValidation';
import { analyzeSentence } from './sentenceAnalysis';
import type { SentenceTask } from './sentenceCurriculum';
import { grammarGoals, grammarOccurrences, type GrammarGoalId, type RecentGrammarContexts } from './sentenceGrammarGoals';

export type SentencePlanningHistory = Pick<PersistedProgress, 'sentenceAnalyses' | 'studiedSentences' | 'generatedSentences'> & {
  sentences: readonly Sentence[];
  /** UI-01E3 (S11): the long-term, self-sufficient history of UI-01E2. Optional: without it the plan is the ENG-02C one. */
  studyHistory?: StudyHistory;
};

/** Part of the generation request key: a change of planning rules never reuses an older pending batch. */
export const ADAPTIVE_PLAN_VERSION = 'e3-1';

export interface GoalHistory {
  encounters: number;
  occurrences: number;
  contexts: Set<string>;
  simpleContexts: Set<string>;
  lemmas: Map<string, number>;
  frames: Map<string, number>;
  lastSeen: number;
  possessiveCaseSeen: boolean;
  /** Where the evidence came from: surviving cards (ENG-02C) and/or the long-term history (E2). */
  source: 'cards' | 'history';
}

const languageMatches = (language: string) => isLanguageActive(language, ['kz']);
const fingerprint = (sentence: Pick<Sentence, 'sentence'>) => sentenceFingerprint('Қазақша', sentence.sentence);
const labelsKey = (labels: StudyEvent['labels']) =>
  JSON.stringify(labels.map(({ label, count, examples }) => [label, count, examples]).sort());
const cardEvidence = new WeakMap<Sentence, ReturnType<typeof grammarOccurrences>>();

function occurrences(card: Sentence) {
  const cached = cardEvidence.get(card);
  if (cached) return cached;
  const result = grammarOccurrences(analyzeSentence({ sentence: card.sentence, taskId: card.id }, card));
  cardEvidence.set(card, result);
  return result;
}

const circumstantial = new Set(['Circumstance', 'Adverbial']);
const inGoalRole = (id: GrammarGoalId, role: string) =>
  role === grammarGoals[id].role || (grammarGoals[id].role === 'Circumstance' && circumstantial.has(role));

/**
 * S11: the long-term history keeps, per phenomenon and day/month, occurrences by
 * syntactic function, distinct context signatures (function | simple/complex |
 * predicate lemma), lemmas, co-expressed categories and the last time. It no
 * longer needs the card: the same goals are read from it after the card and
 * its analysis left their windows. Only occurrences in the goal's own function
 * count; frames for the "other context" check still come from surviving cards.
 */
function longTermGoals(study: StudyHistory | undefined) {
  const goals = new Map<GrammarGoalId, GoalHistory>();
  const days = study?.bins.kz;
  if (!study || !days) return goals;
  for (const bin of Object.values(days)) {
    for (const id of Object.keys(grammarGoals) as GrammarGoalId[]) {
      const item = bin.g[id];
      if (!item) continue;
      const occurrences = Object.entries(item.r).reduce((sum, [role, count]) => sum + (inGoalRole(id, role) ? count : 0), 0);
      if (occurrences <= 0) continue;
      const row = goals.get(id) ?? {
        encounters: 0, occurrences: 0, contexts: new Set<string>(), simpleContexts: new Set<string>(),
        lemmas: new Map<string, number>(), frames: new Map<string, number>(), lastSeen: -Infinity, possessiveCaseSeen: false,
        source: 'history' as const,
      };
      // Encounters are kept per phenomenon, not per function: never more than the occurrences in the function.
      row.encounters += Math.min(item.e, occurrences);
      row.occurrences += occurrences;
      for (const index of item.c) {
        const context = study.tables.ctx[index];
        const [role, shape] = context?.split('|') ?? [];
        if (!context || !inGoalRole(id, role)) continue;
        row.contexts.add(context);
        if (shape === 'simple') row.simpleContexts.add(context);
      }
      for (const index of item.l) {
        const lemma = study.tables.lemma[index];
        if (lemma) row.lemmas.set(lemma, Math.max(item.t, row.lemmas.get(lemma) ?? -Infinity));
      }
      row.lastSeen = Math.max(row.lastSeen, item.t);
      row.possessiveCaseSeen ||= Object.keys(item.m).some(key => key.split('+').includes('possession'));
      goals.set(id, row);
    }
  }
  return goals;
}

export function summarizeGrammarHistory(history: SentencePlanningHistory) {
  const longTerm = longTermGoals(history.studyHistory);
  const goals = new Map<GrammarGoalId, GoalHistory>();
  const completed = new Set<string>();
  const waiting = new Map<GrammarGoalId, Set<string>>();
  const events = history.sentenceAnalyses.filter(event => languageMatches(event.language));
  if (!events.length && !longTerm.size) return { goals, waiting };
  const texts = new Set(events.map(event => event.sentence));
  const byText = new Map<string, Sentence[]>();
  for (const card of history.sentences) {
    if (!texts.has(card.sentence) || !languageMatches(card.language)) continue;
    const cards = byText.get(card.sentence) ?? [];
    cards.push(card);
    byText.set(card.sentence, cards);
  }
  const seenEvents = new Set<string>();
  for (const event of events) {
    if (seenEvents.has(event.id)) continue;
    seenEvents.add(event.id);
    completed.add(fingerprint(event));
    const time = Date.parse(event.createdAt);
    if (!Number.isFinite(time)) continue;
    const matches = byText.get(event.sentence);
    // Old snapshots preserve labels, counts and up to three surface examples, but
    // no roles, token boundaries or lemma. Require one matching surviving card.
    const card = matches?.length === 1 ? matches[0] : undefined;
    if (!card || labelsKey(snapshotSentenceAnalysis(card, event.id, time).labels) !== labelsKey(event.labels)) continue;
    const key = fingerprint(card);
    const simple = new Set(card.words.filter(word => word.role === 'Predicate').map(word => word.clauseIndex)).size <= 1;
    const encountered = new Set<GrammarGoalId>();
    for (const occurrence of occurrences(card)) {
      const { id, lemma, frame, possessiveCase } = occurrence;
      const row = goals.get(id) ?? {
        encounters: 0, occurrences: 0, contexts: new Set<string>(), simpleContexts: new Set<string>(),
        lemmas: new Map<string, number>(), frames: new Map<string, number>(), lastSeen: -Infinity, possessiveCaseSeen: false,
        source: 'cards' as const,
      };
      if (!encountered.has(id)) row.encounters++;
      encountered.add(id);
      row.occurrences++;
      row.contexts.add(key);
      if (simple && !possessiveCase) row.simpleContexts.add(key);
      row.lemmas.set(lemma, Math.max(time, row.lemmas.get(lemma) ?? -Infinity));
      if (frame) row.frames.set(frame, Math.max(time, row.frames.get(frame) ?? -Infinity));
      row.lastSeen = Math.max(row.lastSeen, time);
      row.possessiveCaseSeen ||= possessiveCase;
      goals.set(id, row);
    }
  }
  // The long-term history is a superset of the surviving cards (E2 migrated them with the same
  // single-card criterion), so its counts replace theirs; card frames and exact lemma times are kept.
  for (const [id, row] of longTerm) {
    const cards = goals.get(id);
    if (cards) {
      for (const [frame, time] of cards.frames) row.frames.set(frame, time);
      for (const [lemma, time] of cards.lemmas) row.lemmas.set(lemma, Math.max(time, row.lemmas.get(lemma) ?? -Infinity));
      row.lastSeen = Math.max(row.lastSeen, cards.lastSeen);
      row.possessiveCaseSeen ||= cards.possessiveCaseSeen;
    }
    goals.set(id, row);
  }
  const studiedLongTerm = (card: Sentence) => {
    const study = history.studyHistory;
    if (!study) return false;
    const index = study.tables.fp.indexOf(fingerprintHash('kz', card.sentence));
    return index >= 0 && Object.values(study.bins.kz ?? {}).some(bin => bin.s[String(index)]);
  };
  const queued = new Set<string>();
  if (goals.size) for (const card of history.generatedSentences) {
    if (card.source !== 'generated' || !languageMatches(card.language)) continue;
    const key = fingerprint(card);
    if (queued.has(key) || completed.has(key) || studiedLongTerm(card) || history.studiedSentences[key] ||
      history.studiedSentences[sentenceFingerprint(card.language, card.sentence)]) continue;
    queued.add(key);
    for (const { id, lemma } of occurrences(card)) {
      const lemmas = waiting.get(id) ?? new Set<string>();
      lemmas.add(lemma);
      waiting.set(id, lemmas);
    }
  }
  return { goals, waiting };
}

const spatial: GrammarGoalId[] = ['locative', 'dative', 'ablative'];
function compatibleGoals(task: SentenceTask): GrammarGoalId[] {
  switch (task.focus) {
    case 'object': return ['accusative'];
    case 'circumstance': return spatial;
    case 'negative': return ['negation'];
    case 'reading': return ['locative'];
    case 'attribute': return task.tense === 'continuous' ? ['actualPresent'] : [];
    case 'question': return task.tense === 'past' ? ['definitePast'] : task.tense === 'present' ? ['presentFuture'] : [];
    case 'complex': return [...spatial, 'accusative',
      ...(task.tense === 'past' ? ['definitePast'] as const : []),
      ...(task.tense === 'continuous' ? ['actualPresent'] as const : [])];
    default: return [];
  }
}

interface AdaptivePlan {
  tasks: SentenceTask[];
  recent: Map<string, RecentGrammarContexts>;
}

export function adaptSentenceBatch(base: SentenceTask[], evidence?: ReturnType<typeof summarizeGrammarHistory>,
  reserved: ReadonlySet<GrammarGoalId> = new Set()): AdaptivePlan {
  const recent = new Map<string, RecentGrammarContexts>();
  if (!evidence?.goals.size) return { tasks: base, recent };
  const { goals, waiting } = evidence;
  const assigned = new Set<GrammarGoalId>();
  let preferReview = true;
  const tasks = base.map<SentenceTask>(task => {
    const candidates = compatibleGoals(task).filter(id => !assigned.has(id) && !waiting.has(id) && !reserved.has(id));
    const reviews = candidates.filter(id => goals.has(id)).sort((a, b) =>
      goals.get(a)!.lastSeen - goals.get(b)!.lastSeen || goals.get(a)!.contexts.size - goals.get(b)!.contexts.size);
    const unseen = candidates.find(id => !goals.has(id));
    const id = preferReview ? reviews[0] ?? unseen : unseen ?? reviews[0];
    if (!id) return task;
    assigned.add(id);
    const history = goals.get(id);
    preferReview = !history;
    const variant = task.focus === 'complex' && (spatial.includes(id) || id === 'accusative') &&
      history && history.simpleContexts.size >= 2 && !history.possessiveCaseSeen ? 'possessive-case' : undefined;
    if (history) {
      const latest = (values: Map<string, number>) =>
        new Set([...values].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([value]) => value));
      recent.set(task.id, { lemmas: latest(history.lemmas), frames: latest(history.frames) });
    }
    return { ...task, grammarTarget: {
      id, instruction: grammarGoals[id].instruction, ...(variant ? { variant } : {}), ...(history ? { varyContext: true } : {}),
    } };
  });
  return { tasks, recent };
}
