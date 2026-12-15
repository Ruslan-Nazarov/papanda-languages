import assert from 'node:assert/strict';
import { it } from 'node:test';
import seed from '../src/data/sentences.json';
import type { Sentence } from '../src/models/types';
import { grammarFor } from '../src/services/wordFormGrammar';
import { grammarKnowledgePrompt, parseKnowledgePack, sentenceKnowledge } from '../src/services/grammarKnowledge';

const grammar = grammarFor('kz')!;
const notes = parseKnowledgePack(grammar.knowledge, grammar);

it('selects reviewed knowledge from linguistic evidence and keeps other languages independent', () => {
  const sentence = (seed as Sentence[]).find(card => card.id === 'kz_4')!;
  assert.ok(sentenceKnowledge(sentence.language, sentence.sentence, sentence.words).some(note => note.id === 'ongoingAction'));
  assert.equal(grammarKnowledgePrompt('it', 'Leggo.'), '');
  assert.doesNotMatch(grammarKnowledgePrompt('kz', sentence.sentence, sentence.words), /book:\/\//);
});

it('checks duplicate IDs, unverified AI rules, versions, references and linked examples', () => {
  const note = notes[0];
  for (const invalid of [[note, note], [{ ...note, origin: 'ai' }], [{ ...note, version: 0 }],
    [{ ...note, ruleIds: ['missing'] }], [{ ...note, sourceIds: [] }], [{ ...note, exampleIds: ['absent'] }],
    [{ ...note, relatedIds: [note.id] }]]) {
    assert.throws(() => parseKnowledgePack(invalid, grammar));
  }
  assert.equal(parseKnowledgePack([{ ...note, origin: 'ai', status: 'draft', relatedIds: [] }], grammar)[0].status, 'draft');
});

it('selects notes by the observed form even before annotation', () => {
  assert.equal(grammarKnowledgePrompt('kz', ''), '');
  const prompt = grammarKnowledgePrompt('kz', 'Үйде.');
  assert.match(prompt, /nounPlaceDirection/);
  assert.doesNotMatch(prompt, /definitePastAgreement|ongoingAction|verbNegation/);
});
