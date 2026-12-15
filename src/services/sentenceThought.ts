/**
 * UI-01D2. Whole-sentence constructor: dependent changes of a sentence.
 *
 * The learner changes the thought (who acts, time, affirmation/negation, whose
 * object) clause by clause. A plan maps each intent to the positions that
 * depend on it: the subject, the personal ending of its own predicate, the
 * possessive ending of an object that belongs to the actor and the genitive
 * pronoun that agrees with it. Every new form is built by the D1 synthesis
 * (wordFormGrammar.synthesizeForm) and read back by the same analyzer in the
 * new sentence. Positions outside the plan are never touched, and the source
 * sentence is never mutated. What the base does not describe is returned as a
 * reasoned limit (knowledgeLimits.ts), not as a form.
 */
import type { Sentence, Token } from '../models/types';
import {
  adjacentConstructions, choiceConditions, grammarFor, pronounForm, sentenceWordReadings, synthesisLexeme, synthesizeForm,
  type Grammar, type WordFormReading, type WordFormSegment,
} from './wordFormGrammar';
import { ACTORS, type ActorId } from './wordThought';
import { knowledgeLimit } from './knowledgeLimits';
import {
  findRussianVerb, replaceRussianPossessive, RUSSIAN_ANIMATE_SUBJECTS, russianSubjectGender, russianSubjectKey,
  type RussianGenderNumber, type RussianOwner, type RussianSentenceVerb,
} from './russianPhrase';

export type Tense = 'presentFuture' | 'definitePast';
export type Polarity = 'affirmative' | 'negative';
/** `source` keeps the noun subject of the original sentence. */
export type ClauseActor = ActorId | 'source';
export interface ClauseState { actor: ClauseActor; tense: Tense; polarity: Polarity }
export interface SentenceState { clauses: ClauseState[]; possession: Record<number, 'follow' | 'keep'> }
export type SentenceStatus = 'supported' | 'alternatives' | 'insufficient' | 'incompatible';
export type Axis = 'actor' | 'tense' | 'polarity' | 'possession';

export interface Boundary { reason: string; limitId?: string }

interface Predicate {
  kind: 'finite' | 'compound' | 'copula';
  /** Token indices of the whole predicate group. */
  indices: number[];
  /** Token that carries the personal ending (finite verb or auxiliary). */
  head: number;
  lemma: string;
  stem: string;
  reading: WordFormReading;
  tense?: Tense;
  polarity: Polarity;
  /** The construction (compound) or the nominal part (copula). */
  partner?: number;
  ru?: { verb: RussianSentenceVerb; past?: RussianGenderNumber };
}

interface Possessive {
  index: number;
  lemma: string;
  chain: string[];
  rule: string;
  genitive?: number;
  ambiguous: boolean;
}

export interface ClausePlan {
  id: number;
  tokens: number[];
  conjunctions: number[];
  subject?: { index: number; kind: 'pronoun' | 'noun'; group: number[]; dependents: number[]; plural: boolean };
  predicate?: Predicate;
  /** Structural reason why nothing in this clause can change. */
  boundary?: Boundary;
  axes: Record<'actor' | 'tense' | 'polarity', Boundary | true>;
  possessives: Possessive[];
  timeWords: { index: number; lemma: string; ru: string; tenses: Tense[]; evidence: string }[];
}

export interface SentenceSubject {
  grammar: Grammar;
  sentence: Sentence;
  spans: [number, number][];
  /** A comma, semicolon or colon follows the token in the source text. */
  commaAfter: boolean[];
  clauses: ClausePlan[];
  initial: SentenceState;
}

export interface Reason {
  axis?: Axis;
  /** A consequence of another change rather than the chosen intent itself. */
  dependent?: boolean;
  text: string;
  conditions: string[];
  termId?: string;
}

export interface SentenceChange {
  index: number;
  clause: number;
  kind: 'subject' | 'predicate' | 'auxiliary' | 'possessive' | 'genitive';
  title: string;
  before: string;
  after: string;
  oldRange: [number, number];
  newRange: [number, number];
  /** Intent → relation → rule, in reading order. */
  chain: string[];
  reasons: Reason[];
  verified: boolean;
  /** Reading of the new form, for its morpheme matrix. */
  reading?: WordFormReading;
}

export interface Fragment { text: string; slot?: string; placeholder?: boolean }

export interface SentenceResult {
  status: SentenceStatus;
  pristine: boolean;
  thought: Fragment[];
  /** New sentence; absent when the result would not be a complete verified sentence. */
  text?: string;
  translation?: { text: string; origin: string; complete: boolean };
  changes: SentenceChange[];
  unchanged: string[];
  limits: string[];
  limitIds: string[];
  alternatives: { label: string; note: string; apply: { clause?: number; patch?: Partial<ClauseState>; possession?: Record<number, 'follow' | 'keep'> } }[];
  checks: { index: number; text: string; ok: boolean; how: string }[];
}

// ---------------------------------------------------------------------------
// Registries: pronouns, temporal words. Evidence is a sentence of the base.

const PRONOUN_ACTORS: Record<string, ActorId> = { мен: 'i', сен: 'you', ол: 'he', біз: 'we', сіз: 'youPolite', сендер: 'youPlural', сіздер: 'youPolitePlural', олар: 'they' };
const GENITIVE_PRONOUNS: Record<string, string> = { менің: 'мен', сенің: 'сен', оның: 'ол', біздің: 'біз', сіздің: 'сіз', сендердің: 'сендер', сіздердің: 'сіздер', олардың: 'олар' };
const QUESTION_PARTICLES = new Set(['ма', 'ме', 'ба', 'бе', 'па', 'пе']);

export const TIME_WORDS: readonly { lemma: string; ru: string; tenses: Tense[]; evidence: string }[] = [
  { lemma: 'кеше', ru: 'вчера', tenses: ['definitePast'], evidence: 'Кеше фермер қалаға барды.' },
  { lemma: 'ертең', ru: 'завтра', tenses: ['presentFuture'], evidence: 'Сен ертең маған келесің бе?' },
];

export const TENSE_LABELS: Record<Tense, string> = { presentFuture: 'настоящее-будущее', definitePast: 'прошедшее' };
export const POLARITY_LABELS: Record<Polarity, string> = { affirmative: 'утверждение', negative: 'отрицание' };
/** Who owns the object, named by its possessive ending. */
const OWNER_LABELS: Record<string, string> = {
  poss1: '«мой» (мен)', poss2: '«твой» (сен)', poss2polite: '«ваш» (сіз)', poss1plural: '«наш» (біз)', poss3: '«его», «её» или «их» (ол, олар)',
};
const RUSSIAN_OWNER: Record<string, RussianOwner> = { poss1: 'my', poss2: 'your', poss2polite: 'yourPlural', poss1plural: 'our' };
const OWN_FORMS = /(^|\s)сво(й|я|[её]|и|его|ей|ему|им|ими|их|ю|[её]м)(\s|$)/iu;
const PERSON_RULE: Record<Tense, string> = { presentFuture: 'personPresent', definitePast: 'personPast' };
const THIRD = '3-е лицо: ол или олар.';

