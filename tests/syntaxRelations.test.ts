import assert from 'node:assert/strict';
import { test } from 'node:test';
import sentences from '../src/data/sentences.json';
import type { Sentence, Token } from '../src/models/types';
import { getKazakhSentenceOverlay } from '../src/services/kazakhGrammarOverlay';
import { knowledgeLimit } from '../src/services/knowledgeLimits';
import {
  clauseOf, defaultCentre, projectRelations, relationGroups, sentenceRelations,
} from '../src/services/syntaxRelations';
import { sentenceWordReadings, type WordFormReading } from '../src/services/wordFormGrammar';

const token = (text: string, lemma: string, role: Token['role'], translation: string): Token => ({
  text, dictionary_form: lemma, role, label: '', translation, clauseIndex: 0, is_in_my_dict: false,
});
const seed = (id: string) => (sentences as Sentence[]).find(sentence => sentence.id === id)!;
const readings = (sentence: Sentence) => (index: number) => sentenceWordReadings({
  token: sentence.words[index], sentence: sentence.sentence, language: 'kz', tokens: sentence.words, index,
} as never).filter(reading => !reading.model)[0];
const view = (sentence: Sentence, centre: number[], readingAt = readings(sentence)) => {
  const overlay = getKazakhSentenceOverlay(sentence);
  return projectRelations(sentenceRelations(sentence, overlay, readingAt), centre, sentence, overlay, readingAt);
};
const children: Sentence = {
  id: 'd3-children', language: 'Қазақша', source: 'manual', sentence: 'Балалар кітаптарымызды сөмкеге салды.',
  words: [token('Балалар', 'бала', 'Subject', 'дети'), token('кітаптарымызды', 'кітап', 'Object', 'наши книги'),
    token('сөмкеге', 'сөмке', 'Circumstance', 'в сумку'), token('салды.', 'салу', 'Predicate', 'положили')],
  syntaxLinks: [
    { head: [3], dependent: [0], kind: 'subject', question: 'Кто положил?', evidence: 'Балалар называет тех, кто положил.', status: 'authored' },
    { head: [3], dependent: [1], kind: 'object', question: 'Что положили?', evidence: 'Кітаптарымызды называет то, что положили.', status: 'authored' },
    { head: [3], dependent: [2], kind: 'circumstance', question: 'Куда положили?', evidence: 'Сөмкеге называет направление.', status: 'authored' },
  ],
};

test('T21: the question changes with the direction of study, the relation is stored once', () => {
  const relations = sentenceRelations(children, undefined, readings(children));
  assert.equal(relations.length, 3);
  const fromPredicate = view(children, [3]);
  const subject = fromPredicate.find(item => item.partner.join() === '0')!;
  assert.equal(subject.direction, 'toDependent');
  assert.equal(subject.question, 'Кто положил?');
  const fromChildren = view(children, [0]);
  assert.equal(fromChildren.length, 1);
  assert.equal(fromChildren[0].direction, 'toHead');
  assert.deepEqual(fromChildren[0].partner, [3]);
  assert.equal(fromChildren[0].question, 'Что сделали дети?');
  // One stored relation, two projections: the internal direction is not flipped.
  assert.equal(fromChildren[0].relation.id, subject.relation.id);
  assert.deepEqual(fromChildren[0].relation.head, [3]);
  assert.deepEqual(fromChildren[0].relation.dependent, [0]);
  // Other questions also change by meaning, not by mechanical reversal.
  assert.equal(view(children, [1])[0].question, 'Что сделали с этим предметом?');
  assert.equal(view(children, [2])[0].question, 'Что сделали в этом направлении?');
  assert.equal(fromPredicate.find(item => item.partner.join() === '2')!.question, 'Куда положили?');
});

test('T21: meaning, syntactic link and grammatical expression are separate layers', () => {
  const object = view(children, [3]).find(item => item.partner.join() === '1')!;
  assert.match(object.meaning, /Предмет/);
  assert.match(object.syntax, /Дополнение при сказуемом/);
  assert.ok(object.expression.some(item => item.termId === 'accusative' && /-ды/.test(item.text)), JSON.stringify(object.expression));
  assert.ok(object.expression.some(item => item.text.startsWith('Порядок')));
  const direction = view(children, [3]).find(item => item.partner.join() === '2')!;
  assert.ok(direction.expression.some(item => item.termId === 'dative'));
  assert.equal(direction.relation.rel, 'g', 'a card circumstance is typed by the case of its own reading');
});

test('T21: tense, aspect, number and negation of the predicate shape the generated questions', () => {
  const kz97 = seed('kz_97');
  const fromKids = view(kz97, [0]);
  assert.equal(fromKids[0].question, 'Что делают дети?');
  assert.equal(view(kz97, [3, 4]).find(item => item.partner.join() === '0')!.question, 'Кто играет?');
  const father = view(seed('kz_7'), [0]);
  assert.equal(father[0].question, 'Что делает отец?');
});

