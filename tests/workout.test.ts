import { it } from 'node:test';
import assert from 'node:assert/strict';
import type { Word } from '../src/models/types';
import { buildWordTour } from '../src/utils/wordCards';
import { FAILURE_DELAY, nextWordReview } from '../src/utils/wordStudy';
import { buildWorkoutQueue } from '../src/utils/workout';

const DAY = 86400000;

const now = Date.parse('2026-11-01T12:00:00Z');
const word = (key: string, patch: Partial<Word> = {}): Word => ({
  eng: key, translations: { en: key, it: `it-${key}` }, count: 0, is_learned: 0, ...patch,
});
const options = { activeLanguages: ['en'], workoutWordCount: 10 };
const keys = (queue: ReturnType<typeof buildWorkoutQueue>) => queue.map(item => item.word.eng);

it('selects the same words as «Слова» for one language with the same random input', () => {
  const words = [word('seen', { count: 4, show_stats: { en: 4 } }), word('new-a'), word('new-b'), word('new-c')];
  const select = (random: () => number) => keys(buildWorkoutQueue({ ...options, words, workoutWordCount: 2 }, now, random));
  const randomSequence = () => {
    const values = [0.1, 0.4, 0.8, 0.6];
    return () => values.shift()!;
  };
  assert.deepEqual(select(randomSequence()), buildWordTour(words, ['en'], 2, now, randomSequence()).map(item => item.eng));
  assert.notDeepEqual(select(randomSequence()), select(() => 0.5));
});

it('uses previously shown unknown words before known words and ignores the old known quota', () => {
  const words = [
    word('known', { is_favorite: true, knowledge_stats: { en: true } }),
    word('seen', { is_favorite: true, count: 1, knowledge_stats: { en: false }, show_stats: { en: 1 } }),
    word('new', { is_favorite: true }),
  ];
  const two = buildWorkoutQueue({ ...options, words, workoutWordCount: 2, workoutLearnedWordCount: 100, workoutFavoritesOnly: true }, now, () => 0.5);
  assert.deepEqual(keys(two), ['new', 'seen']);
  const all = buildWorkoutQueue({ ...options, words, workoutLearnedWordCount: 100, workoutFavoritesOnly: true }, now, () => 0.5);
  assert.deepEqual(keys(all), ['new', 'seen', 'known']);
});

it('keeps known words in Wink with decreasing frequency on repeated Знаю, and increases frequency on Не знаю', () => {
  // Known word is excluded from normal «Слова» tours, but remains available in Wink.
  const knownOnce = word('known-once', {
    knowledge_stats: { en: true },
    show_stats: { en: 1 },
    last_shown_by_lang: { en: new Date(now - 2 * DAY).toISOString() },
    review_by_lang: { en: nextWordReview(undefined, true, now - 2 * DAY) }, // streak 1, dueAt = now - 1d (ready)
  });
  const knownMany = word('known-many', {
    knowledge_stats: { en: true },
    show_stats: { en: 4 },
    last_shown_by_lang: { en: new Date(now - 2 * DAY).toISOString() },
    review_by_lang: { en: { streak: 4, lapses: 0, answeredAt: new Date(now - 2 * DAY).toISOString(), dueAt: new Date(now + 12 * DAY).toISOString() } },
  });
  const unknown = word('unknown', {
    knowledge_stats: { en: false },
    show_stats: { en: 2 },
    last_shown_by_lang: { en: new Date(now - FAILURE_DELAY).toISOString() },
    review_by_lang: { en: nextWordReview(undefined, false, now - FAILURE_DELAY) }, // ready after 10 min
  });

  // «Слова» (normal mode) excludes known words completely
  assert.deepEqual(buildWordTour([knownOnce, knownMany, unknown], ['en'], 10, now, () => 0.5).map(w => w.eng), ['unknown']);

  // Wink includes known words, ordered: unknown (weak) -> ready known-once -> not-ready known-many
  const queue = buildWorkoutQueue({ ...options, words: [knownMany, knownOnce, unknown], workoutWordCount: 10 }, now, () => 0.5);
  assert.deepEqual(keys(queue), ['unknown', 'known-once', 'known-many']);

  // When both known words are not yet due, lower-streak word precedes higher-streak word
  const recentOnce = word('recent-once', {
    knowledge_stats: { en: true },
    show_stats: { en: 1 },
    last_shown_by_lang: { en: new Date(now).toISOString() },
    review_by_lang: { en: nextWordReview(undefined, true, now) }, // due in 1 day
  });
  const recentTwice = word('recent-twice', {
    knowledge_stats: { en: true },
    show_stats: { en: 2 },
    last_shown_by_lang: { en: new Date(now).toISOString() },
    review_by_lang: { en: { streak: 2, lapses: 0, answeredAt: new Date(now).toISOString(), dueAt: new Date(now + 3 * DAY).toISOString() } },
  });
  const earlyQueue = buildWorkoutQueue({ ...options, words: [recentTwice, recentOnce], workoutWordCount: 1 }, now + 1000, () => 0.5);
  assert.deepEqual(keys(earlyQueue), ['recent-once']);

  // Pressing «Не знаю» on recent-twice resets its streak & dueAt to FAILURE_DELAY, moving it ahead of recent-once
  const demotedTwice: Word = {
    ...recentTwice,
    knowledge_stats: { en: false },
    review_by_lang: { en: nextWordReview(recentTwice.review_by_lang!.en, false, now) },
  };
  const afterUnknown = buildWorkoutQueue({ ...options, words: [recentOnce, demotedTwice], workoutWordCount: 1 }, now + FAILURE_DELAY, () => 0.5);
  assert.deepEqual(keys(afterUnknown), ['recent-twice']);
});

it('puts new words ahead of words already shown on another language', () => {
  const seen = word('seen', { count: 1, show_stats: { en: 1 }, last_shown_by_lang: { en: new Date(now).toISOString() } });
  const words = [seen, word('new-a'), word('new-b')];
  const queue = buildWorkoutQueue({ ...options, words, activeLanguages: ['en', 'it'], workoutWordCount: 2 }, now, () => 0.5);
  assert.deepEqual(keys(queue), ['new-a', 'new-b']);
});

it('checks availability on the question language and skips duplicate forms', () => {
  const words = [
    word('available', { is_favorite: true, translations: { en: 'word' } }),
    word('duplicate', { is_favorite: true, translations: { en: 'Word' } }),
    word('later', { is_favorite: true, snoozed_until_by_lang: { en: new Date(now + 60000).toISOString() } }),
    word('not-favorite'),
  ];
  const queue = buildWorkoutQueue({ ...options, words, activeLanguages: ['en', 'it'], workoutFavoritesOnly: true }, now, () => 0.5);
  assert.deepEqual(queue.map(card => [card.word.eng, card.langCode]), [['available', 'en'], ['later', 'it']]);
});
