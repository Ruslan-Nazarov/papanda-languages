import type { Sentence, SyntaxLink, Token } from '../models/types';
import { kazakhHintSpans } from '../utils/kazakhMorphosyntax';
import { isValidSyntaxLinks } from '../utils/syntaxLinks';
import type { SentenceDraft } from './sentenceCurriculum';
import { adjacentConstructions, grammarFor, sentenceWordReadings, type WordFormReading } from './wordFormGrammar';
import { KAZAKH_GRAMMAR_VERSION } from './kazakhGrammarPrompts';

export const ANALYSIS_VERSION = 1;
const grammar = grammarFor('kz')!;
const surface = (text: string) => text.normalize('NFC').replace(/[’‘]/gu, "'");
const canonical = (text: string) => surface(text).toLowerCase();
type Claim = Pick<Token, 'parts' | 'role' | 'dictionary_form' | 'label' | 'clauseIndex'>;
type Candidate = WordFormReading & {
  first: number;
  ruleIds: string[];
  phase: 'surface' | 'context' | 'both';
  support: 'rule' | 'candidate';
};
interface Element {
  text: string;
  start: number;
  end: number;
  readings: Candidate[];
  annotation?: Claim;
  normalized?: Claim;
}
type Finding = {
  kind: 'violation' | 'alternative' | 'uncovered' | 'conflict' | 'insufficient' | 'heuristic';
  index?: number;
  reason: string;
};

export interface SentenceAnalysis extends SentenceDraft {
  language: 'kz';
  version: number;
  grammarVersion: number;
  promptVersion: string;
  model?: string;
  elements: Element[];
  hints: ReturnType<typeof kazakhHintSpans>;
  relations: SyntaxLink[];
  findings: Finding[];
  evidence: { id: string; origin: string; sourceIds: string[] }[];
}

export function readingParts(reading: Candidate, index: number) {
  return reading.words[index - reading.first].map(p => p.text).filter(Boolean);
}

const claim = (token: Token): Claim => ({
  parts: token.parts, role: token.role, dictionary_form: token.dictionary_form,
  label: token.label, clauseIndex: token.clauseIndex,
});

