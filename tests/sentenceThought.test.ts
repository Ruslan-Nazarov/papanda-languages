import assert from 'node:assert/strict';
import { test } from 'node:test';
import sentences from '../src/data/sentences.json';
import type { Sentence, Token } from '../src/models/types';
import { knowledgeLimit, SENTENCE_SCOPE_LIMITS } from '../src/services/knowledgeLimits';
import {
  applyAlternative, applySlot, realizeSentence, sentenceSlot, sentenceThoughtSubject, type SentenceState,
} from '../src/services/sentenceThought';

const token = (text: string, lemma: string, role: Token['role'], translation: string, label: string): Token => ({
  text, dictionary_form: lemma, role, label, translation, clauseIndex: 0, is_in_my_dict: false,
});
const adhoc = (words: Token[], sentence: string): Sentence => ({ id: `adhoc-${sentence}`, language: 'kz', sentence, words });
const read = adhoc([token('Мен', 'мен', 'Subject', 'я', 'Pronoun'), token('кітап', 'кітап', 'Object', 'книгу', 'Noun'),
  token('оқыдым', 'оқу', 'Predicate', 'прочитал', 'Verb')], 'Мен кітап оқыдым.');
const seed = (id: string) => (sentences as Sentence[]).find(sentence => sentence.id === id)!;
const run = (sentence: Sentence, steps: [string, string][]) => {
  const subject = sentenceThoughtSubject(sentence)!;
  assert.ok(subject, sentence.id);
  const state = steps.reduce<SentenceState>((current, [slot, value]) => applySlot(current, slot, value), subject.initial);
  return { subject, state, result: realizeSentence(subject, state) };
};

test('T19: changing the actor changes the subject and, as a dependency, the personal ending of its predicate', () => {
  const { result } = run(read, [['actor:0', 'you']]);
  assert.equal(result.status, 'supported');
  assert.equal(result.text, 'Сен кітап оқыдың.');
  assert.deepEqual(result.changes.map(change => [change.kind, change.before, change.after]), [['subject', 'Мен', 'Сен'], ['predicate', 'оқыдым', 'оқыдың']]);
  const predicate = result.changes.find(change => change.kind === 'predicate')!;
  assert.match(predicate.chain.join(' → '), /согласуется с подлежащим в лице и числе/u);
  assert.match(predicate.reasons[0].text, /окончание -ң/u);
  assert.ok(result.checks.every(check => check.ok));
  assert.ok(result.unchanged.some(note => note.includes('«кітап»')));
  assert.equal(result.translation?.text, 'Ты прочитал(а) книгу.');
});

test('T19: tense, negation and person combine; every intermediate dependency is named', () => {
  const negative = run(read, [['verb:0', 'polarity:negative']]).result;
  assert.equal(negative.text, 'Мен кітап оқымадым.');
  const all = run(read, [['actor:0', 'we'], ['verb:0', 'tense:presentFuture'], ['verb:0', 'polarity:negative']]).result;
  assert.equal(all.text, 'Біз кітап оқымаймыз.');
  const reasons = all.changes.find(change => change.kind === 'predicate')!.reasons;
  assert.ok(reasons.some(reason => !reason.dependent && /Отрицание/u.test(reason.text)));
  assert.ok(reasons.some(reason => !reason.dependent && /Время/u.test(reason.text)));
  assert.ok(reasons.some(reason => reason.dependent && /Ряд личных окончаний/u.test(reason.text)));
  // The source sentence of the base: а/е becomes й after the negation, with the reason given as a consequence.
  const tea = run(seed('kz_5'), [['verb:0', 'polarity:negative']]).result;
  assert.equal(tea.text, 'Мен таңертең ыстық шай ішпеймін.');
  assert.ok(tea.changes[0].reasons.some(reason => reason.dependent && /-е → -й/u.test(reason.text)));
  assert.equal(run(seed('kz_5'), [['verb:0', 'tense:definitePast'], ['verb:0', 'polarity:negative']]).result.text, 'Мен таңертең ыстық шай ішпедім.');
});

test('T19: a possessive object follows the actor only when the owner is stated to be the actor («свой»)', () => {
  const { result } = run(seed('kz_91'), [['actor:0', 'i'], ['possessor:1', 'follow']]);
  assert.equal(result.text, 'Мен достарыма қызықты кітап сыйлаймын.');
  const possessive = result.changes.find(change => change.kind === 'possessive')!;
  assert.equal(possessive.after, 'достарыма');
  assert.ok(possessive.reasons.some(reason => reason.dependent && /Падеж не менялся/u.test(reason.text)));
  assert.equal(result.checks.length, 2);
  assert.ok(result.checks.every(check => check.ok));
  assert.equal(result.translation?.text, 'Я дарю своим друзьям интересную книгу.');
});

