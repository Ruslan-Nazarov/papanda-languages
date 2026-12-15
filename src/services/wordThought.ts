/**
 * UI-01D1. Semantic word-form constructor.
 *
 * A thought (who acts, whose object, how many, which relation) is mapped to
 * grammatical features; the Kazakh form is synthesized and re-parsed by the
 * engine in wordFormGrammar.ts. Nothing here lists Kazakh word forms: the
 * registry holds Kazakh government of a verb in a context, Russian lexicon and
 * the evidence for each entry. Unsupported combinations return a reasoned
 * limit with explicit alternatives, never an invented form.
 */
import type { Token } from '../models/types';
import {
  choiceConditions, pronounForm, synthesisLexeme, synthesizeForm,
  type Grammar, type SynthesisResult, type WordFormReading, type WordFormSegment,
} from './wordFormGrammar';
import {
  findRussianNoun, russianNoun, russianPossessive,
  type NounClass, type RussianCase, type RussianNoun, type RussianVerb,
} from './russianPhrase';
import { knowledgeLimit } from './knowledgeLimits';

export type ActorId = 'i' | 'you' | 'he' | 'she' | 'we' | 'youPolite' | 'youPlural' | 'youPolitePlural' | 'they';
export type PossessorId = 'none' | 'self' | 'my' | 'your' | 'yourPolite' | 'yourPlural' | 'his' | 'her' | 'our' | 'their';
export type Slot = 'actor' | 'relation' | 'possessor' | 'count' | 'polarity' | 'time';

export interface Actor {
  id: ActorId;
  /** Russian subject pronoun and selector label. */
  ru: string;
  label: string;
  person: number;
  gender?: 'm' | 'f';
  /** Kazakh pronoun and the person meaning of the verb paradigm row. */
  kz: string;
  agreement: string;
  /** Possessive suffix that «свой» takes for this actor, if the local base has it. */
  possessive?: string;
}

export const ACTORS: readonly Actor[] = [
  { id: 'i', ru: 'я', label: 'я', person: 0, kz: 'мен', agreement: '1-е лицо ед. числа: мен.', possessive: 'poss1' },
  { id: 'you', ru: 'ты', label: 'ты', person: 1, kz: 'сен', agreement: '2-е лицо ед. числа: сен.', possessive: 'poss2' },
  { id: 'he', ru: 'он', label: 'он', person: 2, gender: 'm', kz: 'ол', agreement: '3-е лицо: ол или олар.', possessive: 'poss3' },
  { id: 'she', ru: 'она', label: 'она', person: 2, gender: 'f', kz: 'ол', agreement: '3-е лицо: ол или олар.', possessive: 'poss3' },
  { id: 'we', ru: 'мы', label: 'мы', person: 3, kz: 'біз', agreement: '1-е лицо мн. числа: біз.', possessive: 'poss1plural' },
  { id: 'youPolite', ru: 'вы', label: 'вы · вежливо одному', person: 4, kz: 'сіз', agreement: '2-е лицо, вежливо: сіз.', possessive: 'poss2polite' },
  { id: 'youPlural', ru: 'вы', label: 'вы · нескольким', person: 4, kz: 'сендер', agreement: '2-е лицо мн. числа: сендер.' },
  { id: 'youPolitePlural', ru: 'вы', label: 'вы · нескольким вежливо', person: 4, kz: 'сіздер', agreement: '2-е лицо мн. числа, вежливо: сіздер.', possessive: 'poss2polite' },
  { id: 'they', ru: 'они', label: 'они', person: 5, kz: 'олар', agreement: '3-е лицо: ол или олар.', possessive: 'poss3' },
];

export interface Possessor {
  id: PossessorId;
  label: string;
  /** Possessive suffix rule; «self» resolves through the actor. */
  ruleId?: string;
  /** Kazakh word before the noun: a genitive pronoun or өз. */
  kz?: { pronoun: string; genitive: boolean };
  limit?: string;
  limitId?: string;
}