const split = (text: string) => {
  const match = text.match(/^([^\p{L}\p{N}]*)([\s\S]*?)([^\p{L}\p{N}]*)$/u)!;
  return { lead: match[1], core: match[2], trail: match[3] };
};
const low = (text: string) => split(text).core.toLocaleLowerCase();
const capitalize = (text: string) => text ? text[0].toLocaleUpperCase() + text.slice(1) : text;
const keepCase = (source: string, text: string) => source[0] && source[0] === source[0].toLocaleUpperCase() && source[0] !== source[0].toLocaleLowerCase()
  ? capitalize(text) : text;
const ids = (reading: WordFormReading) => reading.words.map(word => word.map(part => part.ruleId ?? (part.termId === 'root' ? 'root' : part.termId ?? '')).join('+')).join(' ');
const termTitle = (grammar: Grammar, id?: string) => grammar.terms.get(grammar.morphemes.get(id ?? '')?.termId ?? id ?? '')?.title ?? id ?? '';
const actorOf = (id: ClauseActor) => id === 'source' ? undefined : ACTORS.find(item => item.id === id)!;
const meaningOf = (id: ClauseActor) => actorOf(id)?.agreement ?? THIRD;
const limitText = (id: string) => knowledgeLimit(id)?.statement ?? id;

export function tokenSpans(sentence: string, tokens: Token[]): [number, number][] {
  let cursor = 0;
  return tokens.map(token => {
    const at = sentence.indexOf(token.text, cursor);
    const start = at >= 0 ? at : cursor;
    const end = at >= 0 ? at + token.text.length : cursor;
    cursor = end;
    return [start, end];
  });
}

/** Grammatical bases: explicit clauseIndex, otherwise conjunctions and commas; parts without a predicate join the next one. */
export function sentenceClauses(tokens: Token[], commaAfter: boolean[] = tokens.map(token => /[,;:]$/u.test(token.text.trim()))): number[][] {
  let groups: number[][] = [];
  if (tokens.some(token => token.clauseIndex !== undefined)) {
    const byClause = new Map<number, number[]>();
    let last = tokens.find(token => token.clauseIndex !== undefined)!.clauseIndex!;
    tokens.forEach((token, i) => {
      last = token.clauseIndex ?? last;
      byClause.set(last, [...(byClause.get(last) ?? []), i]);
    });
    groups = [...byClause.values()];
  } else {
    let current: number[] = [];
    tokens.forEach((token, i) => {
      if (token.role === 'Conjunction' && current.length) { groups.push(current); current = []; }
      current.push(i);
      if (commaAfter[i]) { groups.push(current); current = []; }
    });
    if (current.length) groups.push(current);
  }
  const hasPredicate = (group: number[]) => group.some(i => tokens[i].role === 'Predicate');
  const merged: number[][] = [];
  for (const group of groups) {
    const previous = merged.at(-1);
    if (previous && !hasPredicate(previous)) merged[merged.length - 1] = [...previous, ...group];
    else merged.push(group);
  }
  if (merged.length > 1 && !hasPredicate(merged.at(-1)!)) { const last = merged.pop()!; merged[merged.length - 1].push(...last); }
  return merged;
}

const readingsAt = (sentence: string, tokens: Token[], index: number, token = tokens[index]) =>
  sentenceWordReadings({ token, sentence, language: 'kz', tokens, index } as never).filter(reading => !reading.model);

function finiteReadings(sentence: string, tokens: Token[], index: number) {
  return readingsAt(sentence, tokens, index).filter(reading => reading.words.length === 1 &&
    reading.words[0].some(part => part.termId === 'person') && !!reading.ruleId && reading.ruleId in PERSON_RULE);
}

function analyzePredicate(grammar: Grammar, sentence: Sentence, group: number[], actorMeaning?: string): Predicate | Boundary {
  const tokens = sentence.words;
  const text = sentence.sentence;
  const finite = (index: number): Predicate | Boundary => {
    const all = finiteReadings(text, tokens, index);
    const matching = actorMeaning ? all.filter(reading => reading.words[0].at(-1)?.meaning === actorMeaning) : all;
    const readings = matching.length ? matching : all;
    if (!readings.length) {
      const other = readingsAt(text, tokens, index).find(reading => grammar.morphemes.get(reading.ruleId ?? '')?.slot === 'tense');
      return other
        ? { reason: `Сказуемое «${low(tokens[index].text)}» стоит во времени «${termTitle(grammar, other.ruleId)}». В D2 преобразуются настоящее-будущее и прошедшее на -ды.` }
        : { reason: `Сказуемое «${low(tokens[index].text)}» не читается локальным анализатором как личная форма глагола. ${limitText('non-finite-predicate')}`, limitId: 'non-finite-predicate' };
    }
    if (new Set(readings.map(ids)).size > 1) return { reason: `У сказуемого «${low(tokens[index].text)}» несколько чтений. Выберите чтение в карточке слова; автоматически предложение не меняется.` };
    const reading = readings[0];
    const lemma = reading.lemma ?? '';
    const root = reading.words[0][0];
    const known = grammar.lexemes.find(item => item.lemma === lemma && item.kind === 'verb');
    const stem = known?.stem ?? root.text;
    const base = lemma.replace(/ю$/u, 'й').replace(/у$/u, '');
    if (!known && (/[бгғ]$/u.test(base) || (stem !== base && stem !== base + 'ы' && stem !== base + 'і'))) {
      return { reason: `У глагола ${lemma} основа ${stem} отличается от ${base}. ${limitText('verb-stem-alternation')}`, limitId: 'verb-stem-alternation' };
    }
    return { kind: 'finite', indices: [index], head: index, lemma, stem, reading, tense: reading.ruleId as Tense,
      polarity: reading.words[0].some(part => part.ruleId === 'negation') ? 'negative' : 'affirmative' };
  };
  const particle = group.find(i => tokens[i].label === 'Particle' || QUESTION_PARTICLES.has(low(tokens[i].text)));
  const next = tokens[group.at(-1)! + 1];
  if (particle !== undefined || (next && (next.role === 'Particle' || QUESTION_PARTICLES.has(low(next.text))))) {
    return { reason: `Вопросительная частица «${low(tokens[particle ?? group.at(-1)! + 1].text)}» стоит после сказуемого и согласуется с ним. ${limitText('question-particle')}`, limitId: 'question-particle' };
  }
  if (group.length === 1) return finite(group[0]);
  if (group.length === 2) {
    const [first, second] = group;
    const construction = adjacentConstructions(grammar, tokens[first], tokens[second])
      .filter(reading => !actorMeaning || reading.words[1].at(-1)?.meaning === actorMeaning)[0];
    if (construction) {
      const aux = construction.words[1];
      return { kind: 'compound', indices: group, head: second, partner: first, lemma: aux[0].text + 'у', stem: aux[0].text, reading: construction,
        polarity: 'affirmative' };
    }
    const copula = finite(second);
    if ('kind' in copula && tokens[first].label !== 'Verb' && !/verb/iu.test(tokens[first].label)) return { ...copula, kind: 'copula', indices: group, partner: first };
    return 'kind' in copula ? { reason: `Сказуемое из двух слов «${group.map(i => low(tokens[i].text)).join(' ')}» не распознано как описанная конструкция.` } : copula;
  }
  return { reason: `Сказуемое из ${group.length} слов не описано в локальной базе как одна конструкция.` };
}

