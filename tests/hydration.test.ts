import './setup';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { useStore, useHydrationState } from '../src/store/useStore';
import { createDefaultProgress } from '../src/store/progressTypes';
import { MAIN_PROGRESS_KEY, progressStorage } from '../src/services/progressStorage';
import { getWordKey, getWordTranslation } from '../src/utils/words';

it('failed hydration preserves storage and can recover on retry', async () => {
  await useStore.persist.rehydrate();
  const original = useStore.persist.getOptions().storage;
  let writes = 0;
  let corrupt = true;
  const saved = createDefaultProgress();
  saved.activeLanguages = ['fr'];
  useStore.persist.setOptions({ storage: {
    getItem: async () => {
      if (corrupt) throw new Error('Unreadable JSON');
      return { state: saved, version: 0 };
    },
    setItem: async () => { writes++; },
    removeItem: async () => {},
  } });
  try {
    await useStore.persist.rehydrate();
    assert.equal(useHydrationState.getState().ready, false);
    assert.ok(useHydrationState.getState().error);
    assert.equal(writes, 0);
    corrupt = false;
    await useStore.persist.rehydrate();
    assert.equal(useHydrationState.getState().ready, true);
    assert.deepEqual(useStore.getState().activeLanguages, ['fr']);
    assert.ok(useStore.getState().words.length > 0);
  } finally { useStore.persist.setOptions({ storage: original }); }
});

it('keeps edits to seed words and legacy custom words across persisted reloads', async () => {
  await progressStorage.flush();
  const storage = window.localStorage;
  const { getItem, setItem } = storage;
  const disk = new Map<string, string>([[MAIN_PROGRESS_KEY, JSON.stringify({ version: 0, state: {
    userWordProgress: { towel: { custom_ru: 'старый пользовательский перевод', count: 4 } },
    customWords: [{ word: 'orchard', ru: 'сад', count: 3, is_learned: 0 }],
  } })]]);
  storage.getItem = key => disk.get(key) ?? null;
  storage.setItem = (key, value) => { disk.set(key, value); };
  try {
    await useStore.persist.rehydrate();
    const word = (key: string) => useStore.getState().words.find(item => getWordKey(item) === key);
    assert.equal(word('towel')?.ru, 'старый пользовательский перевод');

    useStore.getState().updateWordDetails('orchard', { translations: { en: 'fruit orchard' }, ru: 'фруктовый сад' });
    assert.equal(getWordTranslation(word('orchard'), 'en'), 'fruit orchard');
    useStore.getState().updateWordDetails('orchard', { ru: 'плодовый сад' });
    useStore.getState().updateWordDetails('towel', { ru: 'новый пользовательский перевод' });
    await progressStorage.flush(MAIN_PROGRESS_KEY);
    await useStore.persist.rehydrate();

    assert.equal(useHydrationState.getState().ready, true);
    assert.equal(word('towel')?.ru, 'новый пользовательский перевод');
    assert.equal(word('towel')?.count, 4);
    assert.equal(getWordTranslation(word('orchard'), 'en'), 'fruit orchard');
    assert.equal(word('orchard')?.ru, 'плодовый сад');
    assert.equal(word('orchard')?.count, 3);
    assert.equal(word('fruit orchard'), undefined);
    await progressStorage.flush();
  } finally {
    storage.getItem = getItem;
    storage.setItem = setItem;
  }
});
