import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Token } from '../src/models/types';
import { localWordForm, grammarFor, pronounForm, synthesisLexeme, synthesizeForm, type WordFormReading } from '../src/services/wordFormGrammar';
import { findRussianNoun, russianNoun, russianPossessive, RUSSIAN_NOUNS } from '../src/services/russianPhrase';
import { realizeThought, wordThoughtSubject, RELATIONS, type NominalThought } from '../src/services/wordThought';

const grammar = grammarFor('kz')!;
const token = (text: string, dictionary_form: string, role: Token['role'], translation = '', label = 'Noun'): Token => ({
  text, dictionary_form, role, label, translation, clauseIndex: 0, is_in_my_dict: false,
});
const read = (text: string, lemma: string, role: Token['role'] = 'Object', translation = '') =>
  localWordForm({ token: token(text, lemma, role, translation), sentence: text, language: 'kz' }).readings.find(item => !item.model)!;
const noun = (lemma: string, chain: string[]) => {
  const result = synthesizeForm(grammar, synthesisLexeme(grammar, lemma, 'noun')!, chain.map(id => ({ id })));
  assert.equal(result.status, 'supported', lemma + chain.join('+'));
  return result.status === 'supported' ? result : undefined!;
};
const verb = (lemma: string, stem: string, agreement: string, chain = ['presentFuture']) => {
  const result = synthesizeForm(grammar, synthesisLexeme(grammar, lemma, 'verb', stem)!,
    [...chain.map(id => ({ id })), { id: 'personPresent', meaning: agreement }]);
  return result.status === 'supported' ? result : undefined;
};
const subjectFor = (sentence: string, tokens: Token[], index: number) => {
  const reading = localWordForm({ token: tokens[index], sentence, language: 'kz', tokens, index } as never).readings.find(item => !item.model)!;
  return wordThoughtSubject(grammar, reading, tokens[index].text, { token: tokens[index], tokens, index })!;
};

test('synthesizes nominal forms across phonological classes and verifies them with the analyzer', () => {
  const cases: [string, string[], string][] = [
    ['кітап', ['plural', 'poss1plural', 'accusative'], 'кітаптарымызды'],
    ['кітап', ['poss1', 'dative'], 'кітабыма'],
    ['кітап', ['poss3', 'dative'], 'кітабына'],
    ['кітап', ['poss3', 'ablative'], 'кітабынан'],
    ['кітап', ['poss3', 'locative'], 'кітабында'],
    ['мектеп', ['poss2polite', 'accusative'], 'мектебіңізді'],
    ['үй', ['plural', 'locative'], 'үйлерде'],
    ['үй', ['poss1plural', 'dative'], 'үйімізге'],
    ['бала', ['poss1plural', 'dative'], 'баламызға'],
    ['тау', ['dative'], 'тауға'],
    ['құжат', ['ablative'], 'құжаттан'],
    ['мәтін', ['plural', 'poss3', 'accusative'], 'мәтіндерін'],
    ['сөмке', ['ablative'], 'сөмкеден'],
    ['дәптер', ['plural', 'dative'], 'дәптерлерге'],
  ];
  for (const [lemma, chain, expected] of cases) {
    const result = noun(lemma, chain);
    assert.equal(result.text, expected, `${lemma} + ${chain.join(' + ')}`);
    assert.equal(result.verified, true, `${expected} is read back by the analyzer`);
    assert.deepEqual(result.reading.words[0].slice(1).map(part => part.ruleId), chain);
  }
  // A pronoun is not a regular noun: no synthesis rather than a wrong form.
  assert.equal(synthesisLexeme(grammar, 'мен', 'noun'), undefined);
});

test('synthesizes the agreeing verb with real paradigms and exceptions', () => {
  assert.equal(verb('қарау', 'қара', '1-е лицо ед. числа: мен.')?.text, 'қараймын');
  assert.equal(verb('оқу', 'оқы', '1-е лицо мн. числа: біз.')?.text, 'оқимыз');
  assert.equal(verb('іздеу', 'ізде', '2-е лицо, вежливо: сіз.')?.text, 'іздейсіз');
  assert.equal(verb('тұру', 'тұр', '2-е лицо мн. числа, вежливо: сіздер.')?.text, 'тұрасыздар');
  assert.equal(verb('бару', 'бар', '2-е лицо мн. числа: сендер.')?.text, 'барасыңдар');
  assert.equal(verb('салу', 'сал', '3-е лицо: ол или олар.')?.text, 'салады');
  assert.equal(verb('келу', 'кел', 'несуществующее лицо'), undefined);
  assert.deepEqual(['мен', 'сен', 'ол', 'біз', 'сіз', 'олар'].map(item => pronounForm(grammar, item, 'genitive')),
    ['менің', 'сенің', 'оның', 'біздің', 'сіздің', 'олардың']);
});

