import { analyzeSentence } from './sentenceAnalysis';
import { explanationTerm } from './grammarExplanation';
import { PRONOUN_EXCEPTIONS, variantConditions, type Grammar, type WordFormSegment } from './wordFormGrammar';

const normalize = (text: string) => text.normalize('NFC').toLocaleLowerCase();
export const markerLabel = (surface: string) => surface ? `-${surface}` : '∅';

interface MarkerExample {
  id: string;
  text: string;
  translation?: string;
  word: string;
  stem: string;
  surface: string;
  meaning?: string;
  sourceId: string;
  variant?: number;
  competing: boolean;
}

interface MarkerVariant {
  index: number;
  surface: string;
  conditions: string[];
  example?: { text: string; matched: boolean };
  meaning?: string;
}

interface MarkerException {
  id: string;
  surface: string;
  text: string;
  note: string;
  sourceIds: string[];
}

interface MarkerRule {
  id: string;
  termId: string;
  title: string;
  origin: 'textbook' | 'editorial';
  sourceIds: string[];
  note?: string;
  variants: MarkerVariant[];
  rows: { condition: string; hard: MarkerVariant[]; soft: MarkerVariant[]; either: MarkerVariant[] }[];
  exceptions: MarkerException[];
}

interface MarkerIndex {
  version: number;
  byRule: Map<string, MarkerRule>;
  bySurface: Map<string, Map<string, { rule: MarkerRule; examples: MarkerExample[] }>>;
}

const indexed = new WeakMap<Grammar, MarkerIndex>();

export function grammarMarkerIndex(grammar: Grammar): MarkerIndex {
  const existing = indexed.get(grammar);
  if (existing) return existing;
  const byRule = new Map<string, MarkerRule>();
  const bySurface: MarkerIndex['bySurface'] = new Map();
  const exampleAnalyses = new Map<string, ReturnType<typeof analyzeSentence>['elements']>();
  const analyzeExample = (text: string) => {
    const existing = exampleAnalyses.get(text);
    if (existing) return existing;
    const { elements } = analyzeSentence({ taskId: 'marker-example', sentence: text });
    exampleAnalyses.set(text, elements);
    return elements;
  };
  const addSurface = (surface: string, rule: MarkerRule) => {
    const key = normalize(surface);
    const entries = bySurface.get(key) ?? new Map();
    bySurface.set(key, entries);
    if (!entries.has(rule.id)) entries.set(rule.id, { rule, examples: [] });
    return entries.get(rule.id)!;
  };
  for (const rule of grammar.rules.values()) {
    const morpheme = [...grammar.morphemes.values()].find(part => part.ruleId === rule.id);
    const paradigm = grammar.paradigms.get(rule.paradigmId);
    const term = morpheme && explanationTerm(grammar, morpheme.termId);
    if (!term || !paradigm) continue;
    const rows = new Map<string, MarkerRule['rows'][number]>();
    const variants = paradigm.rows.map((row, index) => {
      const conditions = variantConditions(row);
      const condition = conditions.slice(row.harmony ? 1 : 0).join(' · ') || 'Без дополнительного условия';
      const group = rows.get(condition) ?? { condition, hard: [], soft: [], either: [] };
      rows.set(condition, group);
      const analyzed = row.example && analyzeExample(row.example).flatMap(element => element.readings);
      const matched = !!analyzed && analyzed.some(reading => reading.words.flat().some(part =>
        part.ruleId === rule.id && part.variant === index && part.text === row.form));
      // Some older examples belong to a different paradigm with the same ending.
      // If there is no local reading, keep the source illustration with that limit.
      const example = row.example && (matched || (analyzed && analyzed.length === 0))
        ? { text: row.example, matched } : undefined;
      const variant = { index, surface: row.form, conditions, meaning: row.meaning, example };
      group[row.harmony ?? 'either'].push(variant);
      return variant;
    });
    const exceptions = [
      ...rule.exceptions.map(item => ({ id: item.id, surface: item.surfaceVariant, text: item.surfaceStem + item.surfaceVariant,
        note: item.note, sourceIds: rule.sourceIds })),
      ...PRONOUN_EXCEPTIONS.filter(item => item.ruleId === rule.id).map(item => ({
        id: [item.lemma, item.stem, item.ending].join('-'), surface: item.ending, text: item.stem + item.ending,
        note: item.note, sourceIds: rule.sourceIds,
      })),
    ];
    // The same term can name several implementation rules. Keep the IDs separate.
    const title = rule.id === 'personPresent' ? 'Личное окончание настояще-будущего времени' :
      explanationTerm(grammar, rule.id)?.title ?? term.title;
    const projection = { id: rule.id, termId: rule.id === 'personPresent' ? 'tense-agreement' :
      explanationTerm(grammar, rule.id) ? rule.id : term.id,
      title, origin: rule.conditionsSource, sourceIds: rule.sourceIds, note: rule.note, variants,
      rows: [...rows.values()], exceptions };
    byRule.set(rule.id, projection);
    for (const item of [...variants, ...exceptions]) addSurface(item.surface, projection);
  }
  for (const example of grammar.examples.values()) {
    const elements = analyzeExample(example.text);
    for (const [wordIndex, element] of elements.entries()) {
      const claims = new Map<string, Set<string>>();
      const found = new Map<string, { part: WordFormSegment; stem: string }>();
      for (const reading of element.readings) {
        let stem = '';
        for (const part of reading.words[wordIndex - reading.first]) {
          if (part.ruleId && part.text) {
            const key = JSON.stringify([stem, part.text]);
            const ids = claims.get(key) ?? new Set<string>();
            claims.set(key, ids);
            ids.add(part.ruleId);
            found.set(JSON.stringify([key, part.ruleId, part.variant]), { part, stem });
          }
          stem += part.text;
        }
      }
      for (const { part, stem } of found.values()) {
        const rule = byRule.get(part.ruleId!);
        if (!rule) continue;
        addSurface(part.text, rule).examples.push({ ...example, word: element.text, stem, surface: part.text,
          meaning: part.meaning, variant: part.variant,
          competing: (claims.get(JSON.stringify([stem, part.text]))?.size ?? 0) > 1 });
      }
    }
  }
  const result = { version: grammar.version, byRule, bySurface };
  indexed.set(grammar, result);
  return result;
}

export function markerStudy(grammar: Grammar, part: WordFormSegment) {
  if (!part.ruleId) return;
  const index = grammarMarkerIndex(grammar);
  const rule = index.byRule.get(part.ruleId);
  const matches = index.bySurface.get(normalize(part.text));
  const current = matches?.get(part.ruleId);
  if (!rule || !current) return;
  const variant = !part.note && part.variant !== undefined && rule.variants[part.variant]?.surface === part.text
    ? part.variant : undefined;
  return {
    rule, variant, surface: part.text, examples: current.examples,
    others: [...matches!.values()].filter(item => item.rule.id !== rule.id),
    meaning: part.meaning ?? explanationTerm(grammar, part.termId)?.meaning,
  };
}

export type MarkerStudy = NonNullable<ReturnType<typeof markerStudy>>;