test('T19: an ambiguous 3rd-person owner is offered as an alternative, not decided silently', () => {
  const { subject, state, result } = run(seed('kz_99'), [['actor:0', 'you']]);
  assert.equal(result.status, 'alternatives');
  assert.equal(result.text, 'Сен баласына жылы сөз айттың.');
  assert.equal(result.translation?.text, 'Ты сказал(а) её ребенку теплое слово.');
  const own = realizeSentence(subject, applyAlternative(state, result.alternatives[0].apply));
  assert.equal(own.text, 'Сен балаңа жылы сөз айттың.');
  assert.equal(own.translation?.text, 'Ты сказал(а) своему ребенку теплое слово.');
});

test('T20: compound predicate changes only the auxiliary; tense of the construction is a stated boundary', () => {
  const person = run(seed('kz_61'), [['actor:0', 'you'], ['possessor:1', 'follow']]).result;
  assert.equal(person.text, 'Сен достарыңмен саябақта серуендеп жүрсің.');
  assert.ok(person.changes.some(change => change.kind === 'auxiliary' && change.reasons.some(reason => reason.dependent && /деепричастие/u.test(reason.text))));
  const tense = run(seed('kz_61'), [['verb:0', 'tense:definitePast']]).result;
  assert.equal(tense.status, 'insufficient');
  assert.equal(tense.text, undefined);
  assert.ok(tense.limitIds.includes('compound-predicate'));
  const sender = run(seed('kz_61'), [['actor:0', 'youPlural'], ['possessor:1', 'follow']]).result;
  assert.equal(sender.status, 'insufficient');
  assert.ok(sender.limitIds.includes('possessive-sender'));
});

test('T20: independent clauses and unrelated identical words are not touched', () => {
  const { result } = run(seed('kz_6'), [['actor:0', 'you']]);
  assert.equal(result.text, 'Сен сурет саласың және ұл кітап оқиды.');
  assert.ok(result.changes.every(change => change.clause === 0));
  assert.ok(result.unchanged.some(note => note.includes('своё подлежащее «ұл»')));
  const anaphora = run(seed('kz_47'), [['actor:0', 'you']]).result;
  assert.equal(anaphora.text, 'Сен күлесің, өйткені ол жаңа ойын ойнайды.');
  assert.ok(anaphora.limitIds.includes('anaphora'));
  const embedded = run(seed('kz_108'), [['verb:1', 'polarity:negative']]).result;
  assert.equal(embedded.text, 'Мұғалім жаңа сабақ басталмады деп айтты.');
});

test('T20: incompatible time words and unsupported structures produce no sentence', () => {
  const time = run(seed('kz_55'), [['verb:0', 'tense:presentFuture']]).result;
  assert.equal(time.status, 'incompatible');
  assert.equal(time.text, undefined);
  assert.match(time.limits[0], /кеше/u);
  assert.deepEqual(time.alternatives.map(item => item.apply.patch), [{ tense: 'definitePast' }]);
  const question = run(seed('kz_2'), [['actor:0', 'you']]);
  assert.equal(question.result.status, 'insufficient');
  assert.ok(question.result.limitIds.includes('question-particle'));
  assert.deepEqual(sentenceSlot(question.subject, 'actor:0').options, []);
  assert.ok(sentenceSlot(question.subject, 'verb:0').boundaries.length > 0);
});

test('K10: old and new ranges point at the changed words; the source sentence is never mutated', () => {
  const sentence = seed('kz_91');
  const before = JSON.stringify(sentence);
  const { result } = run(sentence, [['actor:0', 'i'], ['possessor:1', 'follow'], ['verb:0', 'tense:definitePast']]);
  assert.equal(JSON.stringify(sentence), before);
  for (const change of result.changes) {
    assert.equal(sentence.sentence.slice(...change.oldRange), change.before);
    assert.equal(result.text!.slice(...change.newRange), change.after);
  }
});

