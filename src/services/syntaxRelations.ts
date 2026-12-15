/**
 * UI-01D3: two-way study of syntactic relations.
 *
 * A relation is stored once, in the direction of the data (head → dependent): the card's own
 * syntaxLinks (authored or proposed) and the Kazakh grammar overlay (links, graph codes and
 * internal parts of a predicate, on editorial review). The UI never stores a reversed copy: it
 * projects every relation for the chosen centre (K12). A question is shown only when the data
 * has it or a template of the relation type fits the real context; otherwise an available
 * description is shown. No relation is ever created that the data does not contain.
 */
import type { Sentence, SyntaxLink, Token } from '../models/types';
import { explanationLinks, kazakhTopic, kazakhRelations, type KazakhSentenceOverlay } from './kazakhGrammarOverlay';
import {
  findRussianNoun, findRussianVerb, russianNoun, RUSSIAN_ANIMATE_SUBJECTS, RUSSIAN_PERFECTIVE, RUSSIAN_SENTENCE_VERBS, russianSubjectGender,
  russianSubjectKey, type RussianGenderNumber,
} from './russianPhrase';
import type { WordFormReading } from './wordFormGrammar';

export type RelationLevel = 'word' | 'clause' | 'internal';

export interface SyntaxRelation {
  /** Stable id: head and dependent positions in the data direction. */
  id: string;
  head: number[];
  dependent: number[];
  kind: SyntaxLink['kind'] | 'internal';
  /** Relation code of the Kazakh overlay graph, when the overlay describes the dependent. */
  rel?: string;
  level: RelationLevel;
  status: 'authored' | 'proposed';
  origin: 'card' | 'overlay';
  /** Stored forward question (from the head to the dependent). */
  question?: string;
  evidence?: string;
}

export const relationId = (head: number[], dependent: number[]) => `${head.join(',')}>${dependent.join(',')}`;
const CLAUSE_KINDS = new Set(['clause', 'coordination']);

/** All relations of a sentence, each stored once in the data direction. */
export function sentenceRelations(sentence: Sentence, overlay?: KazakhSentenceOverlay,
  readingAt?: (index: number) => WordFormReading | undefined): SyntaxRelation[] {
  // Without an overlay code, a circumstance of the card is typed by the case of its own reading (dative — direction,
  // locative — place, ablative — source). Other circumstances stay untyped.
  const caseCode = readingAt && ((link: SyntaxLink) => {
    if (link.kind !== 'circumstance' || link.dependent.length !== 1) return undefined;
    const found = readingAt(link.dependent[0])?.words.flat().find(part => part.termId && CASE_IDS.includes(part.termId));
    return found ? ({ dative: 'g', locative: 'l', ablative: 'src' } as Record<string, string>)[found.termId!] : undefined;
  });
  const { original, imported } = explanationLinks(sentence.words, sentence.syntaxLinks, overlay);
  const relOf = (link: SyntaxLink) => overlay?.graph.find(node => node.head !== null && link.dependent.includes(node.index) &&
    link.head.includes(node.head) && !!kazakhRelations[node.rel]?.[1])?.rel;
  const fromLink = (link: SyntaxLink, origin: 'card' | 'overlay'): SyntaxRelation => ({
    id: relationId(link.head, link.dependent), head: [...link.head], dependent: [...link.dependent], kind: link.kind,
    rel: relOf(link) ?? caseCode?.(link),
    level: CLAUSE_KINDS.has(link.kind) ? 'clause' : 'word',
    // Overlay links are on editorial review: never shown as established, whatever the link says.
    status: origin === 'overlay' ? 'proposed' : link.status, origin, question: link.question, evidence: link.evidence,
  });
  const relations = [...original.map(link => fromLink(link, 'card')), ...imported.map(link => fromLink(link, 'overlay'))];
  const known = new Set(relations.map(relation => relation.id));
  for (const node of overlay?.graph ?? []) {
    if (node.head === null || !overlay!.sidecarOnly.includes(node.index)) continue;
    const id = relationId([node.head], [node.index]);
    if (known.has(id)) continue;
    relations.push({ id, head: [node.head], dependent: [node.index], kind: 'internal', rel: node.rel, level: 'internal',
      status: 'proposed', origin: 'overlay' });
  }
  return relations;
}