/** Clause plans for a Kazakh sentence: subject, predicate, dependent possessives and the axes they allow. */
export function sentenceThoughtSubject(sentence: Sentence): SentenceSubject | undefined {
  const grammar = grammarFor(sentence.language);
  if (!grammar || grammar.language !== 'kz' || !sentence.words.length) return undefined;
  const tokens = sentence.words;
  const spans = tokenSpans(sentence.sentence, tokens);
  const commaAfter = spans.map(([, end], i) => /[,;:]/u.test(sentence.sentence.slice(end, spans[i + 1]?.[0] ?? sentence.sentence.length)));
  const clauses: ClausePlan[] = [];
  const initial: SentenceState = { clauses: [], possession: {} };
  sentenceClauses(tokens, commaAfter).forEach((clauseTokens, id) => {
    const conjunctions = clauseTokens.filter(i => tokens[i].role === 'Conjunction');
    const plan: ClausePlan = { id, tokens: clauseTokens, conjunctions, axes: { actor: true, tense: true, polarity: true }, possessives: [], timeWords: [] };
    const block = (boundary: Boundary) => { plan.boundary = boundary; plan.axes = { actor: boundary, tense: boundary, polarity: boundary }; };
    // Predicate groups: consecutive predicate tokens.
    const groups: number[][] = [];
    clauseTokens.forEach(i => {
      if (tokens[i].role !== 'Predicate') return;
      const last = groups.at(-1);
      if (last && last.at(-1) === i - 1) last.push(i); else groups.push([i]);
    });
    const subjects = clauseTokens.filter(i => tokens[i].role === 'Subject');
    let actor: ClauseActor = 'he';
    if (subjects.length === 1) {
      const index = subjects[0];
      const pronoun = PRONOUN_ACTORS[low(tokens[index].text)];
      const links = (sentence.syntaxLinks ?? []).filter(link => link.kind === 'modifier' && link.head.includes(index)).flatMap(link => link.dependent);
      const dependents = [...new Set([...clauseTokens.filter(i => tokens[i].role === 'Attribute_Subject'), ...links])].sort((a, b) => a - b);
      const plural = pronoun ? ['we', 'youPlural', 'youPolitePlural', 'they'].includes(pronoun)
        : /(?:лар|лер|дар|дер|тар|тер)$/u.test(low(tokens[index].text)) || russianSubjectGender(tokens[index].translation) === 'pl';
      plan.subject = { index, kind: pronoun ? 'pronoun' : 'noun', group: [...dependents.filter(i => i < index), index], dependents, plural };
      actor = pronoun ? (pronoun === 'he' && /^она$/iu.test(tokens[index].translation?.trim() ?? '') ? 'she' : pronoun) : 'source';
      const word = low(tokens[index].text);
      const ru = tokens[index].translation?.trim() || word;
      if (!pronoun && dependents.length) plan.axes.actor = { reason: `У подлежащего «${word}» есть зависимое слово «${dependents.map(i => low(tokens[i].text)).join(' ')}». При замене личным местоимением его пришлось бы удалить, а связь определения с местоимением не описана. Кто действует, здесь не меняется.` };
      else if (!pronoun && !RUSSIAN_ANIMATE_SUBJECTS.has(russianSubjectKey(ru))) plan.axes.actor = russianSubjectGender(ru)
        ? { reason: `Подлежащее «${word}» (${ru}) не называет лицо. Замена его личным местоимением изменила бы смысл предложения, поэтому не предлагается.` }
        : { reason: `Слова «${ru}» нет в словаре подлежащих конструктора: неизвестно, называет ли оно лицо. ${limitText('lexical-coverage')}`, limitId: 'lexical-coverage' };
    }
    if (subjects.length > 1) block({ reason: `В части предложения несколько подлежащих (${subjects.map(i => low(tokens[i].text)).join(', ')}). Согласование с ними не описано.` });
    else if (!groups.length) block({ reason: 'В части предложения нет сказуемого.' });
    else if (groups.length > 1) block({ reason: `В части предложения ${groups.length} сказуемых (${groups.map(group => group.map(i => low(tokens[i].text)).join(' ')).join(', ')}); границы вложенной части не размечены.`, limitId: 'non-finite-predicate' });
    else {
      const predicate = analyzePredicate(grammar, sentence, groups[0], subjects.length ? meaningOf(actor) : undefined);
      if ('kind' in predicate) {
        plan.predicate = predicate;
        if (!plan.subject) {
          const meaning = predicate.reading.words.at(-1)?.at(-1)?.meaning;
          actor = ACTORS.find(item => item.agreement === meaning && item.id !== 'she')?.id ?? 'he';
        }
        if (predicate.kind === 'compound') plan.axes.tense = plan.axes.polarity = { reason: limitText('compound-predicate'), limitId: 'compound-predicate' };
        if (predicate.kind === 'copula' && plan.axes.actor === true) plan.axes.actor = { reason: `Именная часть «${low(tokens[predicate.partner!].text)}» в переводе согласуется с подлежащим; такое согласование не описано. Время и отрицание связки меняются.`, limitId: 'lexical-coverage' };
        const ru = predicate.kind === 'compound' ? tokens[predicate.partner!].translation : tokens[predicate.head].translation;
        const found = findRussianVerb(ru);
        if (found) predicate.ru = { verb: found.verb, past: found.past };
      } else block(predicate);
    }
    // Objects whose owner coincides with the source actor. The owner is an independent axis: after a change
    // of the actor it stays as in the source unless the learner states the identity («свой»).
    const ownRule = actor === 'source' ? 'poss3' : actorOf(actor)?.possessive;
    if (plan.predicate) for (const index of clauseTokens) {
      if (tokens[index].role !== 'Object') continue;
      const reading = readingsAt(sentence.sentence, tokens, index).find(item => item.termId === 'noun' && item.words.length === 1 && !!item.lemma);
      const part = reading?.words[0].find(item => item.termId === 'possessive');
      if (!reading || !part?.ruleId || part.ruleId !== ownRule || !synthesisLexeme(grammar, reading.lemma!, 'noun')) continue;
      const previous = tokens[index - 1];
      const genitive = previous && GENITIVE_PRONOUNS[low(previous.text)] && clauseTokens.includes(index - 1) ? index - 1 : undefined;
      const possessive: Possessive = { index, lemma: reading.lemma!, chain: reading.words[0].slice(1).map(item => item.ruleId ?? ''), rule: part.ruleId,
        genitive, ambiguous: part.ruleId === 'poss3' };
      plan.possessives.push(possessive);
      initial.possession[index] = 'keep';
    }
    for (const index of clauseTokens) {
      const word = TIME_WORDS.find(item => item.lemma === low(tokens[index].text));
      if (word) plan.timeWords.push({ index, ...word });
    }
    clauses.push(plan);
    initial.clauses.push({ actor, tense: plan.predicate?.tense ?? 'presentFuture', polarity: plan.predicate?.polarity ?? 'affirmative' });
  });
  return { grammar, sentence, spans, commaAfter, clauses, initial };
}