export const POSSESSORS: readonly Possessor[] = [
  { id: 'none', label: 'без принадлежности' },
  { id: 'self', label: 'свой', kz: { pronoun: 'өз', genitive: false } },
  { id: 'my', label: 'мой', ruleId: 'poss1', kz: { pronoun: 'мен', genitive: true } },
  { id: 'your', label: 'твой', ruleId: 'poss2', kz: { pronoun: 'сен', genitive: true } },
  { id: 'yourPolite', label: 'ваш · вежливо', ruleId: 'poss2polite', kz: { pronoun: 'сіз', genitive: true } },
  { id: 'yourPlural', label: 'ваш · нескольких', kz: { pronoun: 'сендер', genitive: true },
    limit: 'В локальной базе нет отдельного притяжательного окончания для владельцев «сендер». Форма не строится.', limitId: 'possessive-sender' },
  { id: 'his', label: 'его', ruleId: 'poss3', kz: { pronoun: 'ол', genitive: true } },
  { id: 'her', label: 'её', ruleId: 'poss3', kz: { pronoun: 'ол', genitive: true } },
  { id: 'our', label: 'наш', ruleId: 'poss1plural', kz: { pronoun: 'біз', genitive: true } },
  { id: 'their', label: 'их', ruleId: 'poss3', kz: { pronoun: 'олар', genitive: true } },
];

export interface Evidence {
  kind: 'grammar' | 'seed' | 'editorial';
  ref: string;
  note?: string;
  /** Entry of the registry of knowledge limits that this evidence leaves open. */
  limitId?: string;
}

/** One verb in context with the Kazakh government of the studied noun. */
export interface Relation {
  id: string;
  label: string;
  verb: { lemma: string; stem: string };
  ru: RussianVerb;
  ruPreposition?: string;
  ruCase: RussianCase;
  caseId: string;
  /** Another acceptable case in the same context. */
  alternativeCaseId?: string;
  fits: NounClass[];
  evidence: Evidence[];
}

const verb = (infinitive: string, present: RussianVerb['present'], m: string, f = m + 'а', pl = m + 'и'): RussianVerb =>
  ({ infinitive, present, past: { m, f, pl } });

