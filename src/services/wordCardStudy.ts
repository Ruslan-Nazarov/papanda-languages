import { explanationKey, overlayConditions, readingExplanation, readingId, wordExplanation } from './grammarExplanation';
import { constructionForm, grammarFor, rankWordReadings, type Grammar, type StructuredWordForm, type WordFormReading } from './wordFormGrammar';
import type { WordFormContext } from './wordFormExplanation';
import { kazakhTopic, type KazakhContextToken } from './kazakhGrammarOverlay';
import { resolveLanguageCode } from './aiPrompt';
import { wholePredicateMeaning } from './constructionMeaning';

export type WordContextProjection = ReturnType<typeof wordExplanation>;

export function wordStudyKey(context: WordFormContext) {
  return explanationKey('word-study', context.language, { ...context, evidence: { ...context.evidence, selected: undefined } });
}

export function selectWordReading(context: WordFormContext, reading?: WordFormReading): WordFormContext {
  if (!reading || context.index === undefined || reading.model) return context;
  return { ...context, evidence: { ...context.evidence, selected: { index: context.index, readingId: readingId(reading) } } };
}

/** Align source text in order, retaining the UTF-16 offsets of the original occurrence. */
export function wordStudySpan(context: WordFormContext): [number, number] | undefined {
  if (context.index === undefined || !context.tokens) return;
  let end = 0;
  for (const [index, token] of context.tokens.entries()) {
    const start = context.sentence.indexOf(token.text, end);
    if (start < 0 || context.sentence.slice(end, start).trim()) return;
    end = start + token.text.length;
    if (index === context.index) return [start, end];
  }
}

export function wordContextAt(context: WordFormContext, index: number): WordFormContext {
  const token = context.tokens![index];
  return { ...context, index, token, evidence: { ...context.evidence, selected: undefined },
    neighbours: { before: context.tokens![index - 1], after: context.tokens![index + 1] } };
}

export function constructionStudy(context: WordFormContext, projection: ReturnType<typeof projectWordStudy>, group?: number[]) {
  const packet = projection?.packet;
  if (!packet || !context.tokens || context.index === undefined) return;
  const { grammar } = projection;
  const atPosition = packet.occurrences[context.index]?.alternatives ?? [];
  const supported = atPosition.filter(reading => reading.constructionId && reading.phase !== 'surface' &&
    reading.words.every((_, offset) => context.tokens![reading.first + offset]?.role === 'Predicate'));
  const ranges = group ?? (supported[0] && supported[0].words.map((_, offset) => supported[0].first + offset));
  if (!ranges || ranges.length < 2) return;
  const components = ranges.map(index => {
    const occurrence = packet.occurrences[index];
    const span = occurrence ? [occurrence.start, occurrence.end] as [number, number] : wordStudySpan(wordContextAt(context, index));
    return span && { index, span, text: context.sentence.slice(...span) };
  }).filter(item => item !== undefined);
  if (components.length !== ranges.length) return;
  const readings = supported.filter(reading => reading.words.length === ranges.length &&
    ranges.every((value, offset) => value === reading.first + offset));
  const first = components[0];
  const last = components.at(-1)!;
  const contiguous = components.slice(1).every(({ span }, offset) =>
    /^\s+$/u.test(context.sentence.slice(components[offset].span[1], span[0])));
  const surface = contiguous ? context.sentence.slice(first.span[0], last.span[1])
    : components.map(item => item.text).join(' … ');
  const form = readings.length ? constructionForm(surface, readings, context.tokens[first.index], context.tokens[first.index + 1])
    : { text: surface, readings };
  return { grammar, form, components, readings, context: wordContextAt(context, first.index),
    relations: packet.relations.filter(link =>
      [...link.head, ...link.dependent].some(index => ranges.includes(index))),
    nested: components.flatMap(({ index }) => packet.occurrences[index]?.alternatives.filter(reading =>
      reading.constructionId && reading.phase !== 'surface' && reading.first === index &&
      reading.words.length > 1 && reading.words.length < ranges.length &&
      reading.words.every((_, offset) => ranges.includes(index + offset))) ?? []),
  };
}