test('owner and actor are independent: the owner stays unless its identity with the actor is stated', () => {
  const myBook = adhoc([token('Мен', 'мен', 'Subject', 'я', 'Pronoun'), token('кітабымды', 'кітап', 'Object', 'мою книгу', 'Noun'),
    token('оқыдым', 'оқу', 'Predicate', 'прочитал', 'Verb')], 'Мен кітабымды оқыдым.');
  // Different persons: a new actor reads the source owner's book.
  const other = run(myBook, [['actor:0', 'you']]);
  assert.equal(other.result.status, 'supported');
  assert.equal(other.result.text, 'Сен кітабымды оқыдың.');
  assert.equal(other.result.translation?.text, 'Ты прочитал(а) мою книгу.');
  assert.deepEqual(other.result.changes.map(change => change.kind), ['subject', 'predicate']);
  assert.ok(other.result.unchanged.some(note => /Владелец не зависит от действующего лица/u.test(note)));
  assert.deepEqual(sentenceSlot(other.subject, 'possessor:1').options.map(option => option.value), ['keep', 'follow']);
  // Coinciding persons, stated by the learner: the owner follows the actor.
  const own = run(myBook, [['actor:0', 'you'], ['possessor:1', 'follow']]).result;
  assert.equal(own.text, 'Сен кітабыңды оқыдың.');
  assert.equal(own.translation?.text, 'Ты прочитал(а) свою книгу.');
  assert.ok(own.changes.some(change => change.kind === 'possessive' && change.before === 'кітабымды' && change.after === 'кітабыңды'));
  // Back to the source actor: the coinciding owner is the source one again.
  assert.equal(run(myBook, [['actor:0', 'you'], ['possessor:1', 'follow'], ['actor:0', 'i']]).result.text, 'Мен кітабымды оқыдым.');
  // A missing paradigm blocks only the stated identity, not the independent owner.
  assert.equal(run(myBook, [['actor:0', 'youPlural']]).result.text, 'Сендер кітабымды оқыдыңдар.');
  assert.ok(run(myBook, [['actor:0', 'youPlural'], ['possessor:1', 'follow']]).result.limitIds.includes('possessive-sender'));
  // Base sentences: 1st person plural owner kept with a singular actor, «свой» on request.
  const kept = run(seed('kz_91'), [['actor:0', 'i']]).result;
  assert.equal(kept.text, 'Мен достарымызға қызықты кітап сыйлаймын.');
  assert.equal(kept.translation?.text, 'Я дарю нашим друзьям интересную книгу.');
  assert.equal(run(seed('kz_61'), [['actor:0', 'you']]).result.text, 'Сен достарымызбен саябақта серуендеп жүрсің.');
  assert.equal(run(seed('kz_61'), [['actor:0', 'you']]).result.translation?.text, 'Ты гуляешь с нашими друзьями в парке.');
  // 3rd person: the ending cannot show the identity, both readings stay offered.
  assert.equal(run(seed('kz_99'), [['actor:0', 'you']]).result.status, 'alternatives');
});

test('scope limits: missing tenses, number, relations, compound predicates and inter-clause links are registered, not offered', () => {
  for (const id of SENTENCE_SCOPE_LIMITS) assert.ok(knowledgeLimit(id), id);
  assert.match(knowledgeLimit('tense-coverage')!.statement, /Собственно-настоящее/u);
  const choice = sentenceSlot(sentenceThoughtSubject(seed('kz_91'))!, 'verb:0');
  assert.deepEqual(choice.options.filter(option => option.value.startsWith('tense:')).map(option => option.value), ['tense:presentFuture', 'tense:definitePast']);
  assert.ok(choice.boundaries.some(boundary => /собственно-настоящее/u.test(boundary)), 'The missing tenses are a stated boundary');
  for (const slot of sentenceThoughtSubject(seed('kz_91'))!.clauses.flatMap((_, c) => [`actor:${c}`, `verb:${c}`]))
    assert.ok(sentenceSlot(sentenceThoughtSubject(seed('kz_91'))!, slot).options.every(option => !/^(number|relation|case):/u.test(option.value)), 'No number or relation axis');
  // Compound predicate: tense and polarity are a boundary, not options.
  const compound = sentenceSlot(sentenceThoughtSubject(seed('kz_61'))!, 'verb:0');
  assert.equal(compound.options.length, 0);
  assert.ok(compound.boundaries.some(boundary => /составного сказуемого/u.test(boundary)));
});

test('pristine state keeps the source; a stored translation is used when the base has one', () => {
  const { result } = run(seed('kz_5'), []);
  assert.equal(result.pristine, true);
  assert.equal(result.changes.length, 0);
  assert.equal(result.text, seed('kz_5').sentence);
  // Seeds store no whole-sentence translation; the assembled one says so.
  assert.equal(result.translation?.text, 'Я пью утром горячий чай.');
  assert.match(result.translation!.origin, /собран из переводов слов/u);
  const stored = run({ ...read, literalTranslation: 'Я прочитал книгу.' }, []).result;
  assert.deepEqual([stored.translation?.text, stored.translation?.origin], ['Я прочитал книгу.', 'Перевод исходного предложения из базы.']);
});

test('every limit id the constructor reports is in the registry', () => {
  for (const sentence of (sentences as Sentence[]).filter(item => item.language === 'kz' || /[әіңғүұқөһ]/iu.test(item.sentence))) {
    const subject = sentenceThoughtSubject(sentence);
    if (!subject) continue;
    for (const [c] of subject.clauses.entries()) for (const step of [['actor:' + c, 'you'], ['verb:' + c, 'polarity:negative']] as [string, string][]) {
      const result = realizeSentence(subject, applySlot(subject.initial, ...step));
      for (const id of result.limitIds) assert.ok(knowledgeLimit(id), `${sentence.id}: ${id}`);
      if (result.text) assert.ok(result.checks.every(check => check.ok), sentence.id);
    }
  }
});