test('agrees the Russian thought without inventing irregular forms', () => {
  const book = findRussianNoun('книга')!;
  assert.equal(russianNoun(book, true, 'prep'), 'книгах');
  assert.equal(russianNoun(book, false, 'gen'), 'книги');
  assert.equal(russianNoun(findRussianNoun('сумка')!, true, 'gen'), 'сумок');
  assert.equal(russianNoun(findRussianNoun('дом')!, true, 'acc'), 'дома');
  assert.equal(findRussianNoun('в тетрадь')?.lemma, 'тетрадь');
  assert.equal(russianPossessive('self', book, false, 'acc'), 'свою');
  assert.equal(russianPossessive('our', findRussianNoun('дом')!, false, 'prep'), 'нашем');
  assert.equal(russianPossessive('my', findRussianNoun('письмо')!, false, 'acc'), 'моё');
  assert.equal(russianPossessive('her', book, true, 'gen'), 'её');
  // A plural genitive with a cluster needs an explicit form.
  assert.equal(russianNoun({ lemma: 'ручка', gender: 'f', classes: [] }, true, 'gen'), undefined);
  assert.ok(RUSSIAN_NOUNS.every(item => (['nom', 'acc', 'gen', 'prep'] as const).every(c => russianNoun(item, false, c))));
});

const sentence = 'Балалар кітаптарымызды сөмкеге салды.';
const tokens = [token('Балалар', 'бала', 'Subject', 'дети'), token('кітаптарымызды', 'кітап', 'Object', 'наши книги'),
  token('сөмкеге', 'сөмке', 'Adverbial', 'в сумку'), token('салды', 'салу', 'Predicate', 'положили', 'Verb')];

test('starts from the selected word and its sentence, and preserves the source', () => {
  const subject = subjectFor(sentence, tokens, 1);
  const before = JSON.stringify(subject.original);
  assert.deepEqual(subject.initial, { kind: 'nominal', actor: 'they', possessor: 'our', plural: true, relation: 'put' });
  const result = realizeThought(subject, subject.initial);
  assert.equal(result.thought.map(item => item.text).join(' '), 'Они кладут наши книги');
  assert.deepEqual(result.kazakh, { words: ['Олар', 'біздің', 'кітаптарымызды', 'салады.'], focus: 2 });
  assert.equal(result.form?.text, 'кітаптарымызды');
  assert.equal(result.changes.length, 0, 'Nothing changed yet');
  realizeThought(subject, { ...subject.initial, actor: 'i', plural: false, relation: 'look' });
  assert.equal(JSON.stringify(subject.original), before, 'The source reading is never mutated');
  // A different word of the same sentence starts from its own context.
  const bag = subjectFor(sentence, tokens, 2);
  assert.equal(bag.initial.relation, 'putInto');
  assert.equal(realizeThought(bag, bag.initial).form?.text, 'сөмкеге');
});