/** Multiword endpoints (predicate groups, clause predicates) that can be chosen as a centre. */
export function relationGroups(relations: SyntaxRelation[]) {
  const groups = new Map<string, number[]>();
  for (const relation of relations) for (const span of [relation.head, relation.dependent]) {
    if (span.length > 1) groups.set(span.join(','), span);
  }
  return [...groups.values()];
}

export type Direction = 'toDependent' | 'toHead' | 'inside';
export type QuestionOrigin = 'authored' | 'data' | 'template';

export interface RelationView {
  relation: SyntaxRelation;
  direction: Direction;
  /** The other end, to which the centre can move. */
  partner: number[];
  /** The relation is that of a construction which contains the centre. */
  through?: number[];
  question?: string;
  questionOrigin?: QuestionOrigin;
  /** Always present: a plain description that does not depend on a question. */
  description: string;
  meaning: string;
  syntax: string;
  expression: Expression[];
  certainty: string;
  topic?: { id: string; title: string };
  /** The chosen reading of an endpoint contradicts the relation. */
  conflict?: string;
  limitIds: string[];
}

export interface Expression { text: string; termId?: string }

/** Relation content (meaning), by overlay code. */
const MEANING: Record<string, string> = {
  s: 'Тот, о ком или о чём сообщает сказуемое', o: 'Предмет, на который направлено действие',
  i: 'Участник, к которому обращено действие', g: 'Направление или конечная точка действия', l: 'Место действия',
  src: 'Исходная точка действия', path: 'Путь действия', t: 'Время действия', m: 'Способ действия',
  medium: 'Язык или средство действия', com: 'Совместный участник действия', a: 'Признак предмета',
  det: 'Указание на предмет или его количество', deg: 'Степень признака', nmod: 'Ориентир, относительно которого указано место',
  rel: 'Признак предмета по действию', cause: 'Причина основного события', if: 'Условие основного события',
  time: 'Время основного события', conc: 'Обстоятельство, вопреки которому происходит основное событие',
  sim: 'Сопутствующее действие или состояние', seq: 'Предшествующее действие', quote: 'Передаваемое содержание',
  and: 'Параллельное событие', but: 'Противопоставленное событие', result: 'Следствие первого события',
  aux: 'Вспомогательная часть сказуемого', cop: 'Связка именного сказуемого', lex: 'Лексическая часть сказуемого',
  motion: 'Компонент направления движения', cc: 'Сочинительный союз между частями', mark: 'Показатель зависимой части',
  q: 'Вопросительная частица',
};
const KIND_MEANING: Record<SyntaxRelation['kind'], string> = {
  subject: 'Тот, о ком или о чём сообщает сказуемое', object: 'Предмет или участник, на которого направлено действие',
  modifier: 'Признак предмета', circumstance: 'Обстоятельство действия', clause: 'Отношение зависимой части к главной',
  coordination: 'Соединение равноправных частей', internal: 'Часть одной конструкции',
};
const SYNTAX: Record<SyntaxRelation['kind'], string> = {
  subject: 'Подлежащее и сказуемое: главные члены части предложения',
  object: 'Дополнение при сказуемом: подчинительная связь, главное слово — сказуемое',
  circumstance: 'Обстоятельство при сказуемом: подчинительная связь, главное слово — сказуемое',
  modifier: 'Определение при определяемом слове: подчинительная связь внутри группы слов',
  clause: 'Зависимая часть сложного предложения при главной части',
  coordination: 'Сочинённые части сложного предложения',
  internal: 'Связь внутри конструкции или служебный показатель, без отдельного вопроса',
};
/** Cases a dependent may carry for a relation code; a chosen reading with another case contradicts it. */
const EXPECTED_CASES: Record<string, readonly string[]> = {
  s: ['nominative'], o: ['accusative', 'nominative'], i: ['dative'], g: ['dative'], l: ['locative'], src: ['ablative'],
  path: ['ablative'], com: ['instrumental'],
};
const CASE_IDS = ['nominative', 'genitive', 'dative', 'accusative', 'locative', 'ablative', 'instrumental'];

