import type { SyntaxRole } from '../models/types';
import { readingParts, type SentenceAnalysis } from './sentenceAnalysis';

// Stable IDs from the existing grammar. Scope here is the exercise, not the full rule.
export const grammarGoals = {
  definitePast: { role: 'Predicate', instruction: 'Use definite past in a finite predicate.' },
  actualPresent: { role: 'Predicate', instruction: 'Use one ongoing-action predicate with a converb and an auxiliary.' },
  negation: { role: 'Predicate', instruction: 'Use a verbal negation suffix to negate the predicate.' },
  accusative: { role: 'Object', instruction: 'Use a marked accusative as a direct object.' },
  dative: { role: 'Circumstance', instruction: 'Use dative marking to express direction toward a place.' },
  locative: { role: 'Circumstance', instruction: 'Use locative marking to express the location of the action.' },
  ablative: { role: 'Circumstance', instruction: 'Use ablative marking to express movement from a place.' },
  // UI-01E3: the eighth goal, confirmed by the same check on the seed cards (docs/ui-01/E3/COVERAGE.md).
  presentFuture: { role: 'Predicate', instruction: 'Use the present-future tense with its personal ending in the finite predicate.' },
} satisfies Record<string, { role: SyntaxRole; instruction: string }>;

export type GrammarGoalId = keyof typeof grammarGoals;
export interface GrammarTarget {
  id: GrammarGoalId;
  instruction: string;
  variant?: 'possessive-case';
  varyContext?: true;
}

type Reading = SentenceAnalysis['elements'][number]['readings'][number];
const canonical = (text: string) => text.normalize('NFC').replace(/[’‘]/gu, "'").toLowerCase();
const segmentation = (parts?: string[]) => (parts ?? []).filter(Boolean).map(canonical).join('|');

export function matchesAnnotation(analysis: SentenceAnalysis, reading: Reading) {
  if (reading.phase === 'surface') return false;
  const clause = analysis.elements[reading.first].normalized?.clauseIndex;
  return reading.words.every((_, offset) => {
    const index = reading.first + offset;
    const { annotation, normalized } = analysis.elements[index];
    if (!annotation || !normalized || annotation.role !== normalized.role ||
      annotation.clauseIndex !== clause || normalized.clauseIndex !== clause) return false;
    const parts = segmentation(readingParts(reading, index));
    return parts === segmentation(annotation.parts) && parts === segmentation(normalized.parts) &&
      (offset !== 0 || !reading.lemma || [annotation.dictionary_form, normalized.dictionary_form].every(
        lemma => !lemma || canonical(lemma) === canonical(reading.lemma!)));
  });
}

const carries = (reading: Reading, id: GrammarGoalId) => reading.constructionId === id ||
  (reading.words.length === 1 && reading.words[0].some(part => part.text && part.ruleId === id));

interface GrammarOccurrence {
  id: GrammarGoalId;
  lemma: string;
  first: number;
  frame: string;
  possessiveCase: boolean;
}

export interface RecentGrammarContexts {
  lemmas: ReadonlySet<string>;
  frames: ReadonlySet<string>;
}

function contextFrame(analysis: SentenceAnalysis, first: number, width: number, role: SyntaxRole) {
  const clause = analysis.elements[first].normalized?.clauseIndex;
  const anchors = analysis.elements.flatMap((element, i) => {
    const word = element.normalized;
    if (!word || word.clauseIndex !== clause || (i >= first && i < first + width)) return [];
    if (word.role === 'Subject' || word.role === 'Object' || word.role === 'Predicate' ||
      (role === 'Predicate' && (word.role === 'Circumstance' || word.role === 'Adverbial'))) {
      return [JSON.stringify([word.role, canonical(word.dictionary_form || element.text)])];
    }
    return [];
  });
  return [...new Set(anchors)].sort().join('|');
}

/** Count positions, not the number of candidate readings of each position. */
export function grammarOccurrences(analysis?: SentenceAnalysis): GrammarOccurrence[] {
  if (!analysis || analysis.findings.some(finding => finding.kind === 'violation')) return [];
  const occurrences: GrammarOccurrence[] = [];
  for (const [first, element] of analysis.elements.entries()) {
    const matches = element.readings.filter(r => r.first === first && matchesAnnotation(analysis, r));
    for (const id of Object.keys(grammarGoals) as GrammarGoalId[]) {
      const role = grammarGoals[id].role;
      if (element.normalized?.role !== role && !(role === 'Circumstance' && element.normalized?.role === 'Adverbial')) continue;
      const width = id === 'actualPresent' ? 2 : 1;
      if (width === 2 && analysis.elements[first + 1]?.normalized?.role !== role) continue;
      const alternatives = matches.filter(reading => reading.words.length === width);
      if (!alternatives.length || !alternatives.every(reading => carries(reading, id))) continue;
      // ENG-02B's adjacent constructions carry segments but no lemma. Resolve
      // their head from the corresponding contextual single-word reading.
      const lexical = width === 1 ? alternatives : matches.filter(reading => reading.words.length === 1 &&
        alternatives.some(other => reading.ruleId === other.words[0].at(-1)?.ruleId));
      const lemmas = new Set(lexical.map(reading => reading.lemma && canonical(reading.lemma)));
      const [lemma] = lemmas;
      if (!lemma || lemmas.size !== 1) continue;
      occurrences.push({ id, first, lemma, frame: contextFrame(analysis, first, width, role),
        possessiveCase: alternatives.every(reading => reading.words[0].some(part => part.text && part.ruleId === 'poss3')) });
    }
  }
  return occurrences;
}

export function grammarTargetIssue(target: GrammarTarget, occurrences: GrammarOccurrence[],
  recent: RecentGrammarContexts | undefined, inherited: GrammarOccurrence[] = []) {
  const matches = occurrences.filter(item => item.id === target.id);
  if (!matches.length) return `цель ${target.id}: форма и её роль не подтверждены разметкой и локальным чтением.`;
  const suitable = target.variant === 'possessive-case' ? matches.filter(item => item.possessiveCase) : matches;
  if (!suitable.length) return `цель ${target.id}: нужен показатель принадлежности 3-го лица в той же словоформе.`;
  const existing = inherited.filter(item => item.id === target.id);
  const added = suitable.filter(item => {
    const index = existing.findIndex(other => other.lemma === item.lemma && other.possessiveCase === item.possessiveCase);
    if (index < 0) return true;
    existing.splice(index, 1);
    return false;
  });
  if (!added.length) return `цель ${target.id}: реализуйте её в добавленной детали связанной серии.`;
  if (recent && !added.some(item => !recent.lemmas.has(item.lemma) && !recent.frames.has(item.frame))) {
    return `цель ${target.id}: выберите другую лексему и измените состав участников или действие в целевой части.`;
  }
}