// ---------------------------------------------------------------------------
// Realization of one state.

interface Built { text: string; reading: WordFormReading; verified: boolean }

function buildPredicate(subject: SentenceSubject, plan: ClausePlan, state: ClauseState): Built | Boundary {
  const { grammar } = subject;
  const predicate = plan.predicate!;
  const meaning = meaningOf(state.actor);
  if (predicate.kind === 'compound') {
    const lexeme = { lemma: predicate.lemma, stem: predicate.stem, kind: 'verb' as const };
    const personId = grammar.constructions.find(item => item.id === predicate.reading.constructionId)?.personId ?? 'personOther';
    const aux = synthesizeForm(grammar, lexeme, [{ id: personId, meaning }]);
    if (aux.status !== 'supported') return { reason: aux.reason };
    const tokens = subject.sentence.words;
    const verified = adjacentConstructions(grammar, tokens[predicate.partner!], { ...tokens[predicate.head], text: aux.text })
      .some(reading => reading.constructionId === predicate.reading.constructionId && reading.words[1].at(-1)?.meaning === meaning);
    return { text: aux.text, reading: aux.reading, verified };
  }
  const lexeme = synthesisLexeme(grammar, predicate.lemma, 'verb', predicate.stem);
  if (!lexeme) return { reason: `Для глагола ${predicate.lemma} нет основы синтеза.` };
  const chain = [...(state.polarity === 'negative' ? [{ id: 'negation' }] : []), { id: state.tense }, { id: PERSON_RULE[state.tense], meaning }];
  const built = synthesizeForm(grammar, lexeme, chain);
  if (built.status !== 'supported') return { reason: built.reason };
  return { text: built.text, reading: built.reading, verified: built.verified };
}

const slotOf = (grammar: Grammar, part?: WordFormSegment) => grammar.morphemes.get(part?.ruleId ?? '')?.slot;
const mark = (part?: WordFormSegment) => !part ? 'нет' : part.text ? `-${part.text}` : '∅';

/** Separate reasons for the person, tense and negation slots of one verb: independent changes are never merged. */
function predicateReasons(grammar: Grammar, before: WordFormSegment[], after: WordFormSegment[], changed: Record<'actor' | 'tense' | 'polarity', boolean>,
  state: ClauseState, subjectWord?: string): Reason[] {
  const reasons: Reason[] = [];
  const find = (parts: WordFormSegment[], slot: string) => parts.find(part => slotOf(grammar, part) === slot);
  const condition = (part: WordFormSegment | undefined) => {
    if (!part) return [];
    const index = after.indexOf(part);
    return choiceConditions(grammar, part, after.slice(0, index).map(item => item.text).join(''), after[index - 1]?.ruleId);
  };
  const negBefore = find(before, 'negation');
  const negAfter = find(after, 'negation');
  if (!!negBefore !== !!negAfter || negBefore?.text !== negAfter?.text) reasons.push(changed.polarity
    ? { axis: 'polarity', termId: 'negation', conditions: condition(negAfter),
      text: negAfter ? `Отрицание: суффикс ${mark(negAfter)} перед окончанием времени.` : `Утверждение: суффикс отрицания ${mark(negBefore)} убран.` }
    : { axis: 'polarity', dependent: true, termId: 'negation', conditions: condition(negAfter), text: `Вариант отрицания ${mark(negBefore)} → ${mark(negAfter)} выбран по последнему звуку основы.` });
  const tenseBefore = find(before, 'tense');
  const tenseAfter = find(after, 'tense');
  if (tenseBefore?.ruleId !== tenseAfter?.ruleId) reasons.push({ axis: 'tense', termId: grammar.morphemes.get(tenseAfter?.ruleId ?? '')?.termId,
    conditions: condition(tenseAfter), text: `Время: ${termTitle(grammar, tenseAfter?.ruleId).toLocaleLowerCase()}, суффикс ${mark(tenseAfter)} вместо ${mark(tenseBefore)}.` });
  else if (tenseBefore?.text !== tenseAfter?.text) reasons.push({ axis: 'tense', dependent: true, termId: grammar.morphemes.get(tenseAfter?.ruleId ?? '')?.termId,
    conditions: condition(tenseAfter), text: `Суффикс времени ${mark(tenseBefore)} → ${mark(tenseAfter)}. Время не менялось: ${negAfter && !negBefore
      ? `после отрицания ${mark(negAfter)} основа оканчивается гласной`
      : negBefore && !negAfter ? 'без отрицания перед суффиксом стоит согласный основы' : 'другой последний звук основы'}, поэтому выбран другой вариант.` });
  const personBefore = find(before, 'person');
  const personAfter = find(after, 'person');
  if (personBefore?.meaning !== personAfter?.meaning) reasons.push({ axis: 'actor', termId: 'person', conditions: condition(personAfter),
    text: `Лицо: сказуемое согласуется с ${subjectWord ? `подлежащим «${subjectWord}»` : 'действующим лицом'} — ${(personAfter?.meaning ?? THIRD).replace(/\.$/u, '')}, окончание ${mark(personAfter)}.` });
  if (personBefore?.ruleId !== personAfter?.ruleId) reasons.push({ axis: 'tense', dependent: true, termId: 'person', conditions: [],
    text: `Ряд личных окончаний сменился вместе со временем: ${state.tense === 'definitePast' ? 'после -ды/-ті — краткие окончания (-м, -ң, -қ/-к)' : 'в настоящем-будущем — полные окончания (-мын, -сың, -ды)'}.` });
  else if (personBefore?.meaning === personAfter?.meaning && personBefore?.text !== personAfter?.text) reasons.push({ axis: 'actor', dependent: true, termId: 'person',
    conditions: condition(personAfter), text: `Вариант личного окончания ${mark(personBefore)} → ${mark(personAfter)} выбран по гармонии гласных.` });
  return reasons;
}

