import { grammarFor, localWordForm, type Grammar, type WordFormReading } from './wordFormGrammar';
import type { SentenceTask } from './sentenceCurriculum';
import { analyzeSentence, type SentenceAnalysis } from './sentenceAnalysis';
import type { Token } from '../models/types';

export interface KnowledgeNote {
  id: string;
  title: string;
  summary: string;
  detail?: string;
  origin: 'author' | 'editorial' | 'ai';
  status: 'verified' | 'draft';
  version: number;
  ruleIds: string[];
  constructionIds: string[];
  exampleIds: string[];
  sourceIds: string[];
  relatedIds: string[];
}

const idPattern = /^[a-z][a-zA-Z0-9-]{0,79}$/;
const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max && !!value.trim();
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const references = (value: unknown, valid: (id: string) => boolean): value is string[] =>
  Array.isArray(value) && new Set(value).size === value.length && value.every(id => typeof id === 'string' && idPattern.test(id) && valid(id));

/** Validate the complete set before publishing it. Draft or model entries are never exposed as rules. */
export function parseKnowledgePack(value: unknown, grammar: Grammar): KnowledgeNote[] {
  if (!Array.isArray(value)) throw new Error('Ожидался список заметок о грамматике.');
  const ids = new Set<unknown>();
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !idPattern.test(entry.id) || ids.has(entry.id)) {
      throw new Error('Некорректный или повторяющийся ID заметки.');
    }
    ids.add(entry.id);
  }
  for (const entry of value as Record<string, unknown>[]) {
    if (!text(entry.title, 140) || !text(entry.summary, 700) || (entry.detail !== undefined && !text(entry.detail, 2200)) ||
      typeof entry.origin !== 'string' || !['author', 'editorial', 'ai'].includes(entry.origin) ||
      typeof entry.status !== 'string' || !['verified', 'draft'].includes(entry.status) ||
      (entry.origin === 'ai' && entry.status === 'verified') || !Number.isSafeInteger(entry.version) || (entry.version as number) < 1 ||
      !references(entry.ruleIds, id => grammar.rules.has(id)) ||
      !references(entry.constructionIds, id => grammar.constructions.some(construction => construction.id === id)) ||
      !references(entry.exampleIds, id => {
        const example = grammar.examples.get(id);
        return !!example && text(example.text, 1000) && text(example.translation, 1000) && grammar.sources.has(example.sourceId);
      }) || !references(entry.sourceIds, id => grammar.sources.has(id)) ||
      !references(entry.relatedIds, id => id !== entry.id && ids.has(id)) ||
      (entry.status === 'verified' && (!entry.sourceIds.length || !(entry.ruleIds.length || entry.constructionIds.length)))) {
      throw new Error(`Некорректная заметка о грамматике: ${entry.id}.`);
    }
  }
  return value as KnowledgeNote[];
}

export function knowledgeForReadings(grammar: Grammar, readings: WordFormReading[]): KnowledgeNote[] {
  const rules = new Set<string>();
  const constructions = new Set<string>();
  for (const reading of readings.filter(item => !item.model)) {
    if (reading.ruleId) rules.add(reading.ruleId);
    if (reading.constructionId) constructions.add(reading.constructionId);
    for (const part of reading.words.flat()) if (part.ruleId) rules.add(part.ruleId);
  }
  return parseKnowledgePack(grammar.knowledge ?? [], grammar).filter(note => note.status === 'verified' &&
    (note.ruleIds.some(id => rules.has(id)) || note.constructionIds.some(id => constructions.has(id))));
}

// The general note describes the -п series only. Motion verbs also have a
// different executable branch with жатыр, so restrict this note to its scope.
export function explanationNotes(grammar: Grammar, reading: WordFormReading) {
  return knowledgeForReadings(grammar, [reading]).filter(note =>
    note.id !== 'ongoingAction' || reading.words[0].some(part => part.ruleId === 'converbP'));
}

export function sentenceKnowledge(language: string, sentence: string, tokens: Token[]): KnowledgeNote[] {
  const grammar = grammarFor(language);
  if (!grammar) return [];
  return knowledgeForReadings(grammar, tokens.flatMap((token, index) => localWordForm({
    token, sentence, language, neighbours: { before: tokens[index - 1], after: tokens[index + 1] },
  }).readings));
}

// IDs explicitly allowed for sentence prompts. Only an applicable, verified note
// can bring its own examples into scope. The overlay is under editorial review.
const allowed = new Set(['verbNegation', 'definitePastAgreement', 'nounPlaceDirection', 'ongoingAction']);

