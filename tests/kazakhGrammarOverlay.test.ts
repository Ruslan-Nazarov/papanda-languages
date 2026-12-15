import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import seeds from '../src/data/sentences.json';
import type { Sentence } from '../src/models/types';
import { getKazakhContextToken, getKazakhSentenceOverlay, kazakhComparisons, kazakhStatusAllowed, kazakhTopic } from '../src/services/kazakhGrammarOverlay';

const sentences = (seeds as Sentence[]).filter(sentence => sentence.language === 'Қазақша');
const seed = (id: string) => sentences.find(sentence => sentence.id === id)!;

it('binds all archive entries to exact UTF-8 seeds and positions and keeps their review status', () => {
  let reviewed = 0;
  let nativeLinks = 0;
  let expandedLinks = 0;
  for (const sentence of sentences) {
    const overlay = getKazakhSentenceOverlay(sentence)!;
    assert.equal(overlay.status, 'editorial_review');
    assert.equal(overlay.textSha256, createHash('sha256').update(sentence.sentence).digest('hex'));
    nativeLinks += overlay.syntaxLinks.length;
    expandedLinks += overlay.sidecarOnly.length;
    for (const [index, word] of sentence.words.entries()) {
      const token = getKazakhContextToken(overlay, index)!;
      assert.equal(token.card.surface, word.text);
      assert.equal(token.card.status, 'editorial_review');
      assert.equal(token.card.morphology.map(part => part.surface).join(''), word.text);
      const [start, end] = token.span;
      assert.equal(Array.from(sentence.sentence).slice(start, end).join(''), word.text);
      for (const id of token.card.knowledgeIds) {
        const topic = kazakhTopic(id);
        assert.ok(topic);
        assert.equal(topic.status, 'editorial_review');
        assert.equal(topic.origin, 'editorial_knowledge');
        assert.ok(topic.sources.length);
        assert.ok(topic.relatedIds.every(related => kazakhTopic(related)));
      }
      reviewed++;
    }
  }
  assert.equal(sentences.length, 110);
  assert.equal(reviewed, 614);
  assert.equal(nativeLinks, 420);
  assert.equal(expandedLinks, 84);
  assert.equal(kazakhStatusAllowed('verified'), true);
  assert.equal(kazakhStatusAllowed('draft'), false);
});

it('falls back on stale, edited or unrelated data and retains nested relations and contrasts', () => {
  const first = seed('kz_1');
  assert.equal(getKazakhSentenceOverlay({ ...first, sentence: first.sentence + ' ' }), undefined);
  assert.equal(getKazakhSentenceOverlay({ ...first, id: 'kz_2' }), undefined);
  assert.equal(getKazakhSentenceOverlay({ ...first, language: 'English' }), undefined);
  assert.equal(getKazakhSentenceOverlay({ ...first, source: 'manual' }), undefined);
  assert.equal(getKazakhSentenceOverlay({ ...first, words: first.words.slice().reverse() }), undefined);
  const compound = getKazakhSentenceOverlay(seed('kz_4'))!;
  assert.deepEqual(compound.clauses[0].predicateTokens, [3, 4]);
  assert.ok(compound.sidecarOnly.includes(4));
  const embedded = getKazakhSentenceOverlay(seed('kz_108'))!;
  assert.ok(embedded.syntaxLinks.some(link => link.head[0] === 3 && link.dependent[0] === 2));
  assert.ok(embedded.syntaxLinks.some(link => link.head[0] === 2 && link.dependent[0] === 1));
  const word = getKazakhContextToken(getKazakhSentenceOverlay(first), 3)!;
  assert.ok(kazakhComparisons(word).some(item => item.surface === 'кітапты'));
});
