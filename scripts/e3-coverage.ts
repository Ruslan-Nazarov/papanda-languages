// UI-01E3: the generation goal registry over the seed cards. For every phenomenon of `kz-2`: its goal status, how many
// seed cards confirm it with the E2 projection (any function) and, for goals, with the planner check in the goal function.
// This is a consistency check of the local base and annotations, not a scientific verification.
import seed from '../src/data/sentences.json';
import type { Sentence } from '../src/models/types';
import { GOAL_REGISTRY } from '../src/services/grammarGoalRegistry';
import { analyzeSentence } from '../src/services/sentenceAnalysis';
import { grammarOccurrences } from '../src/services/sentenceGrammarGoals';
import { observeSentence } from '../src/services/studyObservation';

const cards = (seed as Sentence[]).filter(card => card.language === 'Қазақша');
const observed = new Map<string, Set<string>>();
const roles = new Map<string, Map<string, number>>();
const goals = new Map<string, Set<string>>();
for (const card of cards) {
  for (const item of observeSentence(card).items) {
    (observed.get(item.g) ?? observed.set(item.g, new Set()).get(item.g)!).add(card.id);
    const row = roles.get(item.g) ?? roles.set(item.g, new Map()).get(item.g)!;
    row.set(item.r, (row.get(item.r) ?? 0) + 1);
  }
  for (const item of grammarOccurrences(analyzeSentence({ taskId: card.id, sentence: card.sentence }, card))) {
    (goals.get(item.id) ?? goals.set(item.id, new Set()).get(item.id)!).add(card.id);
  }
}
console.log(`Seed Kazakh cards: ${cards.length}. Registry: ${GOAL_REGISTRY.length} phenomena.`);
console.log('id | status | cards (E2 projection) | functions | cards (goal check)');
for (const item of GOAL_REGISTRY) {
  const functions = [...(roles.get(item.id) ?? [])].map(([role, count]) => `${role}:${count}`).join(' ') || '-';
  console.log([item.id, item.support.status, observed.get(item.id)?.size ?? 0, functions,
    item.support.status === 'goal' ? goals.get(item.id)?.size ?? 0 : '-'].join(' | '));
}
const counts = GOAL_REGISTRY.reduce<Record<string, number>>((sum, item) => ({ ...sum, [item.support.status]: (sum[item.support.status] ?? 0) + 1 }), {});
console.log('Totals:', JSON.stringify(counts));
