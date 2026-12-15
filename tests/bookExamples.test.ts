import './setup';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBookSentence,
  parseBreakdownBookSentence,
  splitInlineExampleFromMarkdown,
} from '../src/utils/bookExamples';

it('splits inline Например Kazakh sentence with bold suffix and translation', () => {
  const md = '7\\. Страдательный залог образуется присоединением к корню глагола суффиксов -л/-ыл/-іл, -н/-ын/-ін. Например: Бұл кітап жаз**ыл**ды. – Эта книга была написана.';
  const split = splitInlineExampleFromMarkdown(md, 'kz');
  assert.ok(split);
  assert.match(split.beforeMarkdown, /Например:$/);
  assert.equal(split.example.sentence, 'Бұл кітап жазылды.');
  assert.equal(split.example.translation, 'Эта книга была написана.');
  assert.deepEqual(
    split.example.tokens.map(t => ({ text: t.text, role: t.role })),
    [
      { text: 'Бұл', role: 'Attribute' },
      { text: 'кітап', role: 'Subject' },
      { text: 'жазылды', role: 'Predicate' },
    ],
  );
  assert.deepEqual(split.example.tokens[2].segments, [
    { text: 'жаз', bold: false },
    { text: 'ыл', bold: true },
    { text: 'ды', bold: false },
  ]);
});

it('groups multi-word Kazakh predicates into one frame group', () => {
  const parsed = parseBookSentence('Ол кітап **жазып отыр**.', 'kz', 'Она пишет книгу (в данный момент).');
  assert.equal(parsed.tokens.length, 4);
  assert.equal(parsed.tokens[0].role, 'Subject');
  assert.equal(parsed.tokens[1].role, 'Object');
  assert.equal(parsed.tokens[2].role, 'Predicate');
  assert.equal(parsed.tokens[3].role, 'Predicate');
  assert.ok(parsed.tokens[2].groupId);
  assert.equal(parsed.tokens[2].groupId, parsed.tokens[3].groupId);
});

it('ignores Russian meta-prose after Например in non-Russian chapters', () => {
  const md = '1\\. окончания присоединяются к форме глагола без to. Например: глагол с to – to work, глагол без to – work.';
  assert.equal(splitInlineExampleFromMarkdown(md, 'en'), null);
});

it('parses explicit [role] breakdown sentences for framed chips', () => {
  const parsed = parseBreakdownBookSentence(
    '**Ол** [подлежащее] **үлкен** [определение] **үйде** [обстоятельство] **тұрады** [сказуемое].',
    'kz',
  );
  assert.ok(parsed);
  assert.deepEqual(
    parsed.tokens.map(t => ({ text: t.text, role: t.role })),
    [
      { text: 'Ол', role: 'Subject' },
      { text: 'үлкен', role: 'Attribute' },
      { text: 'үйде', role: 'Circumstance' },
      { text: 'тұрады', role: 'Predicate' },
    ],
  );
});
