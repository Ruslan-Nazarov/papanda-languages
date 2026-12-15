import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Token } from '../src/models/types';
import { grammarTerm, openTerm, termSpans } from '../src/services/grammarTerms';
import { readingId } from '../src/services/grammarExplanation';
import { formationFrames, projectWordStudy, selectWordReading, wordStudyKey, wordStudySpan } from '../src/services/wordCardStudy';
import type { WordFormContext } from '../src/services/wordFormExplanation';

const token = (text: string, dictionary_form: string, role: Token['role'] = 'Other'): Token => ({
  text, dictionary_form, role, label: role, translation: '', is_in_my_dict: false,
});
const context = (word: Token): WordFormContext => ({
  language: 'Қазақша', sentence: word.text, token: word, index: 0, tokens: [word],
});
const project = (word: Token) => {
  const packet = projectWordStudy(context(word))!;
  return formationFrames(packet.form, packet.grammar, packet.form.readings[0], packet.occurrence);
};

test('builds the attested noun from its base, preserving segment changes and contextual reasons', () => {
  const frames = project(token('кітаптарымызды', 'кітап', 'Object'));
  assert.deepEqual(frames.map(frame => frame.after), ['кітап', 'кітаптар', 'кітаптарымыз', 'кітаптарымызды']);
  assert.deepEqual(frames.map(frame => frame.before), ['', 'кітап', 'кітаптар', 'кітаптарымыз']);
  assert.deepEqual(frames.slice(1).map(frame => frame.after.slice(...frame.change)), ['тар', 'ымыз', 'ды']);
  assert.ok(frames.slice(1).every(frame => frame.meaning && frame.reasons.length));
});

test('marks a real stem alternation and does not derive an unknown form', () => {
  const frames = project(token('кітабым', 'кітап'));
  assert.equal(frames[0]?.after, 'кітап');
  assert.equal(frames.at(-1)?.after, 'кітабым');
  assert.ok(frames.some(frame => frame.operation === 'alternate' || frame.operation === 'fusion'));
  assert.deepEqual(project(token('✦', '')), []);
});

test('keys repeated forms by source, revision and occurrence and keeps the original token intact', () => {
  const first = token('барған', 'бару');
  const second = { ...first };
  const start = { ...context(first), sentence: 'барған барған', tokens: [first, second], evidence: { id: 'example' } };
  const other = { ...start, token: second, index: 1 };
  assert.deepEqual(wordStudySpan(other), [7, 13]);
  assert.deepEqual(wordStudySpan({ ...other, sentence: '𐐀 барған', tokens: [token('𐐀', ''), second] }), [3, 9]);
  assert.notEqual(wordStudyKey(start), wordStudyKey(other));
  assert.notEqual(wordStudyKey(start), wordStudyKey({ ...start, evidence: { id: 'different-source' } }));
  const options = projectWordStudy(other)!.form.readings;
  assert.ok(options.length > 1);
  const selected = selectWordReading(other, options[1]);
  assert.equal(projectWordStudy(selected)?.occurrence?.selectedId, readingId(options[1]));
  assert.equal(wordStudyKey(selected), wordStudyKey(other));
  assert.deepEqual(other.evidence, { id: 'example' });
});

test('matches whole known terms, keeps missing definitions explicit and bounds nested cycles', () => {
  assert.deepEqual(termSpans('Не-деепричастие. Дательный падеж, мягкий ряд и суперсказуемое.')
    .map(item => item.id), ['converb', 'dative', 'soft-series']);
  assert.ok(grammarTerm('actualPresent')?.definition?.includes('деепричастием'));
  assert.ok(grammarTerm('actualPresent')?.example);
  assert.equal(grammarTerm('definitePast')?.definition, undefined);
  assert.deepEqual(openTerm(openTerm(['actualPresent'], 'converb'), 'actualPresent'), ['actualPresent']);
});