function nounReasons(grammar: Grammar, before: WordFormSegment[], after: WordFormSegment[], owner: string): Reason[] {
  const reasons: Reason[] = [];
  const find = (parts: WordFormSegment[], slot: string) => parts.find(part => slotOf(grammar, part) === slot);
  if (before[0]?.text !== after[0]?.text) reasons.push({ dependent: true, axis: 'possession', conditions: [], termId: 'root',
    text: after[0]?.note ?? `Основа ${before[0]?.text} → ${after[0]?.text} перед другим звуком окончания.` });
  for (const slot of ['possession', 'case'] as const) {
    const old = find(before, slot);
    const next = find(after, slot);
    if (old?.text === next?.text && old?.ruleId === next?.ruleId) continue;
    const index = next ? after.indexOf(next) : -1;
    const conditions = next && index > 0 ? choiceConditions(grammar, next, after.slice(0, index).map(part => part.text).join(''), after[index - 1]?.ruleId) : [];
    reasons.push(slot === 'possession'
      ? { axis: 'possession', termId: 'possessive', conditions, text: `Принадлежность: владелец — ${owner}, окончание ${mark(next)} вместо ${mark(old)}.` }
      : { axis: 'possession', dependent: true, termId: grammar.morphemes.get(next?.ruleId ?? '')?.termId, conditions,
        text: `Падеж не менялся (${termTitle(grammar, next?.ruleId).toLocaleLowerCase()}): после нового окончания принадлежности выбран вариант ${mark(next)}.` });
  }
  return reasons;
}

const RU_PERSON: Record<ActorId, number> = { i: 0, you: 1, he: 2, she: 2, we: 3, youPolite: 4, youPlural: 4, youPolitePlural: 4, they: 5 };
/** «читал(а)», «вернулся(-ась)», «шёл(-ла)»: the speaker's gender is not known. */
const pastEitherGender = (verb: RussianSentenceVerb) => {
  const { m, f } = verb.past;
  let common = 0;
  while (common < m.length && m[common] === f[common]) common++;
  return common === m.length ? `${m}(${f.slice(common)})` : `${m}(-${f.slice(common)})`;
};
const ruTranslation = (token: Token) => {
  const text = token.translation?.trim() ?? '';
  return /^\(.*\)$/u.test(text) ? '' : text;
};

