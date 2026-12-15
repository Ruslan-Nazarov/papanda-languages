import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeProgress } from '../src/utils/progressSummary';
import { type SentenceAnalysis } from '../src/utils/sentenceStatistics';
import { addStudyTime, summarizeStudyTime } from '../src/utils/studyTime';

const now = new Date(2026, 2, 4, 12).getTime();
function event(id: string, date: Date, sentence = 'Мен келдім.', language = 'Қазақша'): SentenceAnalysis {
  return { id, createdAt: date.toISOString(), sentence, language, labels: [] };
}

test('summary uses local calendar boundaries, language aliases and one completion per id', () => {
  const monday = new Date(2026, 2, 2);
  const first = event('a', monday);
  const events = [
    event('previous', new Date(2026, 1, 28, 23, 59)), event('sun', new Date(+monday - 1)),
    first, first, event('b', monday, ' мен келдім ', 'kz'),
    event('c', new Date(now), 'Сен келдің.'), event('en', monday, 'I came.', 'English'),
  ];
  const week = summarizeProgress(events, 'kz', 'week', now);
  assert.equal(week.total, 3);
  assert.equal(week.unique, 2);
  assert.deepEqual(week.bars.map(b => b.count), [2, 0, 1, 0, 0, 0, 0]);
  const month = summarizeProgress(events, 'kz', 'month', now);
  assert.equal(month.total, 4);
  assert.deepEqual(month.bars.map(b => b.count), [4, 0, 0, 0, 0, 0, 0]);
  const time = addStudyTime({}, 'words', +monday - 1000, +monday + 1000);
  assert.equal(summarizeStudyTime(time, 'week', 0, now).total, 1000);
  assert.equal(summarizeStudyTime(time, 'month', 0, now).total, 2000);
  assert.equal(summarizeProgress(events, 'en', 'all', now).total, 1);
  assert.equal(summarizeProgress(events, 'kz', 'all', now).total, 5);
});

test('empty history and earlier years do not invent samples or lose completions', () => {
  assert.deepEqual(summarizeProgress([], 'kz', 'all', now).bars, []);
  const events = Array.from({ length: 10 }, (_, i) => event(String(i), new Date(2017 + i, 0, 1)));
  const all = summarizeProgress(events, 'kz', 'all', now);
  assert.equal(all.unique, 1);
  assert.equal(all.total, 10);
  assert.equal(all.bars[0].label, 'Ранее');
  assert.equal(all.bars[0].count, 4);
  assert.equal(all.bars.reduce((sum, bar) => sum + bar.count, 0), all.total);
});