export const RELATIONS: readonly Relation[] = [
  { id: 'read', label: 'читать', verb: { lemma: 'оқу', stem: 'оқы' }, ruCase: 'acc', caseId: 'accusative', fits: ['text'],
    ru: verb('читать', ['читаю', 'читаешь', 'читает', 'читаем', 'читаете', 'читают'], 'читал'),
    evidence: [{ kind: 'seed', ref: 'Кішкентай ұл жаңа кітап оқиды.' }, { kind: 'grammar', ref: 'object', note: 'Определённый прямой объект — винительный падеж' }] },
  { id: 'put', label: 'класть', verb: { lemma: 'салу', stem: 'сал' }, ruCase: 'acc', caseId: 'accusative', fits: ['text', 'container', 'object'],
    ru: verb('класть', ['кладу', 'кладёшь', 'кладёт', 'кладём', 'кладёте', 'кладут'], 'клал'),
    evidence: [{ kind: 'seed', ref: 'Балалар кітаптарымызды сөмкеге салды.' }, { kind: 'grammar', ref: 'object' }] },
  { id: 'look', label: 'смотреть на', verb: { lemma: 'қарау', stem: 'қара' }, ruPreposition: 'на', ruCase: 'acc', caseId: 'dative',
    fits: ['text', 'container', 'place', 'notebook', 'object', 'landmark'], ru: verb('смотреть', ['смотрю', 'смотришь', 'смотрит', 'смотрим', 'смотрите', 'смотрят'], 'смотрел'),
    evidence: [{ kind: 'editorial', ref: 'қарау + дательный падеж', note: 'Управление глагола; требует редакционной проверки по источнику', limitId: 'government-unconfirmed' }] },
  { id: 'putInto', label: 'класть в', verb: { lemma: 'салу', stem: 'сал' }, ruPreposition: 'в', ruCase: 'acc', caseId: 'dative', fits: ['container'],
    ru: verb('класть', ['кладу', 'кладёшь', 'кладёт', 'кладём', 'кладёте', 'кладут'], 'клал'),
    evidence: [{ kind: 'seed', ref: 'Балалар кітаптарымызды сөмкеге салды.' }, { kind: 'seed', ref: 'Ол стақанға таза су құяды.' }] },
  { id: 'takeFrom', label: 'брать из', verb: { lemma: 'алу', stem: 'ал' }, ruPreposition: 'из', ruCase: 'gen', caseId: 'ablative', fits: ['container', 'text'],
    ru: verb('брать', ['беру', 'берёшь', 'берёт', 'берём', 'берёте', 'берут'], 'брал'),
    evidence: [{ kind: 'seed', ref: 'Үлкен балық терең судан секірді.', note: 'Исходный падеж — «откуда?»' }, { kind: 'editorial', ref: 'алу + исходный падеж', limitId: 'government-unconfirmed' }] },
  { id: 'searchIn', label: 'искать в', verb: { lemma: 'іздеу', stem: 'ізде' }, ruPreposition: 'в', ruCase: 'prep', caseId: 'ablative',
    alternativeCaseId: 'locative', fits: ['container', 'text', 'place'],
    ru: verb('искать', ['ищу', 'ищешь', 'ищет', 'ищем', 'ищете', 'ищут'], 'искал'),
    evidence: [{ kind: 'editorial', ref: 'іздеу + исходный или местный падеж', note: 'Русское «в» не определяет казахский падеж', limitId: 'government-unconfirmed' }] },
  { id: 'writeIn', label: 'писать в', verb: { lemma: 'жазу', stem: 'жаз' }, ruPreposition: 'в', ruCase: 'acc', caseId: 'dative', fits: ['notebook'],
    ru: verb('писать', ['пишу', 'пишешь', 'пишет', 'пишем', 'пишете', 'пишут'], 'писал'),
    evidence: [{ kind: 'seed', ref: 'Мен жаңа сөздерді дәптерге жазамын.' }] },
  { id: 'goTo', label: 'идти в', verb: { lemma: 'бару', stem: 'бар' }, ruPreposition: 'в', ruCase: 'acc', caseId: 'dative', fits: ['place'],
    ru: verb('идти', ['иду', 'идёшь', 'идёт', 'идём', 'идёте', 'идут'], 'шёл', 'шла', 'шли'),
    evidence: [{ kind: 'seed', ref: 'Кеше фермер қалаға барды.' }, { kind: 'seed', ref: 'Егер күн жылы болса, біз саябаққа барамыз.' }] },
  { id: 'comeFrom', label: 'приходить из', verb: { lemma: 'келу', stem: 'кел' }, ruPreposition: 'из', ruCase: 'gen', caseId: 'ablative', fits: ['place'],
    ru: verb('приходить', ['прихожу', 'приходишь', 'приходит', 'приходим', 'приходите', 'приходят'], 'приходил'),
    evidence: [{ kind: 'grammar', ref: 'ablative', note: 'Исходный падеж — «откуда?»' }] },
  { id: 'liveIn', label: 'жить в', verb: { lemma: 'тұру', stem: 'тұр' }, ruPreposition: 'в', ruCase: 'prep', caseId: 'locative', fits: ['dwelling'],
    ru: verb('жить', ['живу', 'живёшь', 'живёт', 'живём', 'живёте', 'живут'], 'жил'),
    evidence: [{ kind: 'grammar', ref: 'atHome', note: 'Ол үлкен үйде тұрады.' }] },
];

export interface NominalThought {
  kind: 'nominal';
  actor: ActorId;
  possessor: PossessorId;
  plural: boolean;
  relation: string;
}

export type ThoughtStatus = 'supported' | 'alternatives' | 'insufficient' | 'incompatible';

export interface PhraseFragment {
  text: string;
  slot?: Slot;
  /** Placeholder for an empty slot (no possessor). */
  placeholder?: boolean;
}

export interface FormChange {
  slot: 'root' | 'plural' | 'possession' | 'case' | 'person' | 'verb';
  title: string;
  before: string;
  after: string;
  cause: string;
  conditions: string[];
  termId?: string;
}

export interface ThoughtResult {
  status: ThoughtStatus;
  thought: PhraseFragment[];
  /** Kazakh phrase, with the index of the studied word. */
  kazakh?: { words: string[]; focus: number };
  form?: { text: string; reading: WordFormReading; verified: boolean };
  verbForm?: { text: string; reading: WordFormReading; verified: boolean };
  changes: FormChange[];
  limits: string[];
  alternatives: { label: string; text?: string; note: string; apply?: Partial<NominalThought> }[];
  relation?: Relation;
  evidence: Evidence[];
  /** Registry entries (knowledgeLimits.ts) that apply to this result. */
  limitIds: string[];
}

export interface ThoughtSubject {
  kind: 'nominal';
  grammar: Grammar;
  lemma: string;
  original: { text: string; reading: WordFormReading };
  /** The source sentence, shown unchanged above the experiment. */
  sentence?: string;
  noun?: RussianNoun;
  relations: Relation[];
  initial: NominalThought;
  /** Why the Russian side is limited, if it is. */
  limit?: string;
}