export function contextualKnowledge(tasks: SentenceTask[], analyses: SentenceAnalysis[], maxChars = 2500,
  applicableNotes?: ReadonlySet<string>) {
  const grammar = grammarFor('kz')!;
  const notes = parseKnowledgePack(grammar.knowledge, grammar).filter(n => allowed.has(n.id) && n.status === 'verified');
  const selected = new Map<KnowledgeNote, Set<string>>();
  const add = (id: string, reason: string, comparisonOnly = false) => {
    const rule = grammar.rules.get(id) ?? grammar.constructions.find(c => c.id === id);
    if (!rule?.sourceIds.length || !rule.sourceIds.every(source => grammar.sources.has(source))) return;
    for (const note of notes) {
      if (!comparisonOnly && applicableNotes && !applicableNotes.has(note.id)) continue;
      if (!note.ruleIds.includes(id) && !note.constructionIds.includes(id)) continue;
      if (!selected.has(note)) selected.set(note, new Set());
      selected.get(note)!.add(reason);
    }
  };
  const targets = new Set<string>();
  for (const task of tasks) {
    if (!task.grammarTarget) continue;
    const { id, variant } = task.grammarTarget;
    targets.add(id);
    add(id, task.id + '/' + id);
    if (variant === 'possessive-case') targets.add('poss3');
  }
  for (const task of tasks) {
    if (task.focus === 'negative') add('negation', task.id + '/negative');
    if (task.tense === 'past') add('definitePast', task.id + '/past');
    if (task.tense === 'continuous') add('actualPresent', task.id + '/continuous');
  }
  for (const a of analyses) {
    for (const item of a.evidence) add(item.id, a.taskId + '/' + item.id);
    // A surface cue can select a contrast for review, never assert a reading.
    const end = a.elements.at(-1)?.text.toLowerCase();
    const beforeQuestion = /^(ма|ме|ба|бе|па|пе)$/u.test(end ?? '') && a.sentence.trimEnd().endsWith('?')
      ? a.elements.at(-2) : undefined;
    if (beforeQuestion && !beforeQuestion.readings.length &&
        grammar.paradigms.get('definitePast')?.rows.some(row => beforeQuestion.text.toLowerCase().endsWith(row.form))) {
      add('definitePast', a.taskId + '/эвристика, только для сравнения', true);
    }
  }
  const heading = '\nПроверенные грамматические сведения (статус verified относится только к заметкам). Цели и кандидаты не доказывают чтение.';
  let result = heading;
  const append = (line: string) => {
    if (result.length + line.length + 1 > Math.min(2500, maxChars)) return false;
    result += '\n' + line;
    return true;
  };
  for (const [n, reasons] of selected) {
    const ids = [...n.ruleIds, ...n.constructionIds];
    const entry = `[${n.id}@${n.version} ${n.origin} verified ${n.sourceIds} → ${ids} | ${[...reasons]}] ${n.title}. ${n.summary}`;
    if (!append(entry)) continue;
    for (const id of n.exampleIds) {
      if (!ids.some(key => (grammar.rules.get(key) ?? grammar.constructions.find(c => c.id === key))?.exampleIds.includes(id))) continue;
      const example = grammar.examples.get(id)!;
      if (append(`Учебный пример [${id}/${example.sourceId}] ${example.text} — ${example.translation}`)) break;
    }
  }
  // A matched executable rule may have no dedicated note.
  const observed = new Set(analyses.flatMap(a => a.evidence.map(e => e.id)));
  for (const id of new Set([...targets, 'presentFuture', 'modalAbility', 'poss3', 'accusative'])) {
    if (!targets.has(id) && !observed.has(id)) continue;
    if (targets.has(id) && [...selected.keys()].some(n => n.ruleIds.includes(id) || n.constructionIds.includes(id))) continue;
    const rule = grammar.rules.get(id) ?? grammar.constructions.find(c => c.id === id);
    const term = grammar.terms.get(grammar.morphemes.get(id)?.termId ?? id);
    if (!rule || !term || !rule.sourceIds.length || ![...rule.sourceIds, ...term.sourceIds].every(s => grammar.sources.has(s))) continue;
    append(`[${id} v${grammar.version} ${'conditionsSource' in rule ? rule.conditionsSource : 'construction'} ${rule.sourceIds}] ${term.definition}`);
  }
  return result === heading ? '' : result;
}

export function grammarKnowledgePrompt(language: string, sentence: string, tokens: Token[] = [], maxChars = 2500): string {
  if (!grammarFor(language) || !sentence.trim()) return '';
  const analysis = analyzeSentence({ sentence, taskId: 'sentence' }, tokens.length ? { words: tokens } : undefined);
  return contextualKnowledge([], [analysis], maxChars);
}

export function grammarKnowledgeForCards(language: string, cards: { sentence: string; words: Token[] }[]): string {
  return grammarFor(language) ? contextualKnowledge([], cards.map((card, i) =>
    analyzeSentence({ taskId: String(i), sentence: card.sentence }, card))) : '';
}