// Offsets are UTF-16 in the unmodified string, never indexes into a lowercased copy.
export function analyzeSentence(draft: SentenceDraft, card?: Pick<Sentence, 'words' | 'syntaxLinks'>,
  previous?: SentenceAnalysis, original?: Token[], model?: string): SentenceAnalysis {
  const { sentence, taskId } = draft;
  const pre = card && (previous && previous.taskId === taskId && previous.sentence === sentence ? previous : analyzeSentence(draft));
  const elements: Element[] = pre ? pre.elements.map(e => ({
    text: e.text, start: e.start, end: e.end, readings: e.readings.map(r => ({ ...r })),
  })) : Array.from(sentence.matchAll(/[^\s.,;:!?¿¡"«»„“”()…—–]+/gu), m => ({
    text: m[0], start: m.index, end: m.index + m[0].length, readings: [],
  }));
  const findings: Finding[] = [];
  const analysis: SentenceAnalysis = {
    taskId, sentence, language: 'kz', version: ANALYSIS_VERSION, grammarVersion: grammar.version,
    promptVersion: KAZAKH_GRAMMAR_VERSION, model, elements, findings,
    hints: pre ? pre.hints : kazakhHintSpans(sentence), relations: [], evidence: [],
  };
  const words: Token[] = card?.words ?? elements.map(({ text }) =>
    ({ text, role: 'Other', label: '', translation: '', is_in_my_dict: false }));
  if (elements.length !== words.length || elements.some((e, i) => surface(e.text) !== surface(words[i].text))) {
    findings.push({ kind: 'violation', reason: 'Позиции токенов не соответствуют исходной строке.' });
    return analysis;
  }
  if (card?.syntaxLinks) {
    if (isValidSyntaxLinks(card.syntaxLinks, words)) analysis.relations = card.syntaxLinks;
    else findings.push({ kind: 'insufficient', reason: 'Неприменимая привязка связей.' });
  }
  function add(first: number, reading: WordFormReading) {
    const ruleIds = [...new Set([reading.ruleId, ...reading.words.flat().map(p => p.ruleId)].filter((id): id is string => !!id))];
    const key = (r: WordFormReading) => JSON.stringify([r.lemma, r.constructionId, r.termId,
      r.words.map(parts => parts.map(p => [p.text, p.ruleId, p.variant]))]);
    for (let i = first; i < first + reading.words.length; i++) {
      const readings = elements[i].readings;
      const match = readings.find(r => r.first === first && key(r) === key(reading));
      if (match) {
        if (match.phase === 'surface' && card) match.phase = 'both';
      } else readings.push({ ...reading, first, ruleIds, phase: card ? 'context' : 'surface', support: 'candidate' });
    }
  }
  for (const [i, token] of words.entries()) {
    for (const r of sentenceWordReadings({ language: 'kz', sentence, token })) add(i, r);
    if (words[i + 1] && /^\s+$/u.test(sentence.slice(elements[i].end, elements[i + 1].start))) {
      for (const r of adjacentConstructions(grammar, token, words[i + 1])) add(i, r);
    }
  }
  const evidence = new Map<string, SentenceAnalysis['evidence'][number]>();
  for (const [i, e] of elements.entries()) {
    const { readings } = e;
    for (const r of readings) {
      for (const id of r.ruleIds) {
        const rule = grammar.rules.get(id);
        if (rule) evidence.set(id, { id, origin: rule.conditionsSource, sourceIds: rule.sourceIds });
      }
      const c = grammar.constructions.find(c => c.id === r.constructionId);
      if (c) evidence.set(c.id, { id: c.id, origin: 'construction', sourceIds: c.sourceIds });
    }
    if (!readings.length) findings.push({ kind: 'uncovered', index: i, reason: 'Нет локального чтения.' });
    const alternatives = readings.filter(r => !r.constructionId);
    if (alternatives.length > 1) findings.push({ kind: 'alternative', index: i, reason: 'Несколько чтений словоформы.' });
    if (!card) continue;
    const token = words[i];
    const raw = original?.[i] ?? token;
    e.annotation = claim(raw);
    e.normalized = claim(token);
    const split = (parts?: string[]) => parts?.map(canonical).join('|');
    const changed = split(raw.parts) !== split(token.parts) || raw.role !== token.role || raw.clauseIndex !== token.clauseIndex;
    const compatible = readings.filter(r => r.phase !== 'surface' &&
      (!r.lemma || !token.dictionary_form || canonical(r.lemma) === canonical(token.dictionary_form)));
    const matches = compatible.filter(r => split(readingParts(r, i)) === split(raw.parts));
    if (changed || (readings.length && !matches.length)) {
      findings.push({ kind: 'conflict', index: i, reason: changed ? 'Разметка изменена при нормализации.' : 'Расхождение с локальным чтением.' });
    } else if (matches.length === 1 && matches[0].ruleIds.length && matches[0].phase === 'both') {
      // Agreement establishes only the written pattern within this rule.
      matches[0].support = 'rule';
    }
    if (suspectObject(words, i)) {
      findings.push({ kind: 'heuristic', index: i, reason: 'Проверить управление и позицию немаркированного объекта.' });
    }
  }
  analysis.evidence = [...evidence.values()];
  return analysis;
}

export function suspectObject(words: Token[], index: number) {
  const token = words[index];
  const next = words[index + 1];
  if (token.role !== 'Object' || !next || next.clauseIndex !== token.clauseIndex) return false;
  const bare = canonical(token.text) === canonical(token.dictionary_form ?? '');
  return (bare && next.role !== 'Predicate') || (next.role === 'Subject' && !/(?:ны|ні|ды|ді|ты|ті|н)$/iu.test(token.text));
}

export function preliminaryAnalyses(code: string, drafts: SentenceDraft[]) {
  return new Map(code === 'kz' ? drafts.map(d => [d.taskId, analyzeSentence(d)] as const) : []);
}

// Mandatory audit evidence travels with the card even if optional hints exceed the prompt budget.
export function auditChecks(a: SentenceAnalysis) {
  return a.findings.filter(f => f.kind !== 'uncovered' && f.kind !== 'alternative').map(f => {
    const e = f.index === undefined ? undefined : a.elements[f.index];
    return { ...f, original: e?.annotation, rules: e?.readings.map(r => r.ruleIds) };
  });
}

export function analysisPrompt(analyses: SentenceAnalysis[]): string {
  let output = '';
  for (const a of analyses) {
    const line = '\nLOCAL_ANALYSIS ' + JSON.stringify({
      taskId: a.taskId, grammar: a.grammarVersion, prompt: a.promptVersion,
      spans: a.elements.map((e, i) => [e.start, e.end, e.readings.map(r => ({
        at: r.first, lemma: r.lemma, form: r.termId, construction: r.constructionId,
        parts: readingParts(r, i), rules: r.ruleIds, support: r.support, phase: r.phase,
      }))]),
      heuristics: a.hints.map(h => [h.start, h.end, h.kind]),
      sources: a.evidence.map(e => [e.id, e.origin, e.sourceIds]),
    });
    if (line.length + output.length <= 6000) output += line;
  }
  return output;
}
