import { isLanguageActive } from '../constants/languages';
import type { Sentence, SyntaxRole } from '../models/types';
import { ANALYSIS_VERSION, analyzeSentence, type SentenceAnalysis } from './sentenceAnalysis';
import { matchesAnnotation } from './sentenceGrammarGoals';
import { GRAMMAR_REGISTRY_VERSION, phenomenon, type PhenomenonCategory } from './grammarRegistry';

/**
 * Compact, self-sufficient projection of one completed analysis (S03). It is
 * computed once, when the analysis is completed, from the card's own annotation
 * agreeing with the local grammar reading (the ENG-02C criterion). It never
 * guesses: a position with disagreeing readings is counted as uncertain, a
 * language without a local grammar base is "unsupported".
 */
// obs2 (UI-01E3): plural is recorded in the category «Число». Earlier records keep what they recorded.
export const OBSERVATION_VERSION = `obs2/a${ANALYSIS_VERSION}/${GRAMMAR_REGISTRY_VERSION}`;

/** Complexity as a vector of observed features, never one score:
 *  [affixes in the object, categories expressed on it, words in it, clauses in the sentence]. */
export type Complexity = [affixes: number, categories: number, words: number, clauses: number];

export interface ObservedItem {
  /** Phenomenon id from the registry. */
  g: string;
  /** First token position and width in words: one multi-word object is counted once. */
  p: number;
  w: number;
  /** Realised form. */
  f: string;
  /** Confirmed lemma, if any. */
  l?: string;
  /** Syntactic function of the object in the sentence. */
  r: SyntaxRole;
  /** Other categories actually expressed on the same object. */
  co: PhenomenonCategory[];
  /** Context signature v1: role | simple or complex sentence | predicate lemma of the clause. */
  c: string;
  x: Complexity;
}

export interface Observation {
  status: 'projected' | 'unsupported' | 'invalid';
  items: ObservedItem[];
  /** Positions with several disagreeing readings or only unconfirmed candidates. */
  uncertain: number;
  version: string;
}

type Reading = SentenceAnalysis['elements'][number]['readings'][number];
const canonical = (text: string) => text.normalize('NFC').replace(/[’‘]/gu, "'").toLowerCase();
const rulesOf = (parts: Reading['words'][number]) =>
  [...new Set(parts.map(part => part.ruleId).filter((id): id is string => !!id && !!phenomenon(id)))];
const affixes = (parts: Reading['words'][number]) => parts.filter(part => part.text && part.ruleId).length;
const agreement = (readings: Reading[], key: (reading: Reading) => string) =>
  readings.length > 0 && readings.every(reading => key(reading) === key(readings[0]));

export function observeSentence(sentence: Sentence): Observation {
  const base = { items: [], uncertain: 0, version: OBSERVATION_VERSION };
  if (!isLanguageActive(sentence.language, ['kz']) || !sentence.words.length) return { ...base, status: 'unsupported' };
  const analysis = analyzeSentence({ sentence: sentence.sentence, taskId: sentence.id }, sentence);
  if (analysis.findings.some(finding => finding.kind === 'violation')) return { ...base, status: 'invalid' };

  const words = sentence.words;
  const clauses = Math.max(1, new Set(words.filter(word => word.role === 'Predicate').map(word => word.clauseIndex ?? 0)).size);
  const predicate = (clause: number | undefined) => {
    const head = words.find(word => word.role === 'Predicate' && (word.clauseIndex ?? 0) === (clause ?? 0));
    return head ? canonical(head.dictionary_form || head.text) : '';
  };
  const context = (index: number) => [words[index].role, clauses > 1 ? 'complex' : 'simple',
    predicate(words[index].clauseIndex)].join('|');
  const items: ObservedItem[] = [];
  const taken = new Set<string>();
  const push = (item: ObservedItem) => {
    const key = item.g + ':' + item.p;
    if (taken.has(key)) return;
    taken.add(key);
    items.push(item);
  };
  const confirmedWord = new Map<number, Reading>();
  let uncertain = 0;

  for (const [i, element] of analysis.elements.entries()) {
    const own = element.readings.filter(reading => reading.first === i);
    const matches = own.filter(reading => matchesAnnotation(analysis, reading));
    const single = matches.filter(reading => reading.words.length === 1);
    if (agreement(single, reading => rulesOf(reading.words[0]).sort().join('+'))) confirmedWord.set(i, single[0]);
    else if (single.length > 1 || (!single.length && own.some(reading => reading.words.length === 1 && rulesOf(reading.words[0]).length))) {
      uncertain++;
    }
  }

  for (const [i, reading] of confirmedWord) {
    const rules = rulesOf(reading.words[0]);
    const categories = [...new Set(rules.map(id => phenomenon(id)!.category))];
    const lemmas = new Set(analysis.elements[i].readings
      .filter(other => other.first === i && other.words.length === 1 && matchesAnnotation(analysis, other))
      .map(other => other.lemma && canonical(other.lemma)));
    const [lemma] = lemmas;
    for (const id of rules) {
      const category = phenomenon(id)!.category;
      push({ g: id, p: i, w: 1, f: words[i].text, ...(lemma && lemmas.size === 1 ? { l: lemma } : {}), r: words[i].role,
        co: categories.filter(other => other !== category), c: context(i),
        x: [affixes(reading.words[0]), categories.length, 1, clauses] });
    }
  }

  for (const [i, element] of analysis.elements.entries()) {
    const constructions = element.readings.filter(reading => reading.first === i && reading.words.length > 1 &&
      reading.constructionId && phenomenon(reading.constructionId) && matchesAnnotation(analysis, reading));
    if (!agreement(constructions, reading => reading.constructionId!)) {
      if (constructions.length > 1) uncertain++;
      continue;
    }
    const [construction] = constructions;
    const width = construction.words.length;
    const parts = construction.words.flat();
    const categories = [...new Set(rulesOf(parts).map(id => phenomenon(id)!.category))];
    const head = confirmedWord.get(i)?.lemma;
    push({ g: construction.constructionId!, p: i, w: width,
      f: words.slice(i, i + width).map(word => word.text).join(' '), ...(head ? { l: canonical(head) } : {}),
      r: words[i].role, co: categories, c: context(i), x: [affixes(parts), categories.length, width, clauses] });
    // Components of a confirmed construction are observed once, at their own word.
    for (const [offset, component] of construction.words.entries()) {
      const index = i + offset;
      if (confirmedWord.has(index)) continue;
      const rules = rulesOf(component);
      const own = [...new Set(rules.map(id => phenomenon(id)!.category))];
      for (const id of rules) {
        const category = phenomenon(id)!.category;
        push({ g: id, p: index, w: 1, f: words[index].text, r: words[index].role,
          co: own.filter(other => other !== category), c: context(index), x: [affixes(component), own.length, 1, clauses] });
      }
    }
  }
  items.sort((a, b) => a.p - b.p || a.g.localeCompare(b.g));
  return { ...base, status: 'projected', items, uncertain };
}
