import { PHENOMENA, type Phenomenon } from './grammarRegistry';
import { grammarGoals, type GrammarGoalId } from './sentenceGrammarGoals';

/**
 * S11: registry of the phenomena of `kz-2` as generation goals. A phenomenon
 * is a goal only when it has a rule of the local base, a task of the existing
 * programme it fits, a check of the card's annotation against the local
 * reading (grammarOccurrences) and a test. Everything else is listed with the
 * reason, never silently dropped.
 */
export type GoalSupport =
  | { status: 'goal'; tasks: string; basis: string }
  | { status: 'variant'; reason: string }
  | { status: 'unsupported'; reason: string };

const TASKS: Record<GrammarGoalId, string> = {
  definitePast: 'вопрос и сложное предложение в прошедшем времени',
  actualPresent: 'признак и сложное предложение в длящемся времени',
  negation: 'отрицательное предложение',
  accusative: 'дополнение, сложное предложение',
  dative: 'обстоятельство, сложное предложение',
  locative: 'обстоятельство, чтение, сложное предложение',
  ablative: 'обстоятельство, сложное предложение',
  presentFuture: 'вопрос в настоящем времени (добавлено в E3)',
};

const ZERO = 'Нулевой показатель: в карточке нечего проверить как выполненную цель.';
const NO_TASK = 'Нет задания штатной программы, где форма была бы целью без изменения принятых серий и тренировки.';
const AGREEMENT = 'Личное окончание согласуется с подлежащим и проверяется в составе времени сказуемого.';
const COMPONENT = 'Компонент конструкции собственно-настоящего времени; цель задаётся конструкцией целиком.';

const REASONS: Record<string, GoalSupport> = {
  poss3: { status: 'variant', reason: 'Используется как вариант «принадлежность и падеж в одном слове» для пространственных падежей и винительного.' },
  nominative: { status: 'unsupported', reason: ZERO },
  personPresent: { status: 'unsupported', reason: AGREEMENT },
  personOther: { status: 'unsupported', reason: AGREEMENT },
  personPast: { status: 'unsupported', reason: AGREEMENT },
  converbP: { status: 'unsupported', reason: COMPONENT },
  converbA: { status: 'unsupported', reason: COMPONENT },
};

export function goalSupport(item: Phenomenon): GoalSupport {
  if (item.id in grammarGoals) {
    const id = item.id as GrammarGoalId;
    return { status: 'goal', tasks: TASKS[id], basis: 'Правило локальной базы; совпадение разметки карточки с локальным чтением до AUDIT; положительный AUDIT.' };
  }
  return REASONS[item.id] ?? { status: 'unsupported', reason: NO_TASK };
}

export const GOAL_REGISTRY = PHENOMENA.map(item => ({ ...item, support: goalSupport(item) }));

export type GoalEvidence = ReturnType<typeof import('./sentenceAdaptivePlan').summarizeGrammarHistory>;

export interface GoalState {
  id: GrammarGoalId;
  state: 'waiting' | 'review' | 'new';
  encounters: number;
  contexts: number;
  lastSeen?: number;
  /** Lemmas the next target avoids (the two latest). */
  avoid: string[];
  waitingLemmas: string[];
  /** The combined "possessive + case" form may be asked in a complex sentence. */
  harder: boolean;
}

const SPATIAL_OR_OBJECT: GrammarGoalId[] = ['locative', 'dative', 'ablative', 'accusative'];

/** What the existing planner will do with each goal, read from the same evidence (no other rules). */
export function goalStates(evidence: GoalEvidence): GoalState[] {
  return (Object.keys(grammarGoals) as GrammarGoalId[]).map(id => {
    const row = evidence.goals.get(id);
    const waiting = evidence.waiting.get(id);
    const avoid = row ? [...row.lemmas].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([lemma]) => lemma) : [];
    return {
      id, state: waiting ? 'waiting' : row ? 'review' : 'new',
      encounters: row?.encounters ?? 0, contexts: row?.contexts.size ?? 0,
      ...(row && Number.isFinite(row.lastSeen) ? { lastSeen: row.lastSeen } : {}),
      avoid, waitingLemmas: waiting ? [...waiting] : [],
      harder: !!row && SPATIAL_OR_OBJECT.includes(id) && row.simpleContexts.size >= 2 && !row.possessiveCaseSeen,
    };
  });
}
