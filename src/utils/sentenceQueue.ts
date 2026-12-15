import type { Sentence } from '../models/types';
import { computeSentenceGroups } from './sentenceGroups';
import { countSentenceWords, SHORT_SENTENCE_MAX_WORDS } from './sentences';

/** Remembers a random sort key per sentence id so the queue order is random but stable. */
export interface QueueOrder { keys: Map<string, number>; batch: number }
export const createQueueOrder = (): QueueOrder => ({ keys: new Map(), batch: 0 });

const CACHE_KEY_OFFSET = 1000;

/** Fresh AI cards are prioritized first, while cached AI cards and manual cards remain available; seeds are the fallback. */
export function trainerPool(sentences: Sentence[], sessionStart: number) {
  const standalone = sentences.filter(sentence => sentence.chainStep === undefined);
  const generated = standalone.filter(sentence => sentence.source === 'generated');
  const session = generated.filter(sentence => (sentence.createdAt ?? 0) >= sessionStart);
  const cached = generated.filter(sentence => (sentence.createdAt ?? 0) < sessionStart);
  const active = [...session, ...cached];
  const seeds = standalone.filter(sentence => sentence.source === 'seed' || sentence.source === undefined);
  const pool = active.length
    ? [...active, ...standalone.filter(sentence => sentence.source === 'manual')]
    : standalone.filter(sentence => sentence.source !== 'generated');
  return { generated, session, pool, reserve: active.length ? seeds : [], showingGenerated: active.length > 0 };
}

/**
 * Cards for the main trainer: stand-alone sentences only (members of a growing
 * series belong to the Workshop task), in random order. Ids seen for the first
 * time get a key above every earlier one, so late arrivals are appended after
 * the cards already queued — the card on screen never moves under the learner.
 * When `sessionStart` is provided, fresh session cards sort ahead of older cached cards.
 */
export function selectTrainerQueue(pool: Sentence[], order: QueueOrder, random: () => number = Math.random, sessionStart?: number): Sentence[] {
  const cards = pool.filter(sentence => sentence.chainStep === undefined);
  if (cards.some(sentence => !order.keys.has(sentence.id))) {
    const base = ++order.batch;
    for (const sentence of cards) {
      if (!order.keys.has(sentence.id)) {
        const isCached = sessionStart !== undefined && (sentence.createdAt ?? 0) < sessionStart;
        order.keys.set(sentence.id, (isCached ? base + CACHE_KEY_OFFSET : base) + random() * 0.99);
      }
    }
  }
  return [...cards].sort((a, b) => order.keys.get(a.id)! - order.keys.get(b.id)!);
}

function workoutOrder(queue: Sentence[], offset: number, seenIds?: ReadonlySet<string>): Sentence[] {
  if (seenIds?.size) {
    const unseen = queue.filter(sentence => !seenIds.has(sentence.id));
    if (unseen.length > 0 && unseen.length < queue.length) {
      return [...unseen, ...queue.filter(sentence => seenIds.has(sentence.id))];
    }
  }
  if (!queue.length) return queue;
  const start = ((offset % queue.length) + queue.length) % queue.length;
  return [...queue.slice(start), ...queue.slice(0, start)];
}

type WorkoutProfile = 'complex' | 'short' | 'expanded';
const workoutProfile = (sentence: Sentence): WorkoutProfile => {
  const predicates = computeSentenceGroups(sentence.words).filter(group => group.role === 'Predicate');
  if (predicates.length > 1) return 'complex';
  return countSentenceWords(sentence.sentence) <= SHORT_SENTENCE_MAX_WORDS ? 'short' : 'expanded';
};

interface WorkoutSelection {
  reserve?: Sentence[];
  lockedIds?: readonly string[] | null;
}

/** Keep started cards in place and reserve space for a mix of structures in the remaining slots. */
export function selectWorkoutBatch(queue: Sentence[], count: number, offset = 0, seenIds?: ReadonlySet<string>,
  { reserve = [], lockedIds }: WorkoutSelection = {}): Sentence[] {
  if (count <= 0) return [];
  const ordered = [...workoutOrder(queue, offset, seenIds), ...workoutOrder(reserve, offset, seenIds)];
  const byId = new Map(ordered.map(sentence => [sentence.id, sentence]));
  const locked = (lockedIds ?? []).flatMap(id => byId.get(id) ?? []).slice(0, count);
  if (locked.length === count) return locked;

  const selected = new Set(locked.map(sentence => sentence.id));
  const candidates = ordered.filter(sentence => !selected.has(sentence.id));
  if (count > 1 && candidates.length) {
    const groups: Record<WorkoutProfile, Sentence[]> = { complex: [], short: [], expanded: [] };
    // Use an unseen reserve card before repeating the only regular card of a needed type.
    const preferred = seenIds?.size
      ? [...candidates.filter(sentence => !seenIds.has(sentence.id)), ...candidates.filter(sentence => seenIds.has(sentence.id))]
      : candidates;
    for (const sentence of preferred) groups[workoutProfile(sentence)].push(sentence);

    const shortQuota = Math.max(1, Math.floor(count / 5));
    const complexQuota = count >= 5 ? Math.max(1, Math.ceil(count * 0.3)) : 1;
    const expandedQuota = Math.max(1, count - complexQuota - shortQuota);
    const targets: Record<WorkoutProfile, number> = { complex: complexQuota, short: shortQuota, expanded: expandedQuota };
    const reserveIds = new Set(reserve.map(sentence => sentence.id));
    if (groups.short.length > 1) {
      groups.short.sort((a, b) => {
        const aSeen = seenIds?.has(a.id) ? 1 : 0;
        const bSeen = seenIds?.has(b.id) ? 1 : 0;
        if (aSeen !== bSeen) return aSeen - bSeen;
        const aReserve = reserveIds.has(a.id) ? 1 : 0;
        const bReserve = reserveIds.has(b.id) ? 1 : 0;
        if (aReserve !== bReserve) return aReserve - bReserve;
        const aTiny = countSentenceWords(a.sentence) <= 3 ? 1 : 0;
        const bTiny = countSentenceWords(b.sentence) <= 3 ? 1 : 0;
        return aTiny - bTiny;
      });
    }
    for (const sentence of locked) targets[workoutProfile(sentence)]--;
    for (const profile of ['complex', 'expanded', 'short'] as const) {
      const missing = Math.min(targets[profile], count - selected.size);
      if (missing <= 0) continue;
      for (const sentence of groups[profile].slice(0, missing)) selected.add(sentence.id);
    }
  }
  for (const sentence of candidates) {
    if (selected.size >= count) break;
    selected.add(sentence.id);
  }
  return [...locked, ...candidates.filter(sentence => selected.has(sentence.id))];
}

/**
 * Keeps the newest `max` generated sentences. A series whose first step was cut
 * off can no longer be played (and is hidden from the trainer), so its leftover
 * steps are dropped instead of occupying the cache.
 */
export function trimGeneratedCache(list: Sentence[], max: number): Sentence[] {
  const kept = list.slice(-max);
  const rootBatches = new Set(kept.filter(item => item.chainStep === 0 && item.generationBatchId).map(item => item.generationBatchId));
  return kept.filter(item => item.chainStep === undefined || !item.generationBatchId || rootBatches.has(item.generationBatchId));
}