const low = (text: string) => text.toLocaleLowerCase('ru').replace(/[.,!?;:«»"()]/gu, '').trim();
const ru = (token: Token | undefined) => (token?.translation ?? '').replace(/[.,!?;:]/gu, '').trim();
const words = (tokens: Token[], span: number[]) => span.map(index => tokens[index].text.replace(/[.,!?;:]/gu, '')).join(' ');
const ruGroup = (tokens: Token[], span: number[]) => span.map(index => ru(tokens[index])).filter(Boolean).join(' ');

/** The Russian verb of a predicate span, as its translation shows it. */
function spanVerb(tokens: Token[], span: number[]) {
  for (const index of span) {
    const found = findRussianVerb(tokens[index].translation);
    if (found) return { ...found, text: low(tokens[index].translation) };
  }
  const joined = findRussianVerb(ruGroup(tokens, span));
  return joined && { ...joined, text: low(ruGroup(tokens, span)) };
}
type SpanVerb = NonNullable<ReturnType<typeof spanVerb>>;

const DO = RUSSIAN_SENTENCE_VERBS.find(verb => verb.lemma === 'делать')!;
const DONE = RUSSIAN_SENTENCE_VERBS.find(verb => verb.lemma === 'сделать')!;
/** «делает / сделали / сделает» in the slot of the predicate: same tense, person, number, gender and aspect. */
function doForm(verb: SpanVerb) {
  const perfective = RUSSIAN_PERFECTIVE.has(verb.verb.lemma);
  if (verb.verb.lemma === 'быть') return undefined;
  if (verb.past) return DONE.past[verb.past];
  if (verb.person === undefined) return undefined;
  return (perfective ? DONE : DO).nonPast[verb.person];
}
/** «происходит / произошло / произойдёт» for clause questions. */
function happenForm(verb: SpanVerb) {
  if (verb.past) return 'произошло';
  return RUSSIAN_PERFECTIVE.has(verb.verb.lemma) || verb.verb.lemma === 'быть' ? 'произойдёт' : 'происходит';
}
/** Third person singular masculine form for «Кто положил?», «Кто читает?». */
function whoForm(verb: SpanVerb, what: boolean) {
  // «Кто положил?», but «Что сломалось?»: the pronoun «что» agrees in the neuter.
  const form = verb.past ? verb.verb.past[what ? 'n' : 'm'] : verb.verb.nonPast[2];
  return (verb.negative ? 'не ' : '') + form;
}
const PERSONAL_PRONOUNS = new Set(['я', 'ты', 'мы', 'вы']);
function animacy(token: Token | undefined): 'animate' | 'inanimate' | undefined {
  const key = russianSubjectKey(token?.translation);
  if (!key) return;
  if (RUSSIAN_ANIMATE_SUBJECTS.has(key) || PERSONAL_PRONOUNS.has(key)) return 'animate';
  const noun = findRussianNoun(token?.translation);
  if (noun) return noun.animate ? 'animate' : 'inanimate';
  return russianSubjectGender(token?.translation) ? 'inanimate' : undefined;
}
function nounGender(token: Token | undefined): RussianGenderNumber | undefined {
  return russianSubjectGender(token?.translation) ?? findRussianNoun(token?.translation)?.gender;
}
/** The head noun in the nominative («книгу» → «книга»), as the question «Какая книга?» needs it. */
function nominative(token: Token | undefined) {
  const key = russianSubjectKey(token?.translation);
  if (!key) return undefined;
  if (russianSubjectGender(token?.translation)) return { text: key, plural: russianSubjectGender(token?.translation) === 'pl' };
  const noun = findRussianNoun(token?.translation);
  if (!noun) return undefined;
  const plural = (['nom', 'acc', 'gen', 'prep'] as const).some(c => russianNoun(noun, true, c)?.replace(/ё/gu, 'е') === key) &&
    !(['nom', 'acc', 'gen', 'prep'] as const).some(c => russianNoun(noun, false, c)?.replace(/ё/gu, 'е') === key);
  const text = russianNoun(noun, plural, 'nom');
  return text ? { text, plural } : undefined;
}
const WHICH: Record<RussianGenderNumber, string> = { m: 'Какой', f: 'Какая', n: 'Какое', pl: 'Какие' };
const WHICH_REL: Record<RussianGenderNumber, string> = { m: 'Который', f: 'Которая', n: 'Которое', pl: 'Которые' };
const capital = (text: string) => text.slice(0, 1).toLocaleUpperCase('ru') + text.slice(1);

/** Question from the head to the dependent: the answer is the dependent. */
function forwardQuestion(relation: SyntaxRelation, tokens: Token[]): { text: string; origin: QuestionOrigin } | undefined {
  if (relation.origin === 'card' && relation.status === 'authored' && relation.question) return { text: relation.question, origin: 'authored' };
  const data = relation.rel ? kazakhRelations[relation.rel]?.[2] ?? undefined : relation.question;
  const fallback = data ? { text: data, origin: 'data' as const } : undefined;
  if (relation.level === 'internal') return undefined;
  const code = relation.rel;
  const verb = spanVerb(tokens, relation.head);
  const dependent = tokens[relation.dependent[0]];
  const live = animacy(dependent);
  // «быть» is a copula or an auxiliary here: a question about it («Где буду?») would ask about nothing.
  if (verb?.verb.lemma === 'быть') return fallback;
  const asked = verb && (verb.negative ? 'не ' : '') + verb.text.replace(/^не /u, '');
  const make = (text: string) => ({ text, origin: 'template' as const });
  if (code === 's' || (!code && relation.kind === 'subject')) {
    // A copula («быть») carries no action to ask about: keep the data question.
    if (!verb || verb.verb.lemma === 'быть') return fallback;
    return make(`${live === 'animate' ? 'Кто' : live === 'inanimate' ? 'Что' : 'Кто или что'} ${whoForm(verb, live === 'inanimate')}?`);
  }
  if (code === 'o' || (!code && relation.kind === 'object')) {
    if (!verb) return fallback;
    return make(`${live === 'animate' ? 'Кого' : live === 'inanimate' ? 'Что' : 'Кого или что'} ${asked}?`);
  }
  const circumstance: Record<string, string> = {
    i: 'Кому', l: 'Где', src: 'Откуда', path: 'Каким путём', t: 'Когда', m: 'Как', medium: 'На каком языке',
    com: 'С кем', g: live === 'animate' ? 'К кому' : 'Куда',
  };
  if (code && circumstance[code]) return verb ? make(`${circumstance[code]} ${asked}?`) : fallback;
  if (code === 'a' || code === 'rel' || code === 'det' || (!code && relation.kind === 'modifier')) {
    const head = tokens[relation.head[0]];
    const found = relation.head.length === 1 ? nominative(head) : undefined;
    const gender = found?.plural ? 'pl' : nounGender(head);
    if (!gender || !found) return fallback;
    const noun = found.text;
    if (code === 'rel') return make(`${WHICH_REL[gender]} именно ${noun}?`);
    if (code === 'det') return make(`${WHICH[gender]} именно ${noun}?`);
    return make(`${WHICH[gender]} ${noun}?`);
  }
  if (code === 'cause' && verb) return make(`Почему ${asked}?`);
  if (code === 'if' && verb) return make(`При каком условии ${asked}?`);
  return fallback;
}

/** Question from the dependent to the head: a semantic question in context, not the forward one reversed. */
function reverseQuestion(relation: SyntaxRelation, tokens: Token[]): string | undefined {
  if (relation.level === 'internal') return undefined;
  const code = relation.rel ?? ({ subject: 's', object: 'o', modifier: 'a' } as Record<string, string>)[relation.kind];
  const verb = spanVerb(tokens, relation.head);
  const head = tokens[relation.head[0]];
  const dependent = tokens[relation.dependent[0]];
  const done = verb && doForm(verb);
  if (code === 's') {
    if (!done || relation.dependent.length !== 1 || !ru(dependent)) return;
    const who = ru(dependent).toLocaleLowerCase('ru') === ru(dependent) || /^[А-ЯЁ][а-яё]+$/u.test(ru(dependent)) && !russianSubjectGender(ru(dependent))
      ? ru(dependent) : low(ru(dependent));
    return verb.negative ? `Чего не ${done} ${who}?` : `Что ${done} ${who}?`;
  }
  const place: Record<string, string> = {
    o: animacy(dependent) === 'animate' ? 'с этим участником' : 'с этим предметом', i: 'по отношению к этому участнику',
    g: 'в этом направлении', l: 'в этом месте', src: 'из этого места', path: 'этим путём', t: 'в это время', m: 'таким образом',
    medium: 'на этом языке', com: 'вместе с этим участником',
  };
  if (code && place[code]) return done ? `Что ${verb!.negative ? 'не ' : ''}${done} ${place[code]}?` : undefined;
  if (code === 'a') {
    const live = relation.head.length === 1 ? animacy(head) : undefined;
    return `${live === 'animate' ? 'Кто' : live === 'inanimate' ? 'Что' : 'Кто или что'} обладает этим признаком?`;
  }
  if (code === 'deg') return 'Какой признак усилен?';
  if (code === 'det') return 'Что именно выделено?';
  if (code === 'rel') return 'Кого или что определяет эта часть?';
  const happen = verb ? happenForm(verb) : undefined;
  const clause: Record<string, string | undefined> = {
    cause: happen && `Что ${happen} по этой причине?`, if: happen && `Что ${happen} при этом условии?`,
    time: happen && `Что ${happen} в это время?`, conc: happen && `Что ${happen} вопреки этому?`,
    seq: 'Что сделали после этого?', sim: 'Какое основное действие сопровождает это?',
    and: 'С каким событием соединено это событие?', but: 'Чему противопоставлено это событие?', result: 'Что стало причиной этого?',
  };
  return code ? clause[code] : undefined;
}

function describe(relation: SyntaxRelation, tokens: Token[], direction: Direction) {
  const head = `«${words(tokens, relation.head)}»`;
  const dependent = `«${words(tokens, relation.dependent)}»`;
  const role = (relation.rel && MEANING[relation.rel]) ?? KIND_MEANING[relation.kind];
  if (direction === 'toDependent') return `${dependent} зависит от ${head}. ${role}.`;
  if (direction === 'toHead') return `${dependent} относится к главному слову ${head}. ${role}.`;
  return `${dependent} и ${head} — части одной конструкции. ${role}.`;
}

/** Grammatical means: case or ending of the chosen reading, markers of a clause, word order. */
function expression(relation: SyntaxRelation, tokens: Token[], overlay: KazakhSentenceOverlay | undefined, readingAt: (index: number) => WordFormReading | undefined): Expression[] {
  const out: Expression[] = [];
  const dependentReading = relation.dependent.length === 1 ? readingAt(relation.dependent[0]) : undefined;
  const parts = dependentReading?.words.flat() ?? [];
  const caseParts = parts.filter(part => part.termId && CASE_IDS.includes(part.termId));
  if (relation.level === 'word') {
    const visible = caseParts.find(part => part.text);
    if (visible) out.push({ text: `Окончание «-${visible.text}»: ${CASE_LABELS[visible.termId!]} падеж`, termId: visible.termId });
    else if (dependentReading?.termId === 'bareObject') out.push({ text: 'Дополнение без окончания', termId: 'bareObject' });
    else if (caseParts.length) out.push({ text: 'Без падежного окончания: именительный падеж', termId: 'nominative' });
    if (relation.rel === 's' || relation.kind === 'subject') {
      const head = relation.head.map(index => readingAt(index)).find(Boolean);
      const person = head?.words.flat().find(part => part.termId === 'person' && part.text);
      if (person) out.push({ text: `Сказуемое согласуется с подлежащим: личное окончание «-${person.text}»`, termId: 'person' });
    }
    if (relation.kind === 'modifier' && relation.rel !== 'rel') out.push({ text: 'Определение не изменяется вместе с определяемым словом' });
    if (relation.rel === 'rel') {
      const participle = parts.find(part => part.termId === 'participle');
      if (participle) out.push({ text: `Причастие «-${participle.text}» определяет следующее слово`, termId: 'participle' });
    }
  }
  if (relation.level === 'clause' && overlay) {
    const span = new Set(relation.dependent);
    const clause = overlay.clauses.find(item => item.predicateTokens.some(index => span.has(index)));
    const markers = overlay.graph.filter(node => (node.rel === 'mark' || node.rel === 'cc') &&
      (span.has(node.head ?? -1) || (clause?.members.includes(node.index) ?? false)));
    for (const marker of markers) out.push({ text: `${node(marker.rel)} «${words(tokens, [marker.index])}»` });
    const conditional = relation.rel === 'if' && relation.dependent.map(index => tokens[index].text).find(text => /с[аеә]\W*$/iu.test(text));
    if (conditional && !markers.length) out.push({ text: `Условная форма «${conditional}»` });
  }
  const before = relation.dependent[0] < relation.head[0];
  const order = `Порядок: «${words(tokens, relation.dependent)}» стоит ${before ? 'перед' : 'после'} «${words(tokens, relation.head)}»`;
  if (relation.level !== 'internal') out.push({ text: order });
  return out;
}
const node = (rel: string) => rel === 'mark' ? 'Показатель зависимой части' : 'Союз';

function conflictOf(relation: SyntaxRelation, readingAt: (index: number) => WordFormReading | undefined, tokens: Token[]) {
  const expected = relation.rel ? EXPECTED_CASES[relation.rel] : undefined;
  if (!expected || relation.dependent.length !== 1) return;
  const reading = readingAt(relation.dependent[0]);
  const found = reading?.words.flat().find(part => part.termId && CASE_IDS.includes(part.termId));
  if (!found || expected.includes(found.termId!) || (reading?.termId === 'bareObject' && relation.rel === 'o')) return;
  return `При выбранном чтении «${tokens[relation.dependent[0]].text}» — ${CASE_LABELS[found.termId!]} падеж. Для этой связи в данных ожидается ${expected.map(id => CASE_LABELS[id]).join(' или ')} падеж, поэтому связь при этом чтении не подтверждается.`;
}
const CASE_LABELS: Record<string, string> = {
  nominative: 'именительный', accusative: 'винительный', dative: 'дательно-направительный', locative: 'местный',
  ablative: 'исходный', instrumental: 'творительный', genitive: 'родительный',
};

const contains = (span: number[], centre: number[]) => centre.every(index => span.includes(index));

/**
 * Projection of every stored relation for the chosen centre: the question asked from the centre
 * (its answer is the partner), the plain description, content, syntax and grammatical means.
 */
export function projectRelations(relations: SyntaxRelation[], centre: number[], sentence: Sentence,
  overlay: KazakhSentenceOverlay | undefined, readingAt: (index: number) => WordFormReading | undefined = () => undefined): RelationView[] {
  const tokens = sentence.words;
  const views: RelationView[] = [];
  for (const relation of relations) {
    const atHead = contains(relation.head, centre);
    const atDependent = contains(relation.dependent, centre);
    let direction: Direction;
    if (atHead && atDependent) continue;
    if (centre.length > 1 && relation.level === 'internal' && relation.head.concat(relation.dependent).every(index => centre.includes(index))) direction = 'inside';
    else if (atHead) direction = 'toDependent';
    else if (atDependent) direction = 'toHead';
    else continue;
    const own = direction === 'toHead' ? relation.dependent : relation.head;
    const partner = direction === 'toDependent' ? relation.dependent : direction === 'toHead' ? relation.head : relation.dependent;
    const conflict = conflictOf(relation, readingAt, tokens);
    const forward = forwardQuestion(relation, tokens);
    const reverse = reverseQuestion(relation, tokens);
    const question = conflict ? undefined : direction === 'toDependent' ? forward : direction === 'toHead' && reverse
      ? { text: reverse, origin: 'template' as const } : undefined;
    const topicId = relation.rel ? kazakhRelations[relation.rel]?.[3] ?? undefined : undefined;
    const topic = kazakhTopic(topicId);
    const limitIds: string[] = [];
    if (relation.status === 'proposed') limitIds.push('relation-proposed');
    if (question?.origin === 'template') limitIds.push('relation-question-templates');
    if (!question && direction !== 'inside' && relation.level !== 'internal' && !conflict) limitIds.push('relation-question-unknown');
    if (relation.level === 'clause') limitIds.push('relation-clause-scope');
    const expressed = expression(relation, tokens, overlay, readingAt);
    if (!expressed.some(item => !item.text.startsWith('Порядок')) && relation.level !== 'internal') limitIds.push('relation-expression');
    views.push({
      relation, direction, partner, through: own.length > centre.length ? own : undefined,
      question: question && { ...question, text: capital(question.text) }.text, questionOrigin: question?.origin,
      description: describe(relation, tokens, direction),
      meaning: (relation.rel && MEANING[relation.rel]) ?? KIND_MEANING[relation.kind],
      syntax: SYNTAX[relation.kind] + (relation.level === 'internal' ? '' : `. Главное слово — «${words(tokens, relation.head)}», зависимое — «${words(tokens, relation.dependent)}»`),
      expression: expressed,
      certainty: relation.origin === 'card'
        ? relation.status === 'authored' ? 'Связь размечена автором карточки' : 'Связь предложена ИИ при создании карточки и не проверена'
        : 'Связь из локальной разметки казахской грамматики, на редакционной проверке: предложена, не установлена',
      topic: topic && topicId ? { id: topicId, title: topic.titleRu } : undefined,
      conflict, limitIds,
    });
  }
  const order: Record<Direction, number> = { toHead: 0, toDependent: 1, inside: 2 };
  return views.sort((a, b) => order[a.direction] - order[b.direction] || a.partner[0] - b.partner[0]);
}

/** The part of a complex sentence the centre belongs to, from the overlay clauses only. */
export function clauseOf(overlay: KazakhSentenceOverlay | undefined, centre: number[]) {
  if (!overlay || overlay.clauses.length < 2) return;
  // Parts are numbered in the order of the sentence, not in the order of the data.
  const ordered = [...overlay.clauses].sort((a, b) => Math.min(...a.members) - Math.min(...b.members));
  const index = ordered.findIndex(clause => centre.every(position => clause.members.includes(position)));
  if (index < 0) return;
  return { index, clause: ordered[index], count: ordered.length };
}

/** Default centre: the main predicate (root) of the overlay, else the head of the first relation. */
export function defaultCentre(relations: SyntaxRelation[], overlay?: KazakhSentenceOverlay): number[] | undefined {
  const root = overlay?.clauses.find(clause => clause.relation === 'root');
  if (root) return root.predicateTokens;
  const heads = relations.filter(relation => relation.level !== 'internal').map(relation => relation.head);
  const dependents = new Set(relations.flatMap(relation => relation.dependent));
  return heads.find(head => head.every(index => !dependents.has(index))) ?? heads[0];
}