export type ConstructionMeaning =
  | { text: string; basis: 'construction' | 'authored' | 'rule'; rule?: string }
  | { text?: undefined; boundary: string; components: { text: string; gloss?: string }[] };

/**
 * Meaning of the construction as a whole. A component gloss is never inherited:
 * the whole needs a translation of the construction itself, an explicit joint
 * meaning for this sentence or a local composition rule. Otherwise the result is
 * the knowledge boundary together with the component glosses it rests on.
 */
export function constructionMeaning(context: WordFormContext, construction: NonNullable<ReturnType<typeof constructionStudy>>): ConstructionMeaning {
  const tokens = context.tokens ?? [];
  const indices = construction.components.map(item => item.index);
  const glosses = indices.map(index => tokens[index]?.translation?.trim()).filter((gloss): gloss is string => !!gloss);
  const own = construction.form.translation?.trim();
  if (own && !glosses.some(gloss => gloss.toLocaleLowerCase() === own.toLocaleLowerCase())) return { text: own, basis: 'construction' };
  const whole = wholePredicateMeaning(tokens, indices, resolveLanguageCode(context.language) ?? context.language);
  if (whole) return whole;
  return { boundary: 'Значение целого в локальных данных не установлено. Переводы компонентов не заменяют значение конструкции.',
    components: construction.components.map(item => ({ text: item.text, gloss: tokens[item.index]?.translation?.trim() || undefined })) };
}

export function constructionComponent(
  context: WordFormContext, projection: ReturnType<typeof projectWordStudy>, reading: WordFormReading | undefined, offset: number,
) {
  if (!projection || context.index === undefined) return projection;
  const occurrence = projection.occurrence;
  const parts = reading?.words[offset];
  const candidates = occurrence?.alternatives.filter(item => !item.constructionId && item.phase !== 'surface') ?? [];
  const local = rankWordReadings(projection.grammar, context.token, {
    text: occurrence ? context.sentence.slice(occurrence.start, occurrence.end) : context.token.text,
    translation: context.token.translation?.trim(), readings: [],
  }, candidates);
  if (!parts) return { ...projection, form: local };
  const compatible = local.readings.filter(item => item.words[0].every((part, i) =>
    part.ruleId === parts[i]?.ruleId && part.text === parts[i]?.text) && item.words[0].length === parts.length);
  const main = offset === 0;
  const member: WordFormReading = { words: [parts], lemma: main ? reading?.lemma : context.token.dictionary_form,
    termId: main ? 'converb' : 'auxiliary', ruleId: parts.at(-1)?.ruleId };
  return { ...projection, form: { ...local, readings: compatible.length ? compatible : [member] },
    occurrence: occurrence && { ...occurrence, conflict: false } };
}

type Operation = 'base' | 'append' | 'alternate' | 'fusion' | 'zero' | 'join';

export interface FormationFrame {
  before: string;
  after: string;
  change: [number, number];
  operation: Operation;
  title: string;
  meaning?: string;
  reasons: string[];
  sourceIds: string[];
  origin: 'grammar' | 'context';
}

function changedRange(before: string, after: string): [number, number] {
  let start = 0;
  let end = after.length;
  let oldEnd = before.length;
  while (start < before.length && start < end && before[start] === after[start]) start++;
  while (oldEnd > start && end > start && before[oldEnd - 1] === after[end - 1]) {
    oldEnd--;
    end--;
  }
  return [start, end];
}

function frame(before: string, after: string, operation: Operation, title: string,
  reasons: (string | undefined)[] = [], meaning?: string, sourceIds: string[] = []): FormationFrame {
  return { before, after, operation, title, change: changedRange(before, after), origin: 'grammar',
    meaning, reasons: [...new Set(reasons.filter((reason): reason is string => !!reason))], sourceIds };
}

const comparable = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+$/u, '');

