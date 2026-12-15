import type { Sentence, Token } from '../models/types';
import { ROLE_TRANSLATIONS } from '../constants/sentencePresentation';
import { EXPLANATION_PROMPT_VERSION } from './aiPrompt';
import { ANALYSIS_VERSION, analyzeSentence, type SentenceAnalysis } from './sentenceAnalysis';
import { contextualKnowledge, explanationNotes, parseKnowledgePack } from './grammarKnowledge';
import { KAZAKH_GRAMMAR_VERSION } from './kazakhGrammarPrompts';
import { contextLayers, explanationLinks, getKazakhContextToken, getKazakhSentenceOverlay } from './kazakhGrammarOverlay';
import {
  choiceConditions, constructionForm, contrastReading, grammarFor, localWordForm, rankWordReadings,
  wordFormChanges, type Grammar, type StructuredWordForm, type WordFormReading,
} from './wordFormGrammar';
import type { WordFormContext } from './wordFormExplanation';

export interface ExplanationContext extends Partial<Pick<Sentence, 'id' | 'source' | 'syntaxLinks' | 'corpusSource'>> {
  passageKey?: string;
  selected?: { index: number; readingId: string };
}

export function cardContext({ id, source, syntaxLinks, corpusSource }: Sentence): ExplanationContext {
  return { id, source, syntaxLinks, corpusSource };
}

export function explanationVersions(language: string) {
  const grammar = grammarFor(language);
  return { prompt: EXPLANATION_PROMPT_VERSION, analysis: ANALYSIS_VERSION,
    grammar: grammar?.version,
    notes: grammar && parseKnowledgePack(grammar.knowledge, grammar).map(n => [n.id, n.version]),
    overlay: grammar && KAZAKH_GRAMMAR_VERSION };
}

export function explanationKey(kind: string, language: string, input: unknown) {
  return JSON.stringify([kind, language, explanationVersions(language), input],
    (key, value) => key === 'is_in_my_dict' ? undefined : value);
}

// Scope the ID to the occurrence and versions, never to the display order of options.
export function readingId(reading: WordFormReading) {
  return JSON.stringify([reading.lemma, reading.termId, reading.constructionId, reading.ruleId,
    reading.words.map(word => word.map(p => [p.text, p.ruleId, p.variant, p.termId, p.label]))]);
}

// Do not promote the disputed interpretation to a definition or an inference
// about this event. Leave the scientific record unchanged pending review.
export function explanationTerm(grammar: Grammar, id?: string, reading?: WordFormReading) {
  const term = grammar.terms.get(id ?? '');
  if (term?.id === 'actualPresent' && reading?.words[0]?.some(p => p.ruleId === 'converbA')) {
    return { ...term, definition: undefined };
  }
  return term?.id === 'definitePast' ? { ...term, definition: undefined, meaning: undefined } : term;
}

/** Separate projections for UI-01. No analysis or model calls on disclosure. */
export function readingExplanation(grammar: Grammar, reading: WordFormReading) {
  const term = explanationTerm(grammar, reading.termId, reading);
  const rule = grammar.rules.get(reading.ruleId ?? '');
  const construction = grammar.constructions.find(item => item.id === reading.constructionId);
  const formation = reading.words.map(word => word.map((part, index) => {
    const concept = explanationTerm(grammar, part.termId);
    const applied = grammar.rules.get(part.ruleId ?? '');
    const stem = word.slice(0, index).map(p => p.text).join('');
    return {
      part, stem, title: concept?.title ?? part.label, definition: concept?.definition,
      meaning: part.meaning ?? (part.termId === 'converb' || part.termId === 'participle' ? applied?.note : undefined)
        ?? concept?.meaning,
      conditions: choiceConditions(grammar, part, stem, word[index - 1]?.ruleId),
      sourceIds: applied?.sourceIds ?? concept?.sourceIds, origin: applied?.conditionsSource,
    };
  }));
  const recognition = formation.map(word => word.map(step => step.part.text || 'Ø').join(' + ')).join(' / ');
  const meaning = reading.meaning || (term?.id === 'participle' || term?.id === 'converb' ? rule?.note : undefined)
    || (term?.id !== 'noun' ? term?.meaning : undefined);
  return {
    id: readingId(reading), origin: reading.model ? 'ai' : 'local', reading, term, rule, construction,
    definition: term?.definition,
    recognition, meaning, formation,
    get notes() { return explanationNotes(grammar, reading); },
    get contrast() { return contrastReading(grammar, reading); },
    get changes() { return wordFormChanges(grammar, reading); },
  };
}

