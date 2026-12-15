import './setup';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import type { StudyActivity } from '../src/models/studyTime';
import { createStudyTimer } from '../src/services/studyTimer';
import { useStore } from '../src/store/useStore';
import { recordStudyTime, useStudyTimeStore } from '../src/store/studyTimeStore';
import { addStudyTime, summarizeStudyTime } from '../src/utils/studyTime';

it('charges a single activity, checkpoints it, and stops while in the background', () => {
  let now = 1000;
  const recorded: [StudyActivity, number, number][] = [];
  const timer = createStudyTimer((...sample) => recorded.push(sample), () => now);
  timer.setActivity('words');
  now += 4000;
  timer.checkpoint();
  now += 2000;
  timer.setActivity('words');
  now += 1000;
  timer.setActivity('wink');
  now += 3000;
  timer.setActivity(null);
  now += 8000;
  timer.checkpoint();
  timer.setActivity('sentences');
  now += 1000;
  timer.checkpoint();
  assert.deepEqual(recorded, [
    ['words', 1000, 5000],
    ['words', 5000, 8000],
    ['wink', 8000, 11000],
    ['sentences', 19000, 20000],
  ]);
});

it('discards long suspension gaps, backwards clock jumps, and pending time before a reset', () => {
  let now = 1000;
  const recorded: [StudyActivity, number, number][] = [];
  const timer = createStudyTimer((...sample) => recorded.push(sample), () => now);
  timer.setActivity('words');
  now += 60000;
  timer.checkpoint();
  now -= 30000;
  timer.checkpoint();
  now += 3000;
  timer.restart();
  now += 1000;
  timer.setActivity(null);
  assert.deepEqual(recorded, [['words', 34000, 35000]]);
});

it('splits and sums a sample across local midnight and hourly slots', () => {
  const midnight = new Date(2026, 10, 21).getTime();
  const slot = new Date(2026, 10, 21, 1).getTime();
  const history = addStudyTime({}, 'sentences', midnight - 5000, midnight + 1000);
  const updated = addStudyTime(history, 'words', slot - 1000, slot + 2000);
  assert.deepEqual(updated, {
    '2026-11-20T23': { sentences: 5000 },
    '2026-11-21T00': { sentences: 1000, words: 1000 },
    '2026-11-21T01': { words: 2000 },
  });
  const today = summarizeStudyTime(updated, 'day', 0, slot + 2000);
  assert.equal(today.total, 4000);
  assert.equal(today.hasEarlier, true);
  assert.deepEqual(today.bars.map(bar => bar.duration), [2000, 2000, ...Array(22).fill(0)]);
  assert.deepEqual(today.breakdown, [{ activity: 'words', duration: 3000 }, { activity: 'sentences', duration: 1000 }]);
  assert.equal(summarizeStudyTime(updated, 'day', 1, slot).total, 5000);
});

it('uses calendar weeks, months and years, and includes older years in the all-time totals', () => {
  const now = new Date(2026, 0, 4, 12).getTime(); // Sunday
  const history = {
    '2019-02-01T00': { book: 1000 }, '2020-02-01T00': { notes: 1000 },
    '2021-02-01T00': { words: 1000 }, '2022-02-01T00': { words: 1000 },
    '2023-02-01T00': { words: 1000 }, '2024-02-01T00': { words: 1000 },
    '2025-12-28T08': { sentences: 3000 }, '2025-12-29T08': { sentences: 5000 },
    '2026-01-04T08': { words: 4000 },
  };
  const week = summarizeStudyTime(history, 'week', 0, now);
  assert.equal(week.total, 9000);
  assert.deepEqual(week.bars.map(bar => bar.duration), [5000, 0, 0, 0, 0, 0, 4000]);
  assert.equal(summarizeStudyTime(history, 'week', 1, now).total, 3000);
  assert.equal(summarizeStudyTime(history, 'month', 1, now).total, 8000);
  assert.equal(summarizeStudyTime(history, 'year', 0, now).total, 4000);
  const all = summarizeStudyTime(history, 'all', 0, now);
  assert.equal(all.total, 18000);
  assert.equal(all.bars[0].duration, 2000);
  assert.equal(summarizeStudyTime({}, 'all', 0, now).total, 0);
});

it('restores measured time from backup, defaults old profiles to empty, and clears it with statistics', () => {
  assert.equal(useStore.getState().importProgress({ userWordProgress: {} }).ok, true);
  assert.deepEqual(useStudyTimeStore.getState().history, {});
  const start = new Date(2026, 10, 21, 13).getTime();
  recordStudyTime('book', start, start + 8000);
  recordStudyTime('book', start + 8000, start + 10000);
  const backup = useStore.getState().exportProgress();
  assert.deepEqual(backup.studyTime, { '2026-11-21T13': { book: 10000 } });
  useStore.getState().resetStatistics();
  assert.deepEqual(useStudyTimeStore.getState().history, {});
  assert.equal(useStore.getState().importProgress(backup).ok, true);
  assert.deepEqual(useStudyTimeStore.getState().history, backup.studyTime);
  assert.equal(useStore.getState().importProgress({ ...backup, studyTime: { '2026-11-21T13': { book: -1 } } }).ok, false);
  assert.equal(useStore.getState().importProgress({ ...backup, studyTime: { '2026-11-21T24': { book: 1000 } } }).ok, false);
  assert.deepEqual(useStudyTimeStore.getState().history, backup.studyTime);
});
