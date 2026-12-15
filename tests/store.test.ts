import './setup';
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { useStore } from '../src/store/useStore';
import { Token, Sentence } from '../src/models/types';
import { getWordKey, getWordTranslation } from '../src/utils/words';
import { createDefaultProgress } from '../src/store/progressTypes';
import { LANGUAGES } from '../src/constants/languages';
import { aiHubBody, aiHubPrompt, aiHubReply, clearTestAiHub, configureTestAiHub } from './aiHubMock';

describe('Zustand useStore', () => {
  beforeEach(() => {
    useStore.getState().importProgress(createDefaultProgress());
  });

  describe('addWordFromSentenceToken', () => {
    const originalFetch = globalThis.fetch;
    const translations = { ru: 'исследовать', en: 'research', it: 'ricercare', es: 'investigar', de: 'erforschen', fr: 'étudier', la: 'investigare' };
    const response = (values: Record<string, string> = translations) => aiHubReply(values);

    beforeEach(() => {
      configureTestAiHub();
      globalThis.fetch = async () => response();
    });

    afterEach(async () => {
      globalThis.fetch = originalFetch;
      await clearTestAiHub();
    });

    it('saves the source lemma and translations for all languages, including inactive ones', async () => {
      const token: Token = {
        text: 'зерттеді',
        label: 'Verb',
        role: 'Predicate',
        parts: ['зертте', 'ді'],
        translation: 'исследовал',
        is_in_my_dict: false,
        dictionary_form: 'зерттеусынағы',
        dictionary_word: 'зерттеусынағы'
      };

      const sentence = 'Ол құбылысты зерттеді.';
      useStore.getState().setLanguages(['kz']);
      globalThis.fetch = async (_, init) => {
        const prompt = aiHubPrompt(init);
        const body = aiHubBody(init);
        const schema = (body.text as { format: { schema: { required: string[] } } }).format.schema;
        assert.ok(prompt.includes(sentence));
        assert.ok(prompt.includes(token.dictionary_form!));
        assert.deepEqual(schema.required, ['ru', ...LANGUAGES.map(({ code }) => code).filter(code => code !== 'kz')]);
        return response({ ...translations, kz: 'other source form' });
      };

      const added = await useStore.getState().addWordFromSentenceToken(token, 'kz', sentence);
      assert.strictEqual(added, true);

      const saved = useStore.getState().exportProgress();
      assert.equal(useStore.getState().importProgress(saved).ok, true);
      const state = useStore.getState();
      const addedWord = state.words.find(w => w.word === 'зерттеусынағы');
      assert.ok(addedWord, 'Word with canonical dictionary form «зерттеусынағы» should be present in store');
      assert.strictEqual(addedWord.word, 'зерттеусынағы');
      for (const [code, translation] of Object.entries(translations)) {
        assert.equal(getWordTranslation(addedWord, code), translation);
      }
      assert.strictEqual(getWordTranslation(addedWord, 'kz'), 'зерттеусынағы');

      // Ensure root morpheme was NOT added as the dictionary word
      const badMorpheme = state.words.find(w => w.word === 'зертте');
      assert.strictEqual(badMorpheme, undefined, 'Morpheme «зертте» must not be added to dictionary');
    });

    it('strips punctuation when falling back to token text', async () => {
      const token: Token = {
        text: '«ғарышкерсынақ»!',
        label: 'Noun',
        role: 'Object',
        translation: 'космонавт',
        is_in_my_dict: false
      };

      const added = await useStore.getState().addWordFromSentenceToken(token, 'kz', token.text);
      assert.strictEqual(added, true);

      const state = useStore.getState();
      const addedWord = state.words.find(w => w.word === 'ғарышкерсынақ');
      assert.ok(addedWord, 'Punctuation should be stripped from word');
      assert.strictEqual(addedWord.word, 'ғарышкерсынақ');
    });

    it('does not duplicate a word when two requests to add it overlap', async () => {
      const token: Token = {
        text: 'бірегейсөз',
        label: 'Noun',
        role: 'Subject',
        translation: 'уникальное слово',
        is_in_my_dict: false,
        dictionary_form: 'бірегейсөз'
      };

      const { addWordFromSentenceToken } = useStore.getState();
      const results = await Promise.all([
        addWordFromSentenceToken(token, 'kz', token.text),
        addWordFromSentenceToken(token, 'kz', token.text),
      ]);
      assert.deepEqual(results.sort(), [false, true]);
      assert.equal(useStore.getState().customWords.filter(word => word.word === token.text).length, 1);
    });

    const draft: Token = { text: 'зерттеусынағы', label: 'Verb', role: 'Predicate', translation: 'исследовал', is_in_my_dict: false };

    it('does not save an incomplete reply and allows retrying', async () => {
      const { addWordFromSentenceToken } = useStore.getState();
      globalThis.fetch = async () => response({ ...translations, la: ' ' });
      await assert.rejects(addWordFromSentenceToken(draft, 'kz', draft.text), /не для всех языков/);
      assert.equal(useStore.getState().customWords.length, 0);

      globalThis.fetch = async () => response();
      assert.equal(await addWordFromSentenceToken(draft, 'kz', draft.text), true);
      assert.equal(useStore.getState().customWords.length, 1);
    });

    it('preserves manually entered translations and asks only for missing languages', async () => {
      globalThis.fetch = async (_, init) => {
        const body = aiHubBody(init);
        const schema = (body.text as { format: { schema: { required: string[] } } }).format.schema;
        assert.ok(!schema.required.includes('ru'));
        assert.ok(!schema.required.includes('en'));
        return response();
      };
      const added = await useStore.getState().addWordFromSentenceToken(draft, 'kz', draft.text, {
        translations: { en: 'study', ru: 'изучать' },
      });
      assert.equal(added, true);
      const [word] = useStore.getState().customWords;
      assert.equal(getWordTranslation(word, 'en'), 'study');
      assert.equal(getWordTranslation(word, 'ru'), 'изучать');
      assert.equal(getWordTranslation(word, 'la'), 'investigare');
    });

    it('discards translations if the profile changes during the request', async () => {
      globalThis.fetch = async () => {
        useStore.getState().importProgress(createDefaultProgress());
        return response();
      };
      await assert.rejects(useStore.getState().addWordFromSentenceToken(draft, 'kz', draft.text), { name: 'AbortError' });
      assert.equal(useStore.getState().customWords.length, 0);
    });
  });

  describe('updateWordDetails', () => {
    it('updates translations atomically in words and userWordProgress', () => {
      const state = useStore.getState();
      const targetWord = state.words[0];
      const wordKey = targetWord.eng || targetWord.word || '';

      useStore.getState().updateWordDetails(wordKey, {
        ru: 'Тестовый перевод',
        translations: {
          it: 'nuova_parola',
          de: 'neues_wort'
        },
        personal_association: 'Якорь памяти'
      });

      const updatedState = useStore.getState();
      const updatedWord = updatedState.words.find(w => (w.eng || w.word) === wordKey);
      assert.ok(updatedWord);
      assert.strictEqual(updatedWord.ru, 'Тестовый перевод');
      assert.strictEqual(getWordTranslation(updatedWord, 'it'), 'nuova_parola');
      assert.strictEqual(getWordTranslation(updatedWord, 'de'), 'neues_wort');
      assert.strictEqual(updatedWord.personal_association, 'Якорь памяти');

      const progress = updatedState.userWordProgress[wordKey];
      assert.ok(progress);
      assert.strictEqual(progress.custom_ru, 'Тестовый перевод');
      assert.strictEqual(progress.custom_translations?.it, 'nuova_parola');
      assert.strictEqual(progress.personal_association, 'Якорь памяти');
    });
  });

  describe('deleteWord', () => {
    it('keeps an edited built-in word deleted through reset, backup and catalog rebuild', () => {
      const store = useStore.getState();
      const key = getWordKey(store.words[0]);
      const otherKey = getWordKey(store.words[1]);
      store.updateWordDetails(key, { word: 'renamed word' });
      store.markWordKnown(key, 'en', true);
      store.markWordKnown(otherKey, 'en', true);
      const oldProgress = useStore.getState().userWordProgress[key];

      store.deleteWord(key);
      store.deleteWord(key);
      store.restoreWordProgress(key, oldProgress);
      store.markWordKnown(key, 'en', false);
      store.incrementShowCount(key, 'en');
      const backup = store.exportProgress();
      assert.deepEqual(backup.deletedWordKeys, [key]);
      assert.equal(backup.userWordProgress[key], undefined);
      assert.equal(backup.userWordProgress[otherKey].knowledge_stats?.en, true);
      assert.deepEqual(backup.dailyShows, {});
      assert.ok(!useStore.getState().words.some(word => getWordKey(word) === key));

      assert.equal(store.importProgress(backup).ok, true);
      store.resetStatistics();
      store.initializeStore();
      assert.ok(!useStore.getState().words.some(word => getWordKey(word) === key));

      assert.equal(store.importProgress({ userWordProgress: {} }).ok, true);
      assert.ok(useStore.getState().words.some(word => getWordKey(word) === key));
    });

    it('removes renamed legacy custom words and permits adding the same key again with fresh progress', () => {
      const store = useStore.getState();
      const key = 'legacy custom deletion fixture';
      const word = { word: key, ru: 'пример', source_language: 'en', count: 0, is_learned: 0 };
      assert.equal(store.importProgress({ userWordProgress: {}, customWords: [word] }).ok, true);
      store.updateWordDetails(key, { word: 'renamed custom word' });
      store.toggleWordFavorite(key);
      assert.equal(useStore.getState().words.find(item => item.word === 'renamed custom word')?.eng, key);
      store.deleteWord(key);
      const backup = store.exportProgress();
      assert.deepEqual(backup.customWords, []);
      assert.equal(backup.userWordProgress[key], undefined);

      assert.equal(store.importProgress(backup).ok, true);
      assert.ok(!useStore.getState().words.some(word => getWordKey(word) === key));
      store.addCustomWord(word);
      store.initializeStore();
      const restoredWord = useStore.getState().words.find(word => getWordKey(word) === key);
      assert.equal(restoredWord?.word, key);
      assert.ok(!restoredWord?.is_favorite);
      assert.deepEqual(store.exportProgress().deletedWordKeys, []);
    });
  });

  describe('setWordAiVerification', () => {
    it('sets and updates AI verification status and issues', () => {
      const wordKey = 'test_word_key';
      useStore.getState().setWordAiVerification(wordKey, {
        status: 'flagged',
        issues: [
          { lang: 'kz', issue: 'неверный падеж', suggestion: 'дос' }
        ],
        checkedAt: '2026-09-05T10:00:00.000Z'
      });

      const state = useStore.getState();
      const progress = state.userWordProgress[wordKey];
      assert.ok(progress?.ai_verification);
      assert.strictEqual(progress.ai_verification.status, 'flagged');
      assert.strictEqual(progress.ai_verification.issues?.length, 1);
      assert.strictEqual(progress.ai_verification.issues?.[0].suggestion, 'дос');

      // Update to verified
      useStore.getState().setWordAiVerification(wordKey, {
        status: 'verified',
        checkedAt: '2026-09-05T10:05:00.000Z'
      });

      const updatedProgress = useStore.getState().userWordProgress[wordKey];
      assert.strictEqual(updatedProgress?.ai_verification?.status, 'verified');
    });
  });

  describe('toggleWordFavorite', () => {
    it('toggles is_favorite flag for word', () => {
      const state = useStore.getState();
      const word = state.words[0];
      const wordKey = word.eng || word.word || '';
      const initialFav = word.is_favorite || false;

      useStore.getState().toggleWordFavorite(wordKey);
      let updatedWord = useStore.getState().words.find(w => (w.eng || w.word) === wordKey);
      assert.strictEqual(updatedWord?.is_favorite, !initialFav);

      useStore.getState().toggleWordFavorite(wordKey);
      updatedWord = useStore.getState().words.find(w => (w.eng || w.word) === wordKey);
      assert.strictEqual(updatedWord?.is_favorite, initialFav);
    });
  });

  describe('generatedSentences', () => {
    it('adds and clears generated sentences by language', () => {
      const sentence: Sentence = {
        id: 'gen_test_1',
        language: 'Italiano',
        sentence: 'Il gatto dorme.',
        source: 'generated',
        words: []
      };

      useStore.getState().addGeneratedSentences([sentence]);
      let state = useStore.getState();
      assert.ok(state.generatedSentences.some(s => s.id === 'gen_test_1'));

      useStore.getState().clearGeneratedSentences('Italiano');
      state = useStore.getState();
      assert.strictEqual(state.generatedSentences.some(s => s.id === 'gen_test_1'), false);
    });
  });

  describe('incrementShowCounts', () => {
    it('counts word cards, workout answers and unique dictionary matches in daily activity', () => {
      const store = useStore.getState();
      store.setLanguages(['en', 'it']);
      const [first, second] = store.words.slice(0, 2).map(word => word.eng || word.word || '');
      const total = () => Object.values(useStore.getState().dailyShows).reduce((sum, value) => sum + value, 0);
      store.recordTripleCardShow(first);
      assert.equal(total(), 1, 'A multilingual word card is one presentation');
      store.markWordKnown(first, 'en', true);
      store.incrementShowCount(first, 'en');
      assert.equal(total(), 2, 'A workout answer adds one presentation');
      store.incrementShowCounts([first, first, second, '', 'missing-dictionary-key'], 'en');
      assert.equal(total(), 4, 'A sentence counts each matched word once');
      store.incrementShowCounts([first, second], 'en');
      assert.equal(total(), 6, 'A new presentation counts again');
    });

    it('batches show count updates for multiple words atomically', () => {
      const state = useStore.getState();
      const word1 = state.words[0];
      const word2 = state.words[1];
      const key1 = word1.eng || word1.word || '';
      const key2 = word2.eng || word2.word || '';
      const count1Before = word1.count;
      const count2Before = word2.count;

      useStore.getState().incrementShowCounts([key1, key2], 'en');
      const updated1 = useStore.getState().words.find(w => (w.eng || w.word) === key1);
      const updated2 = useStore.getState().words.find(w => (w.eng || w.word) === key2);

      assert.strictEqual(updated1?.count, count1Before + 1);
      assert.strictEqual(updated2?.count, count2Before + 1);
      assert.strictEqual((updated1?.show_stats as Record<string, number>)?.en, 1);
      assert.strictEqual((updated2?.show_stats as Record<string, number>)?.en, 1);
    });
  });

  it('records a whole-catalog iMW snapshot after a ten-word workout', () => {
    const store = useStore.getState();
    store.setLanguages(['kz']);
    const keys = store.words.slice(0, 10).map(word => word.eng || word.word || '');
    store.incrementShowCounts(keys, 'kz');
    store.recordImwSnapshot();
    const state = useStore.getState();
    const snapshot = state.imwSnapshots.at(-1)!;
    const expected = (10 * (1 / 80) * 0.5 / state.words.length) * 100;
    assert.ok(snapshot.imw > 0);
    assert.ok(Math.abs(snapshot.imw - expected) < 1e-6);
    assert.equal(snapshot.byLang.kz, snapshot.imw);
    const backup = store.exportProgress();
    assert.equal(store.importProgress(backup).ok, true);
    assert.deepEqual(useStore.getState().imwSnapshots, state.imwSnapshots);
  });
});
