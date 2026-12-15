import { SHORT_SENTENCE_MAX_WORDS } from '../utils/sentences';
import type { GrammarTarget } from './sentenceGrammarGoals';

/** Method contract: book/preface.md and book/standart/chapters 1–7.
 * Structure, not vocabulary mastery, determines the exercise.
 * This is a batch composition policy, not a claim about learner proficiency.
 */
export type SentenceFocus = 'core' | 'attribute' | 'object' | 'circumstance' | 'negative' | 'reading' | 'question' | 'complex' | 'usage';
export type TensePreference = 'present' | 'past' | 'continuous' | 'future' | 'general';

const GOALS: Record<SentenceFocus, string> = {
  core: 'Найдите сказуемое: что происходит? Затем определите, с кем или с чем это происходит.',
  attribute: 'Найдите сказуемое и подлежащее, затем признак предмета и маркер этого признака.',
  object: 'От сказуемого перейдите к подлежащему и определите, на что направлено действие.',
  circumstance: 'Найдите основу предложения, затем определите обстоятельства действия и их маркеры.',
  negative: 'Найдите всё сказуемое и определите, какими средствами выражено отрицание.',
  reading: 'Прочитайте предложение целиком. Найдите его основу по порядку слов и грамматическим маркерам.',
  question: 'Найдите сказуемое и подлежащее; определите, что делает предложение вопросом.',
  complex: 'Найдите грамматические основы и смысловую связь между ними.',
  usage: 'Прочитайте предложение целиком. Найдите сказуемое и определите, какую роль играет выбранное слово или выражение.',
};

export interface SentenceTask {
  id: string;
  focus: SentenceFocus;
  goal: string;
  tense?: TensePreference;
  wordCount?: { min?: number; max?: number };
  /** Authentic corpus sentences can have any clause count or punctuation. */
  allowAnyStructure?: boolean;
  /** Related sentences remain complete utterances; each step adds one detail. */
  develops?: string;
  /** Optional generation input. This is never part of a stored card or model response. */
  grammarTarget?: GrammarTarget;
}

export type SentenceBatchMode = 'independent' | 'development';

export interface SentenceDraft { taskId: string; sentence: string }

const TENSE_SEQUENCE: TensePreference[] = ['present', 'continuous', 'past', 'present', 'past', 'present', 'future', 'general'];
const DEVELOPMENT_FOCUSES: SentenceFocus[] = ['core', 'attribute', 'object', 'circumstance', 'negative', 'reading', 'question', 'complex'];
// Three complex bases per ten tasks match the trainer's 30% complex quota, with two in the first five.
const TRAINER_FOCUSES: SentenceFocus[] = ['core', 'attribute', 'complex', 'object', 'complex', 'negative', 'complex', 'reading', 'question', 'circumstance'];
// Italian spells articles and prepositions as separate words, so equal word floors yield a shallower construction than in Kazakh.
const LANGUAGE_MIN_WORDS: Record<string, { core?: number; reading?: number }> = { it: { core: 4, reading: 5 } };

export const planSentenceBatch = (count: number, targeted = false, mode: SentenceBatchMode = 'independent', code?: string): SentenceTask[] => {
  const isTrainerBatch = mode === 'independent' && !targeted && count >= 5;
  const sequence = isTrainerBatch ? TRAINER_FOCUSES : DEVELOPMENT_FOCUSES;
  const isDevelopment = mode === 'development' && count >= 4 && !targeted;
  const minimums = code ? LANGUAGE_MIN_WORDS[code] : undefined;
  return Array.from({ length: count }, (_, i) => {
    const focus = targeted && i === 0 ? 'usage' : sequence[i % sequence.length];
    const develops = isDevelopment && i > 0 && i < 4 ? `task-${i}` : undefined;
    const tense = isDevelopment && i < 4 ? 'present' : TENSE_SEQUENCE[i % TENSE_SEQUENCE.length];
    let wordCount: SentenceTask['wordCount'];
    if (isTrainerBatch) {
      if (focus === 'core') wordCount = minimums?.core
        ? { min: minimums.core, max: SHORT_SENTENCE_MAX_WORDS }
        : { max: SHORT_SENTENCE_MAX_WORDS };
      else if (focus === 'reading') wordCount = { min: minimums?.reading ?? 4, max: SHORT_SENTENCE_MAX_WORDS };
      else if (focus === 'attribute' || focus === 'negative' || focus === 'question') wordCount = { min: SHORT_SENTENCE_MAX_WORDS };
      else if (focus === 'object' || focus === 'circumstance') wordCount = { min: SHORT_SENTENCE_MAX_WORDS + 1 };
      else if (focus === 'complex') wordCount = { min: SHORT_SENTENCE_MAX_WORDS + 2 };
    }
    return {
      id: `task-${i + 1}`,
      focus,
      goal: GOALS[focus],
      tense,
      ...(wordCount ? { wordCount } : {}),
      ...(develops ? { develops } : {}),
    };
  });
};

export const parseSentenceDrafts = (value: unknown, tasks: SentenceTask[]): SentenceDraft[] => {
  if (!Array.isArray(value)) return [];
  const ids = new Set(tasks.map(task => task.id));
  const seen = new Set<string>();
  const drafts: SentenceDraft[] = [];
  for (const item of value) {
    if (!item || typeof item.taskId !== 'string' || !ids.has(item.taskId) || seen.has(item.taskId) ||
      typeof item.sentence !== 'string' || !item.sentence.trim() || item.sentence.length > 600) continue;
    seen.add(item.taskId);
    drafts.push({ taskId: item.taskId, sentence: item.sentence.trim() });
  }
  return tasks.flatMap(task => drafts.filter(draft => draft.taskId === task.id));
};