export function formationFrames(
  form: StructuredWordForm, grammar: Grammar, reading: WordFormReading | undefined,
  occurrence?: WordContextProjection['occurrence'], overlayToken?: KazakhContextToken,
): FormationFrame[] {
  const author = (overlayToken ?? occurrence?.overlay?.token)?.card.formationAtSamePosition;
  const info = reading && !reading.model ? readingExplanation(grammar, reading) : undefined;
  const matchesOverlay = !reading || (!reading.constructionId && occurrence?.selectedId === info?.id &&
    (!occurrence?.conflict || occurrence.fused));
  if (author?.length && matchesOverlay && ['stem', 'lexical_unit'].includes(author[0].function) &&
    comparable(author.at(-1)!.surfaceAtStep) === comparable(form.text)) {
    const conditions = occurrence && overlayConditions(occurrence);
    return author.map((step, index) => {
      const before = author[index - 1]?.surfaceAtStep ?? '';
      const topic = kazakhTopic(step.knowledgeId);
      const local = info?.formation.flat().find(item => item.part.ruleId === step.function ||
        item.part.termId === step.function);
      return { ...frame(before, step.surfaceAtStep, index === 0 ? 'base' : before === step.surfaceAtStep ? 'zero' :
        step.underlying?.length ? 'fusion' : step.surfaceAtStep.startsWith(before) ? 'append' : 'alternate',
      index === 0 ? 'Исходная основа' : local?.title ?? topic?.titleRu ?? 'Изменение формы',
      [...(conditions?.[index] ?? []), local?.part.note, topic?.layers.recognition,
        step.underlying?.length ? `${step.underlying.join(' + ')} → ${step.addedSurface}` : undefined],
      local?.meaning, topic?.sources.map(source => source.sourceId) ?? local?.sourceIds), origin: 'context' };
    });
  }

  if (!info || !info.formation[0]?.length || (occurrence?.conflict && occurrence.selectedId !== info.id)) return [];
  const result: FormationFrame[] = [];
  let current = '';
  for (const [wordIndex, segments] of info.formation.entries()) {
    const root = segments[0]?.part;
    if (!root?.text || (root.termId !== 'root' && root.termId !== 'auxiliary' && root.kind !== 'root')) return [];
    const next = segments[1]?.part;
    const exception = grammar.rules.get(next?.ruleId ?? '')?.exceptions.find(item =>
      item.lemma === reading?.lemma && item.surfaceStem === root.text && item.surfaceVariant === next?.text);
    const lexeme = grammar.lexemes.find(item => item.lemma === reading?.lemma);
    const base = exception?.stem ?? (root.note && next ? lexeme?.stem : undefined) ?? root.text;
    // A marked spelling change with no known earlier stem is not a full trace.
    if (root.note && !exception && !lexeme && next && base === root.text) return [];
    const prefix = wordIndex ? current + (form.text.match(/\s+/gu)?.[wordIndex - 1] ?? ' ') : '';
    const initial = prefix + base;
    result.push(frame(current, initial, wordIndex ? 'join' : 'base',
      wordIndex ? 'Соединение с вспомогательным глаголом' : 'Исходная основа',
      wordIndex ? [root.meaning, info.construction && 'Оба компонента образуют единое сказуемое.'] : [],
      wordIndex ? info.meaning : root.translation, wordIndex ? info.construction?.sourceIds : undefined));
    current = initial;
    for (const [index, item] of segments.slice(1).entries()) {
      const part = item.part;
      const after = prefix + item.stem + part.text;
      const operation = part.text === '' ? 'zero' : !after.startsWith(current) ||
        (index === 0 && !!exception) ? (exception ? 'fusion' : 'alternate') : 'append';
      result.push(frame(current, after, operation, item.title ?? 'Изменение формы',
        [...item.conditions, part.note], item.meaning, item.sourceIds));
      current = after;
    }
  }
  if (comparable(current) !== comparable(form.text)) return [];
  // Remap capitalization to the source when the last step is the full surface.
  const surface = form.text.replace(/[^\p{L}\p{N}]+$/u, '');
  return result.map(item => surface[0] && surface[0] !== current[0] && item.after[0] === current[0]
    ? { ...item, before: item.before ? surface[0] + item.before.slice(1) : '', after: surface[0] + item.after.slice(1) }
    : item);
}

export function projectWordStudy(context: WordFormContext) {
  const grammar = grammarFor(context.language);
  return grammar ? { grammar, ...wordExplanation(context) } : undefined;
}
