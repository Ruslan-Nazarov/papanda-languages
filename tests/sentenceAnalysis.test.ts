import { it } from 'node:test';
import assert from 'node:assert/strict';
import type { Sentence, Token } from '../src/models/types';
import seed from '../src/data/sentences.json';
import { analyzeSentence, analysisPrompt, preliminaryAnalyses } from '../src/services/sentenceAnalysis';
import { contextualKnowledge } from '../src/services/grammarKnowledge';
import { buildSentenceQualityPrompt } from '../src/services/sentenceQuality';
import { planSentenceBatch } from '../src/services/sentenceCurriculum';
import { validateGeneratedSentences } from '../src/utils/sentenceValidation';

const token = (text: string, dictionary_form: string, role: Token['role'], parts = [text]): Token => ({
  text, dictionary_form, role, parts, clauseIndex: 0, translation: 'перевод',
  label: role === 'Predicate' ? 'Verb' : 'Noun', is_in_my_dict: false,
});
const draft = { taskId: 'task-1', sentence: 'Ол келді.' };
const annotation = { ...draft, literalTranslation: 'Он пришёл.',
  review: { natural: true, taskFit: true, analysisReliable: true },
  words: [token('Ол', 'ол', 'Subject'), token('келді', 'келу', 'Predicate', ['кел', 'ді'])],
};

it('anchors repeated tokens, adjacent constructions and heuristic spans to exact source occurrences', () => {
  const sentence = '— Үйде,  үйде! Оқып отыр, оқып отыр.';
  const a = analyzeSentence({ ...draft, sentence });
  assert.deepEqual(a.elements.map(e => sentence.slice(e.start, e.end)), ['Үйде', 'үйде', 'Оқып', 'отыр', 'оқып', 'отыр']);
  assert.deepEqual(a.hints.map(h => sentence.slice(h.start, h.end)), ['Оқып отыр', 'оқып отыр']);
  assert.deepEqual(a.elements.filter(e => e.text === 'отыр').map(e => e.readings.find(r => r.constructionId)?.first), [2, 4]);
  const separated = analyzeSentence({ ...draft, sentence: 'Оқып, отыр.' });
  assert.ok(!separated.elements.flatMap(e => e.readings).some(r => r.constructionId));
  assert.equal(preliminaryAnalyses('it', [draft]).size, 0);
});

it('keeps competing readings after contextual filtering without modifying the seed or conflating them with compounds', () => {
  const card = (seed as Sentence[]).find(s => s.id === 'kz_10')!;
  const before = JSON.stringify(card);
  const a = analyzeSentence({ ...draft, sentence: card.sentence }, card);
  const e = a.elements.find(e => e.text === 'оқыған')!;
  assert.ok(e.readings.some(r => r.ruleId === 'remotePast' && r.phase === 'surface'));
  assert.ok(e.readings.some(r => r.ruleId === 'participlePast' && r.phase === 'both'));
  assert.ok(a.findings.some(f => f.kind === 'alternative'));
  assert.equal(JSON.stringify(card), before);
  const possessive = analyzeSentence({ ...draft, sentence: 'Үйлерімізге келдік.' });
  assert.deepEqual(possessive.elements[0].readings[0].words[0].map(p => p.text), ['үй', 'лер', 'іміз', 'ге']);
  assert.ok(possessive.evidence.every(r => r.sourceIds.length > 0));
});

it('retains the original split through normalization and supplies the disagreement to independent audit', () => {
  const analyses = preliminaryAnalyses('kz', [draft]);
  const tasks = planSentenceBatch(1);
  const badSplit = { ...annotation, words: [annotation.words[0], { ...annotation.words[1], parts: ['ке', 'лді'] }] };
  const result = validateGeneratedSentences([badSplit], 'kz', 'Қазақша', [], { tasks, drafts: [draft], analyses });
  assert.equal(result.errors.length, 0);
  const a = analyses.get(draft.taskId)!;
  assert.deepEqual(a.elements[1].annotation?.parts, ['ке', 'лді']);
  assert.deepEqual(a.elements[1].normalized?.parts, ['кел', 'ді']);
  assert.ok(a.findings.some(f => f.kind === 'conflict' && f.index === 1));
  assert.ok(!JSON.stringify(result.sentences[0]).includes('findings'));
  const audit = buildSentenceQualityPrompt('kz', tasks, result.sentences, [], analyses);
  assert.match(audit, /"kind":"conflict".*"ке","лді"/);
  assert.match(audit, /definitePast/);
  assert.doesNotMatch(audit, /analysisReliable|taskFit/);
  assert.ok(analysisPrompt(Array(50).fill(a)).length <= 6000);
});

it('rejects surface violations and substitutions but passes an unsupported predicate for audit', () => {
  const tasks = planSentenceBatch(1);
  for (const candidate of [
    { ...annotation, sentence: 'Ол кетті.' },
    { ...annotation, words: [annotation.words[0], { ...annotation.words[1], parts: ['кет', 'ті'] }] },
    { ...annotation, words: [annotation.words[0], { ...annotation.words[1], text: 'кетті', parts: ['кет', 'ті'] }] },
  ]) {
    assert.equal(validateGeneratedSentences([candidate], 'kz', 'Қазақша', [], { tasks, drafts: [draft] }).sentences.length, 0);
  }
  const valid = { ...annotation, sentence: 'Ол келмекші.', literalTranslation: 'Он намерен прийти.',
    words: [annotation.words[0], token('келмекші', 'келу', 'Predicate', ['кел', 'мек', 'ші'])] };
  const analyses = preliminaryAnalyses('kz', [valid]);
  const result = validateGeneratedSentences([valid], 'kz', 'Қазақша', [], { tasks, drafts: [valid], analyses });
  assert.equal(result.sentences.length, 1);
  assert.ok(analyses.get(draft.taskId)!.findings.some(f => f.index === 1 && f.kind === 'uncovered'));
});

it('uses verified linked examples with bounded context and no unrelated notes', () => {
  const a = analyzeSentence(draft, annotation);
  assert.equal(a.elements[1].readings[0].support, 'rule');
  const knowledge = contextualKnowledge([], [a]);
  assert.match(knowledge, /definitePastAgreement@1 editorial verified/);
  assert.match(knowledge, /wrote\/verb/);
  assert.doesNotMatch(knowledge, /writingNow|nounPlaceDirection/);
  assert.equal(contextualKnowledge([], [a], 100), '');
  assert.equal(contextualKnowledge([], []), '');
});
