import assert from 'node:assert/strict';
import { it } from 'node:test';
import seed from '../src/data/sentences.json';
import type { Sentence, SyntaxLink } from '../src/models/types';
import { isValidSyntaxLinks } from '../src/utils/syntaxLinks';
import { prepareSentenceEdit } from '../src/utils/sentences';
import { validateGeneratedSentences } from '../src/utils/sentenceValidation';

const [simple, compound, complex] = ['kz_1', 'kz_4', 'kz_7'].map(id =>
  (seed as Sentence[]).find(card => card.id === id)!);

it('keeps modifier, compound predicate and clause endpoints on the authored cards', () => {
  for (const card of [simple, compound, complex]) assert.ok(isValidSyntaxLinks(card.syntaxLinks, card.words));
  assert.deepEqual(simple.syntaxLinks?.[0].head, [1]);
  assert.deepEqual(compound.syntaxLinks?.[0].head, [3, 4]);
  assert.ok(complex.syntaxLinks?.some(link => link.kind === 'clause'));
  assert.equal(prepareSentenceEdit(compound, compound, compound.id).syntaxLinks, undefined);
});

it('rejects invalid references, overlaps, cycles and inconsistent clause borders', () => {
  const link = simple.syntaxLinks![0];
  for (const replacement of [{ head: [99] }, { dependent: [1] }, { head: [4, 3] }]) {
    assert.equal(isValidSyntaxLinks([{ ...link, ...replacement }], simple.words), false);
  }
  assert.equal(isValidSyntaxLinks([link, { ...link, head: [0], dependent: [1] }], simple.words), false);
  const words = simple.words.map((word, index) => ({ ...word, clauseIndex: index === 0 ? 1 : 0 }));
  assert.equal(isValidSyntaxLinks([link], words), false);
});

it('treats model links as proposals and drops malformed or absent optional markup', () => {
  const project = (links?: SyntaxLink[]) =>
    validateGeneratedSentences([{ ...simple, syntaxLinks: links }], 'kz', simple.language, []).sentences[0];
  assert.equal(project(simple.syntaxLinks).syntaxLinks?.[0].status, 'proposed');
  assert.equal(project([{ ...simple.syntaxLinks![0], head: [99] }]).syntaxLinks, undefined);
  assert.equal(project().syntaxLinks, undefined);
});