test('any word or construction can be the centre; a word inside a construction sees its relations through it', () => {
  const kz97 = seed('kz_97');
  const overlay = getKazakhSentenceOverlay(kz97);
  const relations = sentenceRelations(kz97, overlay);
  assert.deepEqual(relationGroups(relations), [[3, 4]]);
  assert.deepEqual(defaultCentre(relations, overlay), [3, 4]);
  const group = view(kz97, [3, 4]);
  assert.deepEqual(group.filter(item => item.direction === 'toDependent').map(item => item.partner[0]), [0, 1, 2]);
  assert.ok(group.some(item => item.direction === 'inside' && !item.question));
  const word = view(kz97, [3]);
  assert.ok(word.filter(item => item.through).every(item => item.through!.join() === '3,4'));
  for (const sentence of [kz97, children, seed('kz_9')]) {
    for (let index = 0; index < sentence.words.length; index += 1) assert.doesNotThrow(() => view(sentence, [index]));
  }
});

test('T22: links between the parts of a complex sentence come from the data, with their markers', () => {
  const kz7 = seed('kz_7');
  const cause = view(kz7, [5]).find(item => item.relation.level === 'clause')!;
  assert.equal(cause.direction, 'toHead');
  assert.equal(cause.question, 'Что происходит по этой причине?');
  assert.ok(cause.expression.some(item => /өйткені/.test(item.text)));
  assert.ok(cause.limitIds.includes('relation-clause-scope'));
  const forward = view(kz7, [2]).find(item => item.relation.level === 'clause')!;
  assert.equal(forward.question, 'Почему сидит дома?', 'the authored card question wins');
  assert.equal(forward.relation.status, 'authored');
  const kz9 = seed('kz_9');
  const overlay = getKazakhSentenceOverlay(kz9);
  assert.equal(clauseOf(overlay, [6])?.count, 2);
  const condition = view(kz9, [2, 3]).find(item => item.relation.level === 'clause')!;
  assert.equal(condition.question, 'Что произойдёт при этом условии?');
  assert.equal(condition.relation.status, 'proposed');
  assert.match(condition.certainty, /на редакционной проверке/);
  assert.ok(condition.limitIds.includes('relation-proposed'));
});

test('T22: no invented question or false certainty — copula, unknown and internal relations', () => {
  const kz9 = seed('kz_9');
  const work = view(kz9, [2, 3]).find(item => item.partner.join() === '1')!;
  assert.equal(work.questionOrigin, 'data', 'a copula keeps the question of the data');
  const marker = view(kz9, [0]);
  assert.ok(marker.every(item => !item.question && item.relation.level === 'internal'));
  for (const item of marker) assert.ok(item.description.length > 0);
  const plain: Sentence = { id: 'd3-plain', language: 'Қазақша', sentence: 'Сәлем.', words: [token('Сәлем.', 'сәлем', 'Other', 'привет')] };
  assert.deepEqual(view(plain, [0]), []);
  const unknown: Sentence = { ...children, id: 'd3-unknown', words: children.words.map((word, index) => index === 3 ? { ...word, translation: 'тыдыщ' } : word),
    syntaxLinks: children.syntaxLinks!.map(link => ({ ...link, status: 'proposed' as const })) };
  const fromKids = view(unknown, [0]);
  assert.equal(fromKids[0].question, undefined, 'no verb, no reverse question');
  assert.ok(fromKids[0].limitIds.includes('relation-question-unknown'));
  assert.match(fromKids[0].certainty, /не проверена/);
});

test('T22: a chosen reading that contradicts the relation removes its question', () => {
  const kz97 = seed('kz_97');
  const base = readings(kz97);
  const dative: WordFormReading = { words: [[{ text: 'аула' }, { text: 'ға', termId: 'dative', ruleId: 'x' }]] } as never;
  const conflict = view(kz97, [3, 4], index => index === 1 ? dative : base(index)).find(item => item.partner.join() === '1')!;
  assert.equal(conflict.question, undefined);
  assert.match(conflict.conflict!, /не подтверждается/);
  assert.equal(view(kz97, [3, 4]).find(item => item.partner.join() === '1')!.conflict, undefined);
});

test('every projected relation exists in the data and is seen from both ends', () => {
  for (const sentence of sentences as Sentence[]) {
    const overlay = getKazakhSentenceOverlay(sentence);
    const relations = sentenceRelations(sentence, overlay);
    const ids = new Set(relations.map(relation => relation.id));
    assert.equal(ids.size, relations.length, sentence.id);
    for (const relation of relations) {
      const fromHead = projectRelations(relations, relation.head, sentence, overlay).filter(item => item.relation.id === relation.id);
      const fromDependent = projectRelations(relations, relation.dependent, sentence, overlay).filter(item => item.relation.id === relation.id);
      assert.equal(fromHead.length, 1, `${sentence.id} ${relation.id}`);
      assert.equal(fromDependent.length, 1, `${sentence.id} ${relation.id}`);
      if (relation.level !== 'internal') {
        assert.equal(fromHead[0].direction, 'toDependent');
        assert.equal(fromDependent[0].direction, 'toHead');
      }
      if (fromHead[0].question && fromDependent[0].question) assert.notEqual(fromHead[0].question, fromDependent[0].question);
      if (relation.origin === 'overlay') assert.equal(relation.status, 'proposed');
    }
  }
});

test('D3 limits are in the registry', () => {
  for (const id of ['relation-proposed', 'relation-question-templates', 'relation-question-unknown', 'relation-clause-scope', 'relation-expression']) {
    assert.ok(knowledgeLimit(id), id);
  }
});