const SLOT_LABELS = { plural: 'Число', possession: 'Принадлежность', case: 'Падеж' } as const;
const slotOf = (grammar: Grammar, part: WordFormSegment) => grammar.morphemes.get(part.ruleId ?? '')?.slot;
const capitalize = (text: string) => text ? text[0].toLocaleUpperCase() + text.slice(1) : text;
const termTitle = (grammar: Grammar, id?: string) => grammar.terms.get(grammar.morphemes.get(id ?? '')?.termId ?? id ?? '')?.title ?? id ?? '';

const PRONOUN_ACTORS: Record<string, ActorId> = { мен: 'i', сен: 'you', ол: 'he', біз: 'we', сіз: 'youPolite', сендер: 'youPlural', сіздер: 'youPolitePlural', олар: 'they' };

/** The constructor applies to a nominal reading with a known lemma; everything else stays with direct comparison. */
export function wordThoughtSubject(grammar: Grammar, reading: WordFormReading | undefined, surface: string,
  context: { token?: Token; tokens?: Token[]; index?: number; sentence?: string } = {}): ThoughtSubject | undefined {
  if (!reading || reading.model || reading.words.length !== 1 || !reading.lemma) return undefined;
  if (reading.termId !== 'noun' && reading.termId !== 'bareObject') return undefined;
  const word = reading.words[0];
  if (!word.slice(1).every(part => ['plural', 'possession', 'case'].includes(slotOf(grammar, part) ?? ''))) return undefined;
  if (!synthesisLexeme(grammar, reading.lemma, 'noun')) return undefined;
  const lexeme = grammar.lexemes.find(item => item.lemma === reading.lemma);
  const noun = findRussianNoun(lexeme?.gloss, context.token?.translation);
  const plural = word.some(part => part.ruleId === 'plural');
  const possession = word.find(part => slotOf(grammar, part) === 'possession')?.ruleId;
  const caseId = word.find(part => slotOf(grammar, part) === 'case')?.ruleId ?? (reading.termId === 'bareObject' ? 'accusative' : 'nominative');
  // Without a Russian lexicon entry the meaning class is unknown: only the verb attested in the source and «смотреть на».
  const tokens = context.tokens ?? [];
  const clause = context.token?.clauseIndex;
  const predicate = tokens.find(token => token.role === 'Predicate' && (clause === undefined || token.clauseIndex === clause));
  const predicateLemma = predicate?.dictionary_form?.toLocaleLowerCase();
  const relations = RELATIONS.filter(relation => noun ? relation.fits.some(item => noun.classes.includes(item))
    : (relation.verb.lemma === predicateLemma && relation.caseId === caseId) || relation.id === 'look');
  // The actor of the source sentence, when its subject is a personal pronoun or the predicate shows the person.
  const subject = tokens.find(token => token.role === 'Subject' && (clause === undefined || token.clauseIndex === clause));
  const pronoun = subject && PRONOUN_ACTORS[subject.text.toLocaleLowerCase().replace(/[^\p{L}]/gu, '')];
  const nounSubjectPlural = subject && /(?:лар|лер|дар|дер|тар|тер)$/u.test(subject.text.toLocaleLowerCase().replace(/[^\p{L}]/gu, ''));
  const ownerActor = ACTORS.find(actor => actor.possessive === possession && actor.id !== 'youPolitePlural' && actor.id !== 'she');
  const actor: ActorId = pronoun ?? (subject ? (nounSubjectPlural ? 'they' : 'he') : ownerActor?.id ?? 'we');
  const actorEntry = ACTORS.find(item => item.id === actor)!;
  const possessor: PossessorId = !possession ? 'none' : possession === actorEntry.possessive ? 'self'
    : POSSESSORS.find(item => item.ruleId === possession)?.id ?? 'none';
  const sameCase = relations.filter(relation => relation.caseId === caseId || relation.alternativeCaseId === caseId);
  const relation = sameCase.find(item => item.verb.lemma === predicateLemma) ?? sameCase[0] ?? relations[0];
  return {
    kind: 'nominal', grammar, lemma: reading.lemma, original: { text: surface, reading }, sentence: context.sentence, noun, relations,
    initial: { kind: 'nominal', actor, possessor, plural, relation: relation?.id ?? '' },
    limit: noun ? undefined : 'Русское слово не найдено в словаре конструктора: род и склонение неизвестны, поэтому русская фраза не собирается. Казахская форма строится движком.',
  };
}