test('changes actor, possessor and number independently (T17)', () => {
  const subject = subjectFor(sentence, tokens, 1);
  const at = (state: Partial<NominalThought>) => realizeThought(subject, { ...subject.initial, ...state });
  const weMine = at({ actor: 'we', possessor: 'my', plural: false, relation: 'read' });
  assert.equal(weMine.thought.map(item => item.text).join(' '), 'Мы читаем мою книгу');
  assert.equal(weMine.kazakh?.words.join(' '), 'Біз менің кітабымды оқимыз.');
  const iTheirs = at({ actor: 'i', possessor: 'their', plural: true, relation: 'look' });
  assert.equal(iTheirs.thought.map(item => item.text).join(' '), 'Я смотрю на их книги');
  assert.equal(iTheirs.kazakh?.words.join(' '), 'Мен олардың кітаптарына қараймын.');
  const verbChange = iTheirs.changes.find(change => change.slot === 'verb')!;
  assert.deepEqual([verbChange.before, verbChange.after], ['салады', 'қараймын']);
  assert.match(verbChange.cause, /қарау/u);
  assert.match(verbChange.cause, /-мын/u);
  const he = at({ actor: 'he', possessor: 'self', plural: false, relation: 'look' });
  const she = at({ actor: 'she', possessor: 'self', plural: false, relation: 'look' });
  assert.equal(he.thought[0].text, 'Он');
  assert.equal(she.thought[0].text, 'Она');
  assert.deepEqual(he.kazakh, she.kazakh, 'No gender in the Kazakh form');
  assert.equal(she.kazakh?.words.join(' '), 'Ол өз кітабына қарайды.');
  const polite = at({ actor: 'youPolite', possessor: 'self', plural: true, relation: 'look' });
  assert.equal(polite.kazakh?.words.join(' '), 'Сіз өз кітаптарыңызға қарайсыз.');
  const plural = at({ actor: 'youPlural', possessor: 'none', plural: false, relation: 'look' });
  assert.equal(plural.kazakh?.words.join(' '), 'Сендер кітапқа қарайсыңдар.');
  assert.equal(plural.thought.map(item => item.text).join(' '), 'Вы смотрите на чей? книгу');
  // Unsupported in the local base: an explicit limit and alternatives, no form.
  const limited = at({ actor: 'youPlural', possessor: 'self' });
  assert.equal(limited.status, 'insufficient');
  assert.equal(limited.form, undefined);
  assert.ok(limited.alternatives.some(item => item.apply?.actor === 'youPolitePlural'));
  assert.equal(at({ possessor: 'yourPlural' }).form, undefined);
});

test('selects the form from the relation in context, not from a preposition (T18)', () => {
  const subject = subjectFor(sentence, tokens, 1);
  const form = (relation: string, plural = false) => realizeThought(subject,
    { ...subject.initial, actor: 'we', possessor: 'none', plural, relation });
  assert.equal(form('read').form?.text, 'кітапты');
  assert.equal(form('look').form?.text, 'кітапқа');
  assert.equal(form('takeFrom', true).form?.text, 'кітаптардан');
  const search = form('searchIn');
  assert.equal(search.form?.text, 'кітаптан', 'Russian «в» but the Kazakh ablative');
  assert.equal(search.status, 'alternatives');
  assert.ok(search.alternatives.some(item => item.text === 'кітапта'));
  assert.ok(!subject.relations.some(item => item.id === 'liveIn'), 'A book is not a dwelling');
  const casePart = form('look').changes.find(item => item.slot === 'case')!;
  assert.match(casePart.cause, /қарау/u);
  assert.equal(casePart.termId, 'dative');
  // Other lemmas and contexts.
  const house = subjectFor('Ол үлкен үйде тұрады.', [token('Ол', 'ол', 'Subject', 'он', 'Pronoun'),
    token('үлкен', 'үлкен', 'Attribute', 'большом', 'Adjective'), token('үйде', 'үй', 'Adverbial', 'в доме'),
    token('тұрады', 'тұру', 'Predicate', 'живёт', 'Verb')], 2);
  assert.equal(house.initial.relation, 'liveIn');
  assert.equal(house.initial.actor, 'he');
  const ours = realizeThought(house, { ...house.initial, actor: 'we', possessor: 'self' });
  assert.equal(ours.thought.map(item => item.text).join(' '), 'Мы живём в своём доме');
  assert.equal(ours.kazakh?.words.join(' '), 'Біз өз үйімізде тұрамыз.');
  const notebook = subjectFor('Мен жаңа сөздерді дәптерге жазамын.', [token('Мен', 'мен', 'Subject', 'я', 'Pronoun'),
    token('жаңа', 'жаңа', 'Attribute_Object', 'новые', 'Adjective'), token('сөздерді', 'сөз', 'Object', 'слова'),
    token('дәптерге', 'дәптер', 'Adverbial', 'в тетрадь'), token('жазамын', 'жазу', 'Predicate', 'пишу', 'Verb')], 3);
  assert.equal(notebook.initial.relation, 'writeIn');
  assert.equal(notebook.initial.actor, 'i');
  assert.equal(realizeThought(notebook, { ...notebook.initial, possessor: 'self', plural: true }).kazakh?.words.join(' '),
    'Мен өз дәптерлеріме жазамын.');
});