export function realizeSentence(subject: SentenceSubject, state: SentenceState): SentenceResult {
  const { grammar, sentence, spans, clauses } = subject;
  const tokens = sentence.words;
  const texts = tokens.map(token => token.text);
  const changes: Omit<SentenceChange, 'oldRange' | 'newRange'>[] = [];
  const limits: string[] = [];
  const limitIds = new Set<string>();
  const unchanged: string[] = [];
  const alternatives: SentenceResult['alternatives'] = [];
  const thought: Fragment[] = [];
  const ruClauses: string[] = [];
  let incompatible = false;
  let insufficient = false;
  let ambiguous = false;
  let ruComplete = true;
  const pristine = JSON.stringify(state) === JSON.stringify(subject.initial);
  const block = (text: string, limitId?: string) => { insufficient = true; limits.push(text); if (limitId) limitIds.add(limitId); };

  clauses.forEach((plan, c) => {
    const now = state.clauses[c];
    const was = subject.initial.clauses[c];
    const changed = { actor: now.actor !== was.actor, tense: now.tense !== was.tense, polarity: now.polarity !== was.polarity };
    const any = changed.actor || changed.tense || changed.polarity;
    const actor = actorOf(now.actor);
    const fromActor = actorOf(was.actor);
    const intent = (axis: 'actor' | 'tense' | 'polarity') => axis === 'actor'
      ? `Кто действует: ${fromActor?.label ?? low(tokens[plan.subject?.index ?? 0].text)} → ${actor?.label ?? low(tokens[plan.subject!.index].text)}`
      : axis === 'tense' ? `Время: ${TENSE_LABELS[was.tense]} → ${TENSE_LABELS[now.tense]}` : `${POLARITY_LABELS[was.polarity]} → ${POLARITY_LABELS[now.polarity]}`;
    const clauseText = plan.tokens.map(i => low(tokens[i].text)).filter(Boolean).join(' ');

    // Kazakh: subject, predicate, possessives.
    let subjectWord = plan.subject ? low(tokens[plan.subject.index].text) : undefined;
    if (any && !plan.predicate) {
      const boundary = plan.boundary ?? { reason: `В части «${clauseText}» нет сказуемого, которое можно изменить.` };
      block(boundary.reason, boundary.limitId);
    }
    if (any && plan.predicate) {
      if (changed.actor && plan.subject) {
        const index = plan.subject.index;
        if (now.actor === 'source') {
          texts[index] = tokens[index].text;
        } else if (plan.subject.kind === 'noun' && plan.subject.dependents.length) {
          block(`У подлежащего «${low(tokens[index].text)}» есть зависимое слово «${plan.subject.dependents.map(i => low(tokens[i].text)).join(' ')}». При замене местоимением его пришлось бы удалить; такое изменение не выполняется.`);
          alternatives.push({ label: `вернуть «${low(tokens[index].text)}»`, note: 'Подлежащее исходного предложения.', apply: { clause: c, patch: { actor: 'source' } } });
        } else {
          const { lead, trail } = split(tokens[index].text);
          texts[index] = lead + keepCase(tokens[index].text, actor!.kz) + trail;
          subjectWord = actor!.kz;
          changes.push({ index, clause: c, kind: 'subject', title: 'Подлежащее', before: tokens[index].text, after: texts[index],
            chain: [intent('actor'), 'Подлежащее называет действующее лицо', `${low(tokens[index].text)} → ${actor!.kz}`],
            reasons: [{ axis: 'actor', termId: 'person', conditions: [], text: plan.subject.kind === 'noun'
              ? `Существительное «${low(tokens[index].text)}» заменено личным местоимением ${actor!.kz}: выбрано другое действующее лицо.`
              : `Личное местоимение подлежащего: ${actor!.kz} (${actor!.agreement.replace(/\.$/u, '')}).` }], verified: true });
        }
      } else if (changed.actor && !plan.subject) unchanged.push(`Подлежащее в части «${clauseText}» не названо: лицо видно только по окончанию сказуемого.`);

      const axisBlocked = (['actor', 'tense', 'polarity'] as const).find(axis => changed[axis] && plan.axes[axis] !== true);
      if (axisBlocked) {
        const boundary = plan.axes[axisBlocked] as Boundary;
        block(boundary.reason, boundary.limitId);
      } else {
        for (const word of plan.timeWords) if (!word.tenses.includes(now.tense)) {
          incompatible = true;
          limits.push(`Обстоятельство «${low(tokens[word.index].text)}» (${word.ru}) требует времени «${word.tenses.map(tense => TENSE_LABELS[tense]).join(', ')}». Сочетание с временем «${TENSE_LABELS[now.tense]}» несовместимо. Основание: «${word.evidence}».`);
          alternatives.push({ label: `вернуть время: ${TENSE_LABELS[was.tense]}`, note: 'Время исходного предложения.', apply: { clause: c, patch: { tense: was.tense } } });
        }
        const predicate = plan.predicate;
        const built = buildPredicate(subject, plan, now);
        if (!('text' in built)) block(built.reason, built.limitId);
        else {
          const index = predicate.head;
          const original = tokens[index].text;
          const { lead, trail } = split(original);
          const beforeParts = predicate.kind === 'compound' ? predicate.reading.words[1] : predicate.reading.words[0];
          const afterParts = built.reading.words[0];
          texts[index] = lead + keepCase(original, built.text) + trail;
          if (low(original) !== built.text) {
            const reasons = predicateReasons(grammar, beforeParts, afterParts, changed, now, subjectWord);
            changes.push({ index, clause: c, kind: predicate.kind === 'compound' ? 'auxiliary' : 'predicate',
              title: predicate.kind === 'compound' ? 'Вспомогательный глагол сказуемого' : 'Сказуемое',
              before: original, after: texts[index],
              chain: [...(['actor', 'tense', 'polarity'] as const).filter(axis => changed[axis]).map(intent),
                changed.actor ? 'Сказуемое согласуется с подлежащим в лице и числе' : 'Форма сказуемого выражает время и отрицание',
                `${low(original)} → ${built.text}`],
              reasons: predicate.kind === 'compound' ? [...reasons, { axis: 'actor', dependent: true, conditions: [], termId: 'actualPresent',
                text: `Первая часть «${low(tokens[predicate.partner!].text)}» — деепричастие, лица не имеет и не меняется. Личное окончание несёт вспомогательный глагол.` }] : reasons,
              verified: built.verified, reading: built.reading });
            if (!built.verified) block(`Форма «${built.text}» не прочитана анализатором обратно. Она не выдаётся как проверенная.`);
          } else if (changed.actor) {
            unchanged.push(`Сказуемое «${low(original)}» не изменилось: в 3-м лице казахский глагол не различает число и род (он, она, они).`);
          }
        }
        if (changed.actor && fromActor?.id !== actor?.id && [was.actor, now.actor].every(id => id === 'he' || id === 'she'))
          unchanged.push('Казахская форма одна для «он» и «она»; меняется только перевод.');
      }
    }

    // Possessives follow the actor when the object belongs to the actor.
    for (const possessive of plan.possessives) {
      const mode = state.possession[possessive.index] ?? 'keep';
      if (!changed.actor || !plan.predicate) continue;
      if (possessive.ambiguous) {
        ambiguous = true;
        const other = mode === 'follow' ? 'keep' : 'follow';
        alternatives.push({ label: other === 'follow' ? `«${low(tokens[possessive.index].text)}» — своё: следует за лицом` : `«${low(tokens[possessive.index].text)}» — другого человека`,
          note: 'Окончание 3-го лица не показывает, совпадает ли владелец с действующим лицом. Выберите значение.',
          apply: { possession: { [possessive.index]: other } } });
      }
      if (mode === 'keep') {
        unchanged.push(possessive.ambiguous
          ? `«${low(tokens[possessive.index].text)}» не изменено: выбран владелец исходного предложения.`
          : `«${low(tokens[possessive.index].text)}» не изменено: владелец — ${OWNER_LABELS[possessive.rule] ?? 'как в исходном'}, как в исходном предложении. Владелец не зависит от действующего лица: его совпадение с новым лицом не установлено. Если предмет принадлежит самому действующему лицу, выберите «свой» во фрагменте предмета.`);
        continue;
      }
      const rule = now.actor === 'source' ? 'poss3' : actor!.possessive;
      if (!rule) {
        block(`Предмет «${low(tokens[possessive.index].text)}» принадлежит действующему лицу «${actor!.label}». ${limitText('possessive-sender')}`, 'possessive-sender');
        alternatives.push({ label: 'вы · нескольким вежливо', note: 'Окончание -ыңыз/-іңіз есть в базе.', apply: { clause: c, patch: { actor: 'youPolitePlural' } } },
          { label: 'владелец как в исходном', note: 'Окончание принадлежности не меняется.', apply: { possession: { [possessive.index]: 'keep' } } });
        continue;
      }
      if (rule === possessive.rule) continue;
      const lexeme = synthesisLexeme(grammar, possessive.lemma, 'noun')!;
      const built = synthesizeForm(grammar, lexeme, possessive.chain.map(id => ({ id: id === possessive.rule ? rule : id })));
      if (built.status !== 'supported') { block(built.reason); continue; }
      const original = tokens[possessive.index].text;
      const { lead, trail } = split(original);
      texts[possessive.index] = lead + keepCase(original, built.text) + trail;
      const before = readingsAt(sentence.sentence, tokens, possessive.index).find(item => item.termId === 'noun' && ids(item) === ['root', ...possessive.chain].join('+'))!.words[0];
      changes.push({ index: possessive.index, clause: c, kind: 'possessive', title: 'Предмет действующего лица', before: original, after: texts[possessive.index],
        chain: [intent('actor'), `Владелец предмета — само действующее лицо («${now.actor === 'source' ? 'свой' : actor!.label}»)`, `${low(original)} → ${built.text}`],
        reasons: nounReasons(grammar, before, built.reading.words[0], now.actor === 'source' ? 'исходное подлежащее' : actor!.label), verified: built.verified,
        reading: built.reading });
      if (!built.verified) block(`Форма «${built.text}» не прочитана анализатором обратно.`);
      if (possessive.genitive !== undefined) {
        const pronoun = now.actor === 'source' ? 'ол' : actor!.kz;
        const genitive = pronounForm(grammar, pronoun, 'genitive');
        if (!genitive) block(`Нет родительного падежа местоимения ${pronoun}.`);
        else {
          const gOriginal = tokens[possessive.genitive].text;
          const parts = split(gOriginal);
          texts[possessive.genitive] = parts.lead + keepCase(gOriginal, genitive) + parts.trail;
          if (low(gOriginal) !== genitive) changes.push({ index: possessive.genitive, clause: c, kind: 'genitive', title: 'Местоимение владельца', before: gOriginal,
            after: texts[possessive.genitive], chain: [intent('actor'), 'Местоимение владельца согласуется с окончанием принадлежности', `${low(gOriginal)} → ${genitive}`],
            reasons: [{ axis: 'possession', dependent: true, termId: 'genitive', conditions: [], text: `Родительный падеж местоимения ${pronoun}: ${genitive}. Он называет того же владельца, что и окончание принадлежности.` }],
            verified: true });
        }
      }
    }


    // Russian thought: conjunctions, words before the subject, subject group, predicate, the rest.
    const predicateTokens = plan.predicate?.indices ?? plan.tokens.filter(i => tokens[i].role === 'Predicate');
    const used = new Set<number>([...plan.conjunctions, ...(plan.subject?.group ?? []), ...predicateTokens]);
    const lead = plan.tokens.filter(i => !used.has(i) && plan.subject && i < plan.subject.group[0]);
    const rest = plan.tokens.filter(i => !used.has(i) && !lead.includes(i) && tokens[i].role !== 'Particle');
    const piece = (indices: number[]) => indices.map(i => {
      const possessive = plan.possessives.find(item => item.index === i);
      if (possessive && plan.predicate) return { text: ruPossessive(i, possessive), slot: `possessor:${i}` } as Fragment;
      const word = plan.timeWords.find(item => item.index === i);
      const text = word?.ru ?? ruTranslation(tokens[i]);
      return { text: text && lead.includes(i) && subject.commaAfter[i] ? text + ',' : text } as Fragment;
    }).filter(fragment => fragment.text);
    const ruPossessive = (i: number, possessive: Possessive) => {
      const text = ruTranslation(tokens[i]);
      if (!changed.actor) return text;
      const mode = state.possession[i] ?? 'keep';
      const owner: RussianOwner | 'his' | 'her' | 'their' | undefined = mode === 'follow'
        ? 'own'
        // A kept 1st/2nd-person owner is named explicitly: «свой» would now point at the new actor.
        : !possessive.ambiguous ? (OWN_FORMS.test(text) ? RUSSIAN_OWNER[possessive.rule] : undefined)
        : possessive.ambiguous ? (() => {
          const gender = was.actor === 'source' ? russianSubjectGender(tokens[plan.subject!.index].translation) : was.actor === 'she' ? 'f' : was.actor === 'they' ? 'pl' : 'm';
          return gender === 'f' ? 'her' : gender === 'pl' ? 'their' : gender === 'm' || gender === 'n' ? 'his' : undefined;
        })() : undefined;
      if (!owner) return text;
      const replaced = replaceRussianPossessive(text, owner);
      if (!replaced && mode === 'follow') ruComplete = false;
      return replaced ?? text;
    };
    let subjectFragment: Fragment;
    if (now.actor === 'source' && plan.subject) subjectFragment = { text: plan.subject.group.map(i => ruTranslation(tokens[i])).filter(Boolean).join(' '), slot: `actor:${c}` };
    else subjectFragment = { text: actor?.ru ?? 'он', slot: `actor:${c}` };
    if (!plan.predicate) subjectFragment = { text: plan.subject ? plan.subject.group.map(i => ruTranslation(tokens[i])).join(' ') : '' };
    // Russian verb in person, number, gender, tense and polarity.
    let verbText: string;
    const predicate = plan.predicate;
    if (predicate?.ru) {
      const { verb } = predicate.ru;
      const plural = now.actor === 'source' ? !!plan.subject?.plural : ['we', 'youPolite', 'youPlural', 'youPolitePlural', 'they'].includes(now.actor);
      let form: string;
      if (now.tense === 'presentFuture') form = verb.nonPast[now.actor === 'source' ? (plural ? 5 : 2) : RU_PERSON[now.actor]];
      else {
        const sameSubject = now.actor === was.actor && predicate.ru.past;
        const gender: RussianGenderNumber | undefined = plural ? 'pl' : now.actor === 'he' ? 'm' : now.actor === 'she' ? 'f'
          : sameSubject ? predicate.ru.past : now.actor === 'source' ? russianSubjectGender(tokens[plan.subject!.index].translation) : undefined;
        form = gender ? verb.past[gender] : pastEitherGender(verb);
      }
      const nominal = predicate.kind === 'copula' ? ' ' + ruTranslation(tokens[predicate.partner!]) : '';
      verbText = (now.polarity === 'negative' ? 'не ' : '') + form + nominal;
    } else if (predicate) {
      verbText = any ? `[${low(texts[predicate.head])}]` : [ruTranslation(tokens[predicate.partner ?? predicate.head]), predicate.kind === 'copula' ? ruTranslation(tokens[predicate.head]) : ''].filter(Boolean).join(' ');
      if (any) { ruComplete = false; limitIds.add('lexical-coverage'); }
    } else verbText = predicateTokens.map(i => ruTranslation(tokens[i])).filter(Boolean).join(' ');
    const conj = piece(plan.conjunctions);
    const predicateFragment: Fragment = { text: verbText, slot: `verb:${c}` };
    const ordered = plan.subject || !plan.predicate
      ? [...conj, ...piece(lead), subjectFragment, predicateFragment, ...piece(rest)]
      : [...conj, subjectFragment, predicateFragment, ...piece(rest)];
    const clauseFragments = ordered.filter(fragment => fragment.text || fragment.slot);
    if (thought.length && subject.commaAfter[clauses[c - 1].tokens.at(-1)!]) {
      const last = thought[thought.length - 1];
      if (last.slot) thought.push({ text: ',' }); else thought[thought.length - 1] = { ...last, text: last.text + ',' };
    }
    thought.push(...clauseFragments);
    ruClauses.push(clauseFragments.map(fragment => fragment.text).filter(Boolean).join(' '));

    // Independence and possible anaphora in the other parts.
    if (any) clauses.forEach((other, o) => {
      if (o === c) return;
      const otherSubject = other.subject && low(tokens[other.subject.index].text);
      if (changed.actor && otherSubject && (otherSubject === 'ол' || otherSubject === 'олар') && (was.actor === 'source' || was.actor === 'he' || was.actor === 'she' || was.actor === 'they')) {
        unchanged.push(`В части «${other.tokens.map(i => low(tokens[i].text)).join(' ')}» местоимение «${otherSubject}» может указывать на «${subjectWord && was.actor === 'source' ? low(tokens[plan.subject!.index].text) : fromActor?.kz}». ${limitText('anaphora')}`);
        limitIds.add('anaphora');
      } else if (other.predicate || other.subject) {
        const changedOther = JSON.stringify(state.clauses[o]) !== JSON.stringify(subject.initial.clauses[o]);
        if (!changedOther) unchanged.push(`Часть «${other.tokens.map(i => low(tokens[i].text)).join(' ')}» не меняется: у неё своё ${other.subject ? `подлежащее «${low(tokens[other.subject.index].text)}»` : 'сказуемое'}.`);
      }
    });
    if (any && plan.predicate) {
      const free = plan.tokens.filter(i => !used.has(i) && !plan.possessives.some(item => item.index === i) && !plan.possessives.some(item => item.genitive === i)
        && tokens[i].role !== 'Particle' && !plan.timeWords.some(word => word.index === i));
      if (free.length) unchanged.push(`Слова ${free.map(i => `«${low(tokens[i].text)}»`).join(', ')} от лица, времени и отрицания не зависят и не меняются.`);
    }
  });

  if (clauses.some(plan => plan.boundary)) clauses.filter(plan => plan.boundary?.limitId).forEach(plan => limitIds.add(plan.boundary!.limitId!));
  limitIds.delete('');
  const status: SentenceStatus = incompatible ? 'incompatible' : insufficient ? 'insufficient' : ambiguous ? 'alternatives' : 'supported';
  // Ranges: replace changed tokens in order, shifting later offsets (K10).
  let text = '';
  let cursor = 0;
  const ranges = new Map<number, [number, number]>();
  spans.forEach(([start, end], i) => {
    text += sentence.sentence.slice(cursor, start);
    const from = text.length;
    text += texts[i];
    ranges.set(i, [from, text.length]);
    cursor = end;
  });
  text += sentence.sentence.slice(cursor);
  // Re-analysis of every changed word in the new sentence.
  const newTokens = tokens.map((token, i) => ({ ...token, text: texts[i] }));
  const checks = changes.filter(change => change.kind !== 'subject' && change.kind !== 'genitive').map(change => {
    if (change.kind === 'auxiliary') {
      const plan = clauses[change.clause];
      const ok = adjacentConstructions(grammar, newTokens[plan.predicate!.partner!], newTokens[change.index]).length > 0;
      return { index: change.index, text: low(texts[change.index]), ok: ok && change.verified, how: 'конструкция прочитана с новым вспомогательным глаголом' };
    }
    const ok = readingsAt(text, newTokens, change.index).some(reading => reading.words.length === 1 && reading.words[0].map(part => part.text).join('') === low(texts[change.index]));
    return { index: change.index, text: low(texts[change.index]), ok: ok && change.verified, how: 'слово прочитано анализатором в новом предложении' };
  });
  if (checks.some(check => !check.ok)) insufficient = true;
  const final = checks.some(check => !check.ok) && status === 'supported' ? 'insufficient' : status;
  const end = sentence.sentence.trim().match(/[.?!…]+$/u)?.[0] ?? '.';
  const ru = capitalize(ruClauses.reduce((all, clause, i) => !i ? clause
    : all + (subject.commaAfter[clauses[i - 1].tokens.at(-1)!] ? ', ' : ' ') + clause, '').replace(/\s+/gu, ' ').trim()) + end;
  const firstText = thought.findIndex(fragment => fragment.text);
  if (firstText >= 0) thought[firstText] = { ...thought[firstText], text: capitalize(thought[firstText].text) };
  return {
    status: final, pristine, thought,
    text: final === 'supported' || final === 'alternatives' ? text : undefined,
    translation: pristine && sentence.literalTranslation?.trim()
      ? { text: sentence.literalTranslation.trim(), complete: true, origin: 'Перевод исходного предложения из базы.' }
      : { text: ru, complete: ruComplete,
        origin: 'Учебный перевод собран из переводов слов исходного предложения и согласован локально по лицу, времени и отрицанию. Носителем не проверен.' },
    changes: changes.map(change => ({ ...change, oldRange: spans[change.index], newRange: ranges.get(change.index)! })).sort((a, b) => a.index - b.index),
    unchanged: [...new Set(unchanged)], limits: [...new Set(limits)], limitIds: [...limitIds].filter(id => knowledgeLimit(id)),
    alternatives, checks,
  };
}

