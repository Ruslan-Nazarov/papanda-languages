import { it } from 'node:test';
import assert from 'node:assert/strict';
import { planSentenceBatch, parseSentenceDrafts } from '../src/services/sentenceCurriculum';
import { buildSentenceGenerationPrompt, buildSentenceAnnotationPrompt, getAllDictionaryCandidates, getLanguagePrompt } from '../src/services/sentencePrompts';
import { parseProgress } from '../src/store/progressValidation';
import { SHORT_SENTENCE_MAX_WORDS } from '../src/utils/sentences';

it('starts with the sentence basis and develops members in the book order', () => {
  assert.deepEqual(planSentenceBatch(4).map(task => task.focus), ['core', 'attribute', 'object', 'circumstance']);
  const tasks = planSentenceBatch(8, false, 'development');
  assert.equal(tasks.filter(task => !['negative', 'question'].includes(task.focus)).length, 6);
  assert.equal(tasks.filter(task => task.focus === 'complex').length, 1);
  assert.equal(tasks[1].develops, tasks[0].id);
  assert.equal(tasks[2].develops, tasks[1].id);
  assert.equal(tasks[3].develops, tasks[2].id);
  assert.equal(planSentenceBatch(4, false, 'development')[3].develops, 'task-3');
  assert.equal(planSentenceBatch(1)[0].develops, undefined);
});
it('filters foreign or duplicate draft IDs and restores planned order', () => {
  assert.deepEqual(parseSentenceDrafts([{ taskId: 'task-2', sentence: 'B.' }, { taskId: 'bad', sentence: 'X.' },
    { taskId: 'task-1', sentence: 'A.' }, { taskId: 'task-1', sentence: 'Again.' }], planSentenceBatch(2)),
  [{ taskId: 'task-1', sentence: 'A.' }, { taskId: 'task-2', sentence: 'B.' }]);
});
it('allows a requested expression to choose its natural construction without forcing a development chain', () => {
  const tasks = planSentenceBatch(8, true);
  assert.equal(tasks[0].focus, 'usage');
  assert.ok(tasks.every(task => task.develops === undefined));
});
it('keeps short and multiword dictionary entries and supports all seven languages', () => {
  const words = ['a', 'take care of', 'take care of'].map(eng => ({ eng, ru: 'перевод', count: 0, is_learned: 0 }));
  assert.deepEqual(getAllDictionaryCandidates(words, 'en').map(word => word.lemma), ['a', 'take care of']);
  for (const code of ['en', 'kz', 'de', 'es', 'it', 'fr', 'la']) assert.ok(getLanguagePrompt(code).grammar);
});
it('preserves new sentence metadata through backup and rejects malformed known fields', () => {
  const sentence = { id: 'x', language: 'English', sentence: 'Go.', literalTranslation: 'Иди.', learningGoal: 'Найдите сказуемое.', generationTaskId: 'task-1',
    words: [{ text: 'Go', role: 'Predicate', label: 'Verb', translation: 'иди', is_in_my_dict: false, clauseIndex: 0 }] };
  const restored = parseProgress({ userWordProgress: {}, generatedSentences: [sentence] });
  assert.deepEqual(restored.generatedSentences[0], sentence);
  assert.throws(() => parseProgress({ userWordProgress: {}, generatedSentences: [{ ...sentence, literalTranslation: 1 }] }));
  assert.throws(() => parseProgress({ userWordProgress: {}, generatedSentences: [{ ...sentence, words: [{ ...sentence.words[0], clauseIndex: -1 }] }] }));
});

it('main trainer plans independent sentences and requests varied scenes without chain instructions', () => {
  for (const count of [1, 4, 8, 20]) assert.ok(planSentenceBatch(count).every(task => task.develops === undefined));
  const prompt = buildSentenceGenerationPrompt('en', [], 8);
  assert.match(prompt, /different scenes, participants and predicates/);
  assert.doesNotMatch(prompt, /BACKWARDS|preserve the earlier scene/);
  const development = buildSentenceGenerationPrompt('en', [], 4, [], undefined, planSentenceBatch(4, false, 'development'));
  assert.match(development, /BACKWARDS/);
});

it('plans trainer batches with the lesson mix of short, expanded and complex cards', () => {
  for (const count of [5, 7, 10, 15, 20]) {
    const tasks = planSentenceBatch(count);
    const complex = tasks.filter(task => task.focus === 'complex');
    const short = tasks.filter(task => task.wordCount?.max === SHORT_SENTENCE_MAX_WORDS);
    assert.equal(complex.length, Math.max(1, Math.ceil(count * 0.3)));
    assert.ok(complex.every(task => task.wordCount?.min === 7));
    assert.equal(short.length, Math.max(1, Math.floor(count / 5)));
    assert.ok(tasks.some(task => task.focus === 'attribute' && task.wordCount?.min === 5));
    assert.ok(tasks.some(task => task.focus === 'object' && task.wordCount?.min === 6));
    assert.ok(tasks.filter(task => task.focus !== 'core').every(task => (task.wordCount?.min ?? 0) >= 4));
  }
  for (const code of ['it', 'kz']) {
    const prompt = buildSentenceGenerationPrompt(code, [], 5);
    assert.match(prompt, /Respect the min or max in each wordCount field/);
    assert.match(prompt, /"id":"task-5","focus":"complex"/);
  }
  const itCompose = buildSentenceGenerationPrompt('it', [], 5);
  assert.doesNotMatch(itCompose, /La vedo|Lo leggo/);
  const itAnnotate = buildSentenceAnnotationPrompt('it', planSentenceBatch(1), [{ taskId: 'task-1', sentence: 'La vedo.' }]);
  assert.match(itAnnotate, /La vedo/);
  assert.ok(planSentenceBatch(8, false, 'development').every(task => !task.wordCount));
  assert.ok(planSentenceBatch(5, true).every(task => !task.wordCount));
});

it('raises the short-sentence floor for Italian but not for Kazakh', () => {
  const itTasks = planSentenceBatch(10, false, 'independent', 'it');
  assert.deepEqual(itTasks[0].wordCount, { min: 4, max: SHORT_SENTENCE_MAX_WORDS });
  assert.deepEqual(itTasks.find(task => task.focus === 'reading')?.wordCount, { min: 5, max: SHORT_SENTENCE_MAX_WORDS });
  const kzTasks = planSentenceBatch(10, false, 'independent', 'kz');
  assert.deepEqual(kzTasks[0].wordCount, { max: SHORT_SENTENCE_MAX_WORDS });
  assert.deepEqual(kzTasks.find(task => task.focus === 'reading')?.wordCount, { min: 4, max: SHORT_SENTENCE_MAX_WORDS });
  assert.deepEqual(planSentenceBatch(10, false, 'independent', 'en')[0].wordCount, { max: SHORT_SENTENCE_MAX_WORDS });
  assert.match(buildSentenceGenerationPrompt('it', [], 10), /"wordCount":\{"min":4,"max":5\}/);
  assert.match(buildSentenceGenerationPrompt('kz', [], 10), /"wordCount":\{"max":5\}/);
});