function nounChain(caseId: string, plural: boolean, possessive?: string) {
  return [...(plural ? [{ id: 'plural' }] : []), ...(possessive ? [{ id: possessive }] : []), { id: caseId }];
}

function diff(grammar: Grammar, before: WordFormSegment[], after: WordFormSegment[], causes: Partial<Record<FormChange['slot'], string>>): FormChange[] {
  const find = (parts: WordFormSegment[], slot: string) => parts.find(part => slotOf(grammar, part) === slot);
  const changes: FormChange[] = [];
  if (before[0]?.text !== after[0]?.text) changes.push({ slot: 'root', title: 'Основа', before: before[0]?.text ?? '', after: after[0]?.text ?? '',
    cause: after[0]?.note ?? before[0]?.note ?? 'Основа принимает начальный вид перед согласным.', conditions: [] });
  for (const slot of ['plural', 'possession', 'case'] as const) {
    const old = find(before, slot);
    const next = find(after, slot);
    if ((old?.text ?? null) === (next?.text ?? null) && old?.ruleId === next?.ruleId) continue;
    const index = next ? after.indexOf(next) : -1;
    const stem = index > 0 ? after.slice(0, index).map(part => part.text).join('') : '';
    const mark = (part?: WordFormSegment) => !part ? 'нет' : part.text ? `-${part.text}` : '∅';
    const id = next?.ruleId ?? old?.ruleId;
    changes.push({ slot, title: next ? termTitle(grammar, next.ruleId) : `${SLOT_LABELS[slot]}: окончания нет`,
      before: mark(old), after: mark(next), cause: causes[slot] ?? '',
      conditions: next && index > 0 ? choiceConditions(grammar, next, stem, after[index - 1]?.ruleId) : [],
      termId: grammar.morphemes.get(id ?? '')?.termId });
  }
  return changes;
}