// ---------------------------------------------------------------------------
// Selector options: only the values this sentence supports; blocked axes name their reason.

export interface SlotOption { value: string; label: string; group?: string }
export interface SlotChoice { title: string; options: SlotOption[]; boundaries: string[] }

export function sentenceSlot(subject: SentenceSubject, slot: string): SlotChoice {
  const [kind, raw] = slot.split(':');
  const index = Number(raw);
  if (kind === 'possessor') return {
    title: 'Чей предмет',
    options: [
      { value: 'keep', label: `как в исходном: ${possessorLabel(subject, index)}` },
      { value: 'follow', label: 'свой: владелец — само действующее лицо' },
    ],
    boundaries: [],
  };
  const plan = subject.clauses[index];
  const boundaries = plan.boundary ? [plan.boundary.reason] : [];
  if (kind === 'actor') {
    if (plan.axes.actor !== true) return { title: 'Кто действует', options: [], boundaries: [(plan.axes.actor as Boundary).reason] };
    return { title: 'Кто действует', boundaries, options: [
      ...(plan.subject?.kind === 'noun' ? [{ value: 'source', label: `как в исходном: ${subject.sentence.words[plan.subject.index].translation?.trim() || low(subject.sentence.words[plan.subject.index].text)}` }] : []),
      ...ACTORS.map(actor => ({ value: actor.id, label: actor.label })),
    ] };
  }
  const options: SlotOption[] = [];
  const blocked: string[] = [...boundaries];
  if (!plan.boundary) {
    if (plan.axes.tense === true) {
      options.push(...(['presentFuture', 'definitePast'] as Tense[]).map(tense => ({ value: `tense:${tense}`, label: TENSE_LABELS[tense], group: 'Время' })));
      blocked.push(`Другие времена, включая собственно-настоящее, не строятся. ${limitText('tense-coverage')}`);
    } else blocked.push((plan.axes.tense as Boundary).reason);
    if (plan.axes.polarity === true) options.push(...(['affirmative', 'negative'] as Polarity[]).map(polarity => ({ value: `polarity:${polarity}`, label: POLARITY_LABELS[polarity], group: 'Утверждение или отрицание' })));
    else if (plan.axes.polarity !== plan.axes.tense) blocked.push((plan.axes.polarity as Boundary).reason);
  }
  return { title: 'Действие: время и отрицание', options, boundaries: [...new Set(blocked)] };
}