function formAt(grammar: Grammar, analysis: SentenceAnalysis, words: Token[], index: number): StructuredWordForm {
  const token = words[index];
  const readings = analysis.elements[index].readings.filter(r => r.phase !== 'surface');
  const groups = readings.filter(r => r.constructionId && r.words.every((_, offset) =>
    words[r.first + offset]?.role === 'Predicate'));
  if (groups.length) {
    const first = groups[0].first;
    return constructionForm(words.slice(first, first + 2).map(w => w.text).join(' '),
      groups.filter(r => r.first === first), words[first], words[first + 1]);
  }
  const translation = token.translation?.trim() || undefined;
  return rankWordReadings(grammar, token, { text: token.text, translation,
    translationSource: translation ? 'exercise' : undefined, readings: [] }, readings.filter(r => !r.constructionId));
}

export function sentenceExplanation(language: string, sentence: string, words: Token[] = [], context: ExplanationContext = {}) {
  const grammar = grammarFor(language);
  if (!grammar) return;
  const analysis = analyzeSentence({ taskId: 'sentence', sentence }, words.length ? { words, syntaxLinks: context.syntaxLinks } : undefined);
  const aligned = !analysis.findings.some(f => f.kind === 'violation');
  const overlay = aligned && context.id ? getKazakhSentenceOverlay({
    id: context.id, source: context.source, language: 'Қазақша', sentence, words,
  }) : undefined;
  const links = explanationLinks(words, context.syntaxLinks, overlay);
  const relations = aligned ? [...links.original, ...links.imported] : [];
  const occurrences = aligned ? words.map((word, index) => {
    const element = analysis.elements[index];
    const token = getKazakhContextToken(overlay, index);
    const form = formAt(grammar, analysis, words, index);
    const findings = analysis.findings.filter(f => f.index === index);
    const surface = token?.card.morphology.map(p => p.surface.toLowerCase()).join('|');
    const fused = !!token && word.parts?.join('|').toLowerCase() === surface && form.readings.some(r =>
      r.words.flat().some(p => p.note && grammar.rules.get(p.ruleId ?? '')?.exceptions.some(exception =>
        exception.note === p.note && token.card.morphology.some(m =>
          m.surface.toLowerCase() === exception.surfaceStem + exception.surfaceVariant &&
          m.underlying?.join('|') === [exception.stem, exception.variant].join('|')))));
    const mismatch = token && form.readings.length && !form.readings.some(r => {
      const candidate = element.readings.find(item => item === r);
      return candidate && r.words[index - candidate.first].filter(p => p.text).map(p => p.text).join('|') === surface;
    });
    const conflict = !fused && (!!mismatch || (!!word.parts?.length && findings.some(f => f.kind === 'conflict')));
    if (conflict) form.uncertainty = 'Разметка расходится с локальным разбором. Проверьте границы и значение формы по контексту.';
    const explicit = context.selected?.index === index ? context.selected.readingId : undefined;
    const choice = explicit ? form.readings.find(r => readingId(r) === explicit)
      : !conflict && form.readings.length === 1 ? form.readings[0] : undefined;
    const selected = element.readings.find(r => r === choice);
    return { index, start: element.start, end: element.end, word, form, findings, conflict, fused,
      get detail() { return selected && readingExplanation(grammar, selected); },
      selectedId: selected && readingId(selected), selected, alternatives: element.readings,
      syntaxFunction: ROLE_TRANSLATIONS[word.role],
      semanticRelation: overlay?.graph.find(node => node.index === index),
      relations: relations.filter(link =>
        link.head.includes(index) || link.dependent.includes(index)),
      overlay: token && contextLayers(token) };
  }) : [];
  return { versions: explanationVersions(language), analysis, occurrences, relations, overlay, context };
}

export function wordExplanation(context: WordFormContext) {
  const { language, sentence, token, tokens, index, evidence } = context;
  const packet = sentenceExplanation(language, sentence, tokens, evidence);
  const occurrence = index !== undefined ? packet?.occurrences[index] : undefined;
  const form = occurrence?.word.text === token.text ? occurrence.form
    : tokens && index !== undefined && packet && tokens[index]?.text !== token.text
      ? { text: token.text, translation: token.translation, readings: [], uncertainty: 'Позиция слова не совпадает с разметкой.' }
      : localWordForm(context);
  return { packet, occurrence, form };
}