/** Builds the thought, the Kazakh phrase and the studied form for one state. */
export function realizeThought(subject: ThoughtSubject, state: NominalThought): ThoughtResult {
  const { grammar, noun } = subject;
  const actor = ACTORS.find(item => item.id === state.actor)!;
  const possessor = POSSESSORS.find(item => item.id === state.possessor)!;
  const relation = subject.relations.find(item => item.id === state.relation) ?? RELATIONS.find(item => item.id === state.relation);
  const limits: string[] = [];
  const alternatives: ThoughtResult['alternatives'] = [];
  if (!relation) return { status: 'incompatible', thought: [], changes: [], limits: ['Для этого слова нет подтверждённого отношения.'], alternatives, evidence: [], limitIds: [] };

  // Russian thought, agreed in person, gender, number and case.
  const nounForm = noun && russianNoun(noun, state.plural, relation.ruCase);
  const owner = possessor.id === 'none' ? undefined : noun && russianPossessive(
    possessor.id === 'yourPolite' || possessor.id === 'yourPlural' ? 'yourPolite' : possessor.id, noun, state.plural, relation.ruCase);
  const thought: PhraseFragment[] = [
    { text: capitalize(actor.ru), slot: 'actor' },
    { text: [relation.ru.present[actor.person], relation.ruPreposition].filter(Boolean).join(' '), slot: 'relation' },
    owner ? { text: owner, slot: 'possessor' } : { text: 'чей?', slot: 'possessor', placeholder: true },
    { text: nounForm ?? `[${subject.lemma}]`, slot: 'count' },
  ];
  if (!nounForm) limits.push(subject.limit ?? `Для «${noun?.lemma}» в этом числе и падеже нет надёжной русской формы.`);

  // Grammatical features follow the content.
  let possessive = possessor.ruleId;
  if (possessor.id === 'self') {
    possessive = actor.possessive;
    if (!possessive) {
      limits.push(`Для «свой» при действующем лице «${actor.label}» в локальной базе нет притяжательного окончания владельцев «сендер». Форма не строится.`);
      alternatives.push({ label: 'вы · вежливо', note: 'Окончание -ыңыз/-іңіз есть в базе.', apply: { actor: 'youPolitePlural' } },
        { label: 'без принадлежности', note: 'Форма без притяжательного окончания.', apply: { possessor: 'none' } });
    }
  }
  if (possessor.limit) {
    limits.push(possessor.limit);
    alternatives.push({ label: 'ваш · вежливо', note: 'Окончание вежливого владельца -ыңыз/-іңіз есть в базе.', apply: { possessor: 'yourPolite' } },
      { label: 'без принадлежности', note: 'Форма без притяжательного окончания.', apply: { possessor: 'none' } });
  }
  const lexeme = synthesisLexeme(grammar, subject.lemma, 'noun')!;
  // An indefinite object of the source keeps its bare form until possession or number makes it definite.
  const bare = relation.caseId === 'accusative' && !possessive && !state.plural && subject.original.reading.termId === 'bareObject';
  const caseId = bare ? undefined : relation.caseId;
  const blocked = (possessor.id === 'self' && !possessive) || !!possessor.limit;
  const synthesized: SynthesisResult = blocked ? { status: 'unsupported', reason: limits.at(-1)! }
    : synthesizeForm(grammar, lexeme, caseId ? nounChain(caseId, state.plural, possessive) : []);
  const verbLexeme = synthesisLexeme(grammar, relation.verb.lemma, 'verb', relation.verb.stem);
  const verbal = verbLexeme && synthesizeForm(grammar, verbLexeme, [{ id: 'presentFuture' }, { id: 'personPresent', meaning: actor.agreement }]);
  if (synthesized.status === 'unsupported' && !blocked) limits.push(synthesized.reason);
  if (verbal?.status === 'unsupported') limits.push(verbal.reason);
  if (synthesized.status === 'supported' && !synthesized.verified) limits.push('Построенная форма не прочитана анализатором обратно. Она не выдаётся как проверенная.');

  const evidence = relation.evidence;
  const limitIds = [...new Set([
    ...evidence.flatMap(item => item.limitId ? [item.limitId] : []),
    ...(possessor.limitId || (possessor.id === 'self' && !possessive) ? ['possessive-sender'] : []),
    ...(!nounForm ? ['lexical-coverage'] : []),
  ])].filter(id => knowledgeLimit(id));
  if (synthesized.status !== 'supported' || !synthesized.verified || verbal?.status !== 'supported') {
    return { status: 'insufficient', thought, changes: [], limits, alternatives, relation, evidence, limitIds };
  }

  // Kazakh phrase: subject pronoun, possessor word, studied form, verb.
  // The genitive pronoun is redundant when the actor is the same person (Мен кітабыма қараймын).
  const ownActor = possessor.kz?.genitive && possessor.kz.pronoun === actor.kz && actor.person !== 2 && actor.person !== 5;
  const owned = possessor.kz && !ownActor && (possessor.kz.genitive ? pronounForm(grammar, possessor.kz.pronoun, 'genitive') : possessor.kz.pronoun);
  const words = [capitalize(actor.kz), ...(owned ? [owned] : []), synthesized.text, verbal.text + '.'];
  const focus = owned ? 2 : 1;

  // Explanations: the cause is the content, the condition is the paradigm.
  const causes: Partial<Record<FormChange['slot'], string>> = {
    plural: state.plural ? 'Предметов несколько — показатель множественного числа.' : 'Предмет один — показателя числа нет.',
    possession: possessive
      ? `Владелец «${possessor.id === 'self' ? `свой → ${actor.label}` : possessor.label}» — ${termTitle(grammar, possessive).toLocaleLowerCase()}: ${grammar.paradigms.get(grammar.rules.get(possessive)?.paradigmId ?? '')?.rows[0]?.meaning ?? ''}`
        + (possessive === 'poss3' ? ' Одна форма для «его», «её» и «их»: в казахском окончании нет рода и числа владельца.' : '')
      : 'Владелец не назван — притяжательного окончания нет.',
    case: bare ? `Отношение «${relation.label}», объект не определён и без владельца — форма без падежного окончания.`
      : `Отношение «${relation.label}»: глагол ${relation.verb.lemma} в этом значении управляет формой «${termTitle(grammar, caseId)}».`
        + (relation.ruPreposition ? ` Русский предлог «${relation.ruPreposition}» падежа не определяет.` : ''),
  };
  const sourceParts = subject.original.reading.words[0];
  const newParts = synthesized.reading.words[0];
  const changes = diff(grammar, sourceParts, newParts, causes);
  const verbParts = verbal.reading.words[0];
  const personPart = verbParts.at(-1)!;
  // The verb of the thought changes with the actor (person ending) and with the relation (another verb).
  const initialActor = ACTORS.find(item => item.id === subject.initial.actor)!;
  const initialRelation = subject.relations.find(item => item.id === subject.initial.relation);
  const initialLexeme = initialRelation && synthesisLexeme(grammar, initialRelation.verb.lemma, 'verb', initialRelation.verb.stem);
  const initialVerb = initialLexeme && synthesizeForm(grammar, initialLexeme, [{ id: 'presentFuture' }, { id: 'personPresent', meaning: initialActor.agreement }]);
  const sourceVerb = initialVerb?.status === 'supported' ? initialVerb.text : '';
  if (sourceVerb !== verbal.text) changes.push({ slot: 'verb', title: 'Глагол фразы', before: sourceVerb, after: verbal.text,
    cause: [relation.id !== subject.initial.relation && initialRelation?.verb.lemma !== relation.verb.lemma
      ? `Отношение «${relation.label}» выражает глагол ${relation.verb.lemma}.` : '',
    state.actor !== subject.initial.actor ? `Действующее лицо «${actor.label}» — ${actor.agreement.replace(/\.$/u, '')}: личное окончание -${personPart.text || '∅'}${actor.gender ? '. Казахская форма одна для «он» и «она»' : ''}.` : '']
      .filter(Boolean).join(' '),
    conditions: choiceConditions(grammar, personPart, verbParts.slice(0, -1).map(part => part.text).join(''), verbParts.at(-2)?.ruleId), termId: 'person' });

  if (relation.caseId === 'accusative' && !possessive && !state.plural) {
    const other = synthesizeForm(grammar, lexeme, bare ? [{ id: 'accusative' }] : []);
    if (other.status === 'supported' && other.verified) alternatives.push(bare
      ? { label: termTitle(grammar, 'accusative'), text: other.text, note: 'Определённый объект («эту книгу») получает окончание винительного падежа. Русская фраза одинакова для обоих значений.' }
      : { label: 'без окончания', text: other.text, note: 'Неопределённый объект («какую-то книгу») стоит без окончания. Русская фраза одинакова для обоих значений.' });
  }
  if (relation.alternativeCaseId) {
    const other = synthesizeForm(grammar, lexeme, nounChain(relation.alternativeCaseId, state.plural, possessive));
    if (other.status === 'supported' && other.verified) alternatives.push({ label: termTitle(grammar, relation.alternativeCaseId), text: other.text,
      note: `В этом контексте возможен и ${termTitle(grammar, relation.alternativeCaseId).toLocaleLowerCase()}. Выбор зависит от того, что подчёркивается: место поиска или источник.` });
  }
  const status: ThoughtStatus = alternatives.length ? 'alternatives' : 'supported';
  return { status, thought, kazakh: { words, focus }, form: { text: synthesized.text, reading: synthesized.reading, verified: true },
    verbForm: { text: verbal.text, reading: verbal.reading, verified: verbal.verified }, changes, limits, alternatives, relation, evidence, limitIds };
}

/** Options of one slot, for the single open selector. */
export function slotOptions(subject: ThoughtSubject, slot: Slot): { value: string; label: string }[] {
  switch (slot) {
    case 'actor': return ACTORS.map(actor => ({ value: actor.id, label: actor.label }));
    case 'possessor': return POSSESSORS.map(item => ({ value: item.id, label: item.label }));
    case 'count': return [{ value: 'one', label: 'один предмет' }, { value: 'many', label: 'несколько' }];
    case 'relation': return subject.relations.map(relation => ({ value: relation.id, label: relation.label }));
    default: return [];
  }
}

export function applyOption(state: NominalThought, slot: Slot, value: string): NominalThought {
  if (slot === 'actor') return { ...state, actor: value as ActorId };
  if (slot === 'possessor') return { ...state, possessor: value as PossessorId };
  if (slot === 'count') return { ...state, plural: value === 'many' };
  if (slot === 'relation') return { ...state, relation: value };
  return state;
}

export function selectedOption(state: NominalThought, slot: Slot) {
  return slot === 'actor' ? state.actor : slot === 'possessor' ? state.possessor : slot === 'count' ? (state.plural ? 'many' : 'one')
    : slot === 'relation' ? state.relation : undefined;
}