function possessorLabel(subject: SentenceSubject, index: number) {
  const possessive = subject.clauses.flatMap(plan => plan.possessives).find(item => item.index === index);
  return possessive ? OWNER_LABELS[possessive.rule]?.replace(/ \(.*\)$/u, '') ?? 'владелец исходного' : 'владелец исходного';
}

export function selectedSlot(state: SentenceState, slot: string): string[] {
  const [kind, raw] = slot.split(':');
  const index = Number(raw);
  if (kind === 'possessor') return [state.possession[index] ?? 'keep'];
  const clause = state.clauses[index];
  if (!clause) return [];
  return kind === 'actor' ? [clause.actor] : [`tense:${clause.tense}`, `polarity:${clause.polarity}`];
}

export function applySlot(state: SentenceState, slot: string, value: string): SentenceState {
  const [kind, raw] = slot.split(':');
  const index = Number(raw);
  if (kind === 'possessor') return { ...state, possession: { ...state.possession, [index]: value as 'follow' | 'keep' } };
  const clauses = state.clauses.map((clause, i) => {
    if (i !== index) return clause;
    if (kind === 'actor') return { ...clause, actor: value as ClauseActor };
    const [axis, next] = value.split(':');
    return axis === 'tense' ? { ...clause, tense: next as Tense } : { ...clause, polarity: next as Polarity };
  });
  return { ...state, clauses };
}

export function applyAlternative(state: SentenceState, apply: SentenceResult['alternatives'][number]['apply']): SentenceState {
  return {
    clauses: state.clauses.map((clause, i) => i === apply.clause ? { ...clause, ...apply.patch } : clause),
    possession: { ...state.possession, ...apply.possession },
  };
}
