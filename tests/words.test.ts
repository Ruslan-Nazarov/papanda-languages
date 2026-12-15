import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildWordLookup, getWordTranslation } from '../src/utils/words';
import { findCachedSentencesForWord } from '../src/utils/sentences';
import { Sentence, Word } from '../src/models/types';

it('finds a corrected entry by its original form only when the match is unambiguous', () => {
  const base = { eng: 'seed', translations: { it: 'vecchia' }, count: 0, is_learned: 0 };
  const edited = { ...base, translations: { it: 'nuova' } };
  const exact = { ...base, eng: 'other' };
  const otherEdited = { ...exact, translations: { it: 'diversa' } };
  const lookup = buildWordLookup([edited], 'it', [base]);
  assert.equal(lookup.get('vecchia'), edited);
  assert.equal(lookup.get('nuova'), edited);
  assert.equal(buildWordLookup([edited, exact], 'it', [base, exact]).get('vecchia'), exact);
  assert.equal(buildWordLookup([edited, otherEdited], 'it', [base, exact]).has('vecchia'), false);
  assert.equal(buildWordLookup([edited], 'en', [base]).has('vecchia'), false);
  assert.equal(buildWordLookup([], 'it', [base]).has('vecchia'), false);
});

describe('getWordTranslation', () => {
  it('prioritizes nested translations over legacy direct fields', () => {
    const word: Word = {
      id: '1',
      word: 'cane',
      ru: 'собака',
      it: 'vecchio_cane',
      translations: {
        it: 'cane_aggiornato',
        de: 'Hund'
      },
      count: 0,
      is_learned: 0
    };

    assert.strictEqual(getWordTranslation(word, 'it'), 'cane_aggiornato');
    assert.strictEqual(getWordTranslation(word, 'de'), 'Hund');
  });

  it('falls back to direct field if translations is empty or missing key', () => {
    const word: Word = {
      id: '2',
      word: 'Haus',
      ru: 'дом',
      de: 'Haus_direkt',
      translations: {},
      count: 0,
      is_learned: 0
    };

    assert.strictEqual(getWordTranslation(word, 'de'), 'Haus_direkt');
  });

  it('returns word.ru when langCode is ru', () => {
    const word: Word = {
      id: '3',
      word: 'gatto',
      ru: 'кот',
      translations: {
        it: 'gatto'
      },
      count: 0,
      is_learned: 0
    };

    assert.strictEqual(getWordTranslation(word, 'ru'), 'кот');
  });

  it('returns empty string if translation is not found', () => {
    const word: Word = {
      id: '4',
      word: 'albero',
      ru: 'дерево',
      translations: {},
      count: 0,
      is_learned: 0
    };

    assert.strictEqual(getWordTranslation(word, 'kz'), '');
  });
});

describe('findCachedSentencesForWord', () => {
  const sampleSentences: Sentence[] = [
    {
      id: 's1',
      language: 'Қазақша',
      sentence: 'Бұл ерекше күн.',
      createdAt: 100,
      words: [
        { text: 'Бұл', label: 'Pronoun', role: 'Subject', translation: 'это', is_in_my_dict: false, dictionary_form: 'бұл' },
        { text: 'ерекше', label: 'Adjective', role: 'Attribute', translation: 'особый', is_in_my_dict: true, dictionary_form: 'ерекше' },
        { text: 'күн', label: 'Noun', role: 'Predicate', translation: 'день', is_in_my_dict: false, dictionary_form: 'күн' },
      ],
    },
    {
      id: 's2',
      language: 'Қазақша',
      sentence: 'Ерекшелеу ой.',
      createdAt: 200,
      words: [
        { text: 'Ерекшелеу', label: 'Adjective', role: 'Attribute', translation: 'особенный', is_in_my_dict: false, dictionary_form: 'ерекшелеу' },
        { text: 'ой', label: 'Noun', role: 'Subject', translation: 'мысль', is_in_my_dict: false, dictionary_form: 'ой' },
      ],
    },
    {
      id: 's3',
      language: 'Қазақша',
      sentence: 'Оның ерекшеліктері бар.',
      createdAt: 300,
      words: [
        { text: 'Оның', label: 'Pronoun', role: 'Attribute', translation: 'его', is_in_my_dict: false, dictionary_form: 'ол' },
        { text: 'ерекшеліктері', label: 'Noun', role: 'Subject', translation: 'особенности', is_in_my_dict: false, dictionary_form: 'ерекше' },
        { text: 'бар', label: 'Predicate', role: 'Predicate', translation: 'есть', is_in_my_dict: false, dictionary_form: 'бар' },
      ],
    },
    {
      id: 's4',
      language: 'Italiano',
      sentence: 'Un giorno speciale.',
      createdAt: 400,
      words: [
        { text: 'Un', label: 'Article', role: 'Article', translation: 'один', is_in_my_dict: false, dictionary_form: 'un' },
        { text: 'giorno', label: 'Noun', role: 'Subject', translation: 'день', is_in_my_dict: false, dictionary_form: 'giorno' },
        { text: 'speciale', label: 'Adjective', role: 'Attribute', translation: 'особый', is_in_my_dict: false, dictionary_form: 'speciale' },
      ],
    },
  ];

  it('matches sentences in the target language by surface or lemma and sorts newest first', () => {
    const matches = findCachedSentencesForWord(sampleSentences, 'kz', 'ерекше');
    assert.deepEqual(matches.map(s => s.id), ['s3', 's1']);
  });

  it('ignores sentences in other languages and avoids partial substring false positives', () => {
    assert.deepEqual(findCachedSentencesForWord(sampleSentences, 'en', 'ерекше'), []);
    assert.deepEqual(findCachedSentencesForWord(sampleSentences, 'kz', 'күн').map(s => s.id), ['s1']);
    assert.deepEqual(findCachedSentencesForWord(sampleSentences, 'kz', ''), []);
  });
});