type Packet = ReturnType<typeof sentenceExplanation>;

// Attach computed conditions only to the matching stage of this seed word.
// A fused spelling already has its own underlying sequence in the overlay.
export function overlayConditions(item: NonNullable<Packet>['occurrences'][number]) {
  const { selected, overlay, index, conflict, fused } = item;
  if (!selected || !overlay || conflict || fused) return;
  const steps = item.detail?.formation[index - selected.first];
  return overlay.token.card.formationAtSamePosition.map(stage => {
    const step = steps?.find(s => s.part.text === stage.addedSurface.toLowerCase() &&
      s.stem + s.part.text === stage.surfaceAtStep.toLowerCase());
    return step?.part.ruleId === stage.function || step?.part.termId === stage.function ? step.conditions : [];
  });
}

/** Bound prompt evidence by complete records. Keep the focused word first. */
export function explanationEvidence(packet: Packet, focus?: number, form?: StructuredWordForm) {
  if (!packet) return;
  const { analysis, occurrences, relations, overlay } = packet;
  const grammar = grammarFor(analysis.language)!;
  const lines: string[] = [];
  let length = 0;
  const append = (value: unknown) => {
    const line = JSON.stringify(value);
    if (length + line.length + 1 > 6000) return;
    lines.push(line);
    length += line.length + 1;
  };
  if (focus !== undefined || form) append({ focus, text: form?.text, selection: packet.context.selected });
  if (overlay) append({ status: overlay.status, clauses: overlay.clauses, note: overlay.noteRu, alternative: overlay.alternativeRu });
  const focused = focus === undefined ? undefined : occurrences[focus];
  const important = focused?.relations ?? relations;
  for (const link of important) append(link);
  for (const f of analysis.findings) {
    if (f.kind === 'conflict' && f.index !== undefined && !occurrences[f.index]?.conflict) continue;
    if (f.kind !== 'alternative' && f.kind !== 'uncovered') append(f);
  }
  const describe = (r: WordFormReading) => {
    const info = readingExplanation(grammar, r);
    return { id: info.id, lemma: r.lemma, construction: r.constructionId, form: info.term?.title, rule: r.ruleId,
      parts: info.formation.map(word => word.map(s => [s.part.text || 'Ø', s.title, s.part.ruleId,
        s.part.meaning, s.conditions, s.part.note])), contrast: info.contrast?.text };
  };
  if (form && !occurrences.length) append({ focus: form.text, readings: form.readings.map(describe) });
  if (!occurrences.length) {
    for (const element of analysis.elements) {
      if (element.readings.length) append({ span: [element.start, element.end], candidates: element.readings.map(describe) });
    }
  }
  const ordered = focus === undefined ? occurrences : [...occurrences].sort((a, b) =>
    Number(b.index === focus) - Number(a.index === focus));
  for (const item of ordered) {
    const card = item.overlay?.token.card;
    append({ index: item.index, span: [item.start, item.end], role: item.syntaxFunction,
      selected: item.selected && describe(item.selected), conflict: item.conflict || undefined,
      relation: item.semanticRelation, fused: item.fused || undefined,
      alternatives: item.alternatives.filter(r => readingId(r) !== item.selectedId).map(r =>
        [r.first, r.lemma, r.ruleIds, r.constructionId, r.phase, r.support, r.words.map(w => w.map(p => p.text))]),
      overlay: card && [card.tokenId, card.status, card.knowledgeIds, card.context.roleRu, card.context.headText,
        card.morphology.map(p => [p.surface, p.function, p.underlying])] });
    if (focus === item.index) {
      for (const link of relations) if (!important.includes(link)) append(link);
    }
    if (focus === item.index && item.selected) {
      const detail = item.detail!;
      append({ definition: detail.definition, meaning: detail.meaning, contrast: detail.contrast?.note });
      append({ changes: detail.changes.map(c => [c.axis, c.title, c.text]) });
    }
  }
  for (const source of analysis.evidence) append({ source });
  const readings = occurrences.length ? occurrences.flatMap(item => item.form.readings)
    : form?.readings ?? analysis.elements.flatMap(e => e.readings);
  const applicable = new Set(readings.flatMap(r => explanationNotes(grammar, r).map(n => n.id)));
  return { versions: packet.versions, positions: lines.join('\n'), knowledge: contextualKnowledge([], [analysis], 2500, applicable) };
}