test('keeps unknown Russian words and bare objects explicit', () => {
  const pen = subjectFor('Мен қаламды алдым.', [token('Мен', 'мен', 'Subject', 'я', 'Pronoun'),
    token('қаламды', 'қалам', 'Object', 'ручку'), token('алдым', 'алу', 'Predicate', 'взял', 'Verb')], 1);
  assert.equal(pen.noun, undefined);
  const result = realizeThought(pen, pen.initial);
  // Meaning class unknown: only «смотреть на» stays offered (алу + accusative is not in the registry).
  assert.deepEqual(pen.relations.map(item => item.id), ['look']);
  assert.equal(result.form?.text, 'қаламға');
  assert.ok(result.limits.some(limit => /Русское слово не найдено/u.test(limit)));
  const bare = subjectFor('Кішкентай ұл жаңа кітап оқиды.', [token('Кішкентай', 'кішкентай', 'Attribute_Subject', 'маленький', 'Adjective'),
    token('ұл', 'ұл', 'Subject', 'мальчик'), token('жаңа', 'жаңа', 'Attribute_Object', 'новую', 'Adjective'),
    token('кітап', 'кітап', 'Object', 'книгу'), token('оқиды', 'оқу', 'Predicate', 'читает', 'Verb')], 3);
  const initial = realizeThought(bare, bare.initial);
  assert.equal(initial.form?.text, 'кітап', 'The indefinite object keeps its bare form');
  assert.ok(initial.alternatives.some(item => item.text === 'кітапты'));
  assert.ok(RELATIONS.every(relation => !JSON.stringify({ ...relation, evidence: [] }).match(/кітап|үй|сөмке|дәптер/u)), 'No noun forms in the registry');
});

void ({} as WordFormReading); void read;

test('keeps the open scientific limits in the registry and links them to the constructor (D1 acceptance fix)', async () => {
  const { KNOWLEDGE_LIMITS, knowledgeLimit } = await import('../src/services/knowledgeLimits');
  for (const id of ['government-unconfirmed', 'lexical-coverage', 'possessive-sender']) assert.ok(knowledgeLimit(id), id);
  assert.equal(new Set(KNOWLEDGE_LIMITS.map(limit => limit.id)).size, KNOWLEDGE_LIMITS.length);
  // UI-01F: every LIMITS.md entry has an executable copy (relation-alternatives and construction-meaning included).
  for (const id of ['relation-alternatives', 'construction-meaning']) assert.ok(knowledgeLimit(id), id);
  assert.match(knowledgeLimit('government-unconfirmed')!.statement, /қарау[\s\S]*алу[\s\S]*іздеу/u);
  // Every editorial government of the relation registry points to the open limit.
  const editorial = RELATIONS.flatMap(relation => relation.evidence.filter(item => item.kind === 'editorial').map(item => [relation.verb.lemma, item.limitId]));
  assert.deepEqual([...new Set(editorial.map(([lemma]) => lemma))].sort(), ['алу', 'іздеу', 'қарау']);
  assert.ok(editorial.every(([, limitId]) => limitId === 'government-unconfirmed'));

  const sentence = 'Балалар кітаптарымызды сөмкеге салды.';
  const tokens = [token('Балалар', 'бала', 'Subject'), token('кітаптарымызды', 'кітап', 'Object', 'наши книги'),
    token('сөмкеге', 'сөмке', 'Adverbial'), token('салды', 'салу', 'Predicate', 'положили', 'Verb')];
  const subject = subjectFor(sentence, tokens, 1);
  const state = (patch: Partial<NominalThought>) => ({ ...subject.initial, ...patch });
  assert.deepEqual(realizeThought(subject, state({ relation: 'look' })).limitIds, ['government-unconfirmed']);
  assert.deepEqual(realizeThought(subject, state({ relation: 'put' })).limitIds, []);
  assert.ok(realizeThought(subject, state({ possessor: 'yourPlural' })).limitIds.includes('possessive-sender'));
  assert.ok(realizeThought(subject, state({ actor: 'youPlural', possessor: 'self' })).limitIds.includes('possessive-sender'));
  const pen = subjectFor('Мен қаламды алдым.', [token('Мен', 'мен', 'Subject'), token('қаламды', 'қалам', 'Object', 'ручку'),
    token('алдым', 'алу', 'Predicate', 'взял', 'Verb')], 1);
  assert.ok(realizeThought(pen, pen.initial).limitIds.includes('lexical-coverage'));
});
