import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Token } from '../src/models/types';
import { grammarMarkerIndex, markerStudy } from '../src/services/grammarMarkers';
import { grammarTerm, roleTermId, termSpans } from '../src/services/grammarTerms';
import { readingId } from '../src/services/grammarExplanation';
import { constructionComponent, constructionStudy, formationFrames, projectWordStudy, wordContextAt } from '../src/services/wordCardStudy';
import type { WordFormContext } from '../src/services/wordFormExplanation';
import { grammarFor } from '../src/services/wordFormGrammar';

const grammar = grammarFor('kz')!;
const token = (text: string, dictionary_form: string, role: Token['role'], label = 'Verb'): Token => ({
  text, dictionary_form, label, role, clauseIndex: 0, translation: '', is_in_my_dict: false,
});
const context = (sentence: string, tokens: Token[], index: number): WordFormContext =>
  ({ sentence, tokens, index, token: tokens[index], language: 'kz' });

test('projects one construction from both positions with original UTF-16 ranges and trace', () => {
  const tokens = [token('Ол', 'ол', 'Subject', 'Pronoun'), token('шай', 'шай', 'Object', 'Noun'),
    token('ішіп', 'ішу', 'Predicate'), token('отыр', 'отыру', 'Predicate', 'Auxiliary')];
  const first = context('Ол шай ішіп  отыр.', tokens, 2);
  const second = wordContextAt(first, 3);
  const whole = constructionStudy(first, projectWordStudy(first), [2, 3])!;
  const fromAuxiliary = constructionStudy(second, projectWordStudy(second))!;
  const reading = whole.readings[0];
  assert.equal(reading.constructionId, 'actualPresent');
  assert.equal(readingId(reading), readingId(fromAuxiliary.readings[0]));
  assert.equal(whole.form.text, 'ішіп  отыр');
  assert.deepEqual(whole.components.map(item => item.span), [[7, 11], [13, 17]]);
  assert.deepEqual(whole.nested, []);
  const frames = formationFrames(whole.form, grammar, reading);
  assert.equal(frames[0].after, 'іш');
  assert.equal(frames.at(-1)?.after, whole.form.text);
  assert.ok(frames.find(frame => frame.operation === 'join')?.sourceIds.includes('compound'));
  const component = constructionComponent(second, projectWordStudy(second), reading, 1)!;
  assert.equal(component.form.text, 'отыр');
  assert.ok(component.form.readings.every(item => !item.constructionId && item.words.length === 1));
  const broken = { ...first, sentence: 'Ол шай ішіп, отыр.' };
  assert.equal(constructionStudy(broken, projectWordStudy(broken), [2, 3])?.readings.length, 0);
});

test('distinguishes the three readings of -ды and derives variant columns and exceptions', () => {
  const index = grammarMarkerIndex(grammar);
  assert.ok(index.byRule.size > 20);
  assert.equal(index.version, grammar.version);
  for (const [word, lemma, role, expected] of [
    ['ауылды', 'ауыл', 'Object', 'accusative'],
    ['жазды', 'жазу', 'Predicate', 'definitePast'],
    ['жазады', 'жазу', 'Predicate', 'personPresent'],
  ] as const) {
    const reading = projectWordStudy(context(word, [token(word, lemma, role, role === 'Object' ? 'Noun' : 'Verb')], 0))!.form.readings[0];
    const part = reading.words[0].find(item => item.text === 'ды')!;
    const view = markerStudy(grammar, part)!;
    assert.equal(view.rule.id, expected);
    assert.deepEqual([expected, ...view.others.map(item => item.rule.id)].sort(), ['accusative', 'definitePast', 'personPresent']);
    assert.ok(view.rule.sourceIds.every(id => grammar.sources.has(id)));
  }
  const rows = index.byRule.get('accusative')!.rows;
  assert.deepEqual(rows.map(row => [...row.hard, ...row.soft, ...row.either].map(item => item.surface)),
    [['ны', 'ні'], ['ды', 'ді'], ['ты', 'ті'], ['н']]);
  assert.ok(index.byRule.get('accusative')!.exceptions.some(item => item.text === 'мені'));
  assert.ok(index.bySurface.get('и')?.get('presentFuture')?.rule.exceptions.some(item => item.text === 'оқи'));
  assert.ok(index.bySurface.get('ды')?.get('personPresent')?.examples.some(item => item.word === 'жазады' && item.sourceId));
  assert.ok(index.bySurface.get('ды')?.get('definitePast')?.examples.some(item => item.word === 'жазды'));
  assert.ok(index.byRule.get('personPresent')!.variants.length > rows.length);
  assert.deepEqual(index.byRule.get('accusative')!.variants[5].example, { text: 'мектепті', matched: true });
  assert.deepEqual(index.byRule.get('accusative')!.variants[2].example, { text: 'қызды', matched: false });
  assert.ok(!index.byRule.get('personOther')!.variants.some(item => item.example?.text === 'жазамын'));
});

test('defines foundational terms without treating the unassigned role as a concept', () => {
  assert.equal(roleTermId('Other'), undefined);
  assert.equal(grammarTerm('role-Other'), undefined);
  assert.deepEqual(termSpans('Другое'), []);
  for (const id of ['morpheme', 'word-form', 'affix', 'lexical-root', 'grammar-marker', 'allomorph', 'zero-marker']) {
    const term = grammarTerm(id)!;
    assert.ok(term.definition && term.example && term.sources.length && term.version > 1);
  }
  assert.equal(grammarTerm('definitePast')?.status, 'unavailable');
});

test('whole construction meaning never inherits the gloss of one component', async () => {
  const { constructionMeaning } = await import('../src/services/wordCardStudy');
  const { russianPastFromParticiple, wholePredicateMeaning } = await import('../src/services/constructionMeaning');
  const glossed = (text: string, lemma: string, role: Token['role'], translation: string, label = 'Verb'): Token =>
    ({ ...token(text, lemma, role, label), translation });
  const negative = (action: string, negation: string, gloss: string) => {
    const tokens = [glossed('Мен', 'мен', 'Subject', 'я', 'Pronoun'), glossed('жұмысты', 'жұмыс', 'Object', 'работу', 'Noun'),
      glossed(action, 'істеу', 'Predicate', gloss), glossed(negation, 'жоқ', 'Predicate', 'нет', 'Other')];
    const ctx = context(`Мен жұмысты ${action} ${negation}.`, tokens, 2);
    return { ctx, whole: constructionStudy(ctx, projectWordStudy(ctx), [2, 3])! };
  };

  // Regression: the card of «істеген жоқпын» showed «сделавший» for the whole.
  const { ctx, whole } = negative('істеген', 'жоқпын', 'сделавший');
  assert.equal(whole.form.text, 'істеген жоқпын');
  const meaning = constructionMeaning(ctx, whole);
  assert.deepEqual(meaning, { text: 'я не сделал(а)', basis: 'rule', rule: 'отрицание «-ған/-ген жоқ» с личным окончанием' });
  assert.notEqual(meaning.text, 'сделавший');

  // The rule follows person and number, not a fixed word.
  const written = negative('жазған', 'жоқпыз', 'написавший');
  assert.equal(constructionMeaning(written.ctx, written.whole).text, 'мы не написали');
  // «пришедший» is not a regular «-вший» participle: no finite form is invented.

  // With no reliable whole the card states the boundary and keeps component glosses apart.
  const unknown = negative('келген', 'жоқ', 'пришедший');
  const boundary = constructionMeaning(unknown.ctx, unknown.whole);
  assert.equal(boundary.text, undefined);
  assert.ok('boundary' in boundary && /не установлено/u.test(boundary.boundary));
  assert.deepEqual('components' in boundary && boundary.components, [
    { text: 'келген', gloss: 'пришедший' }, { text: 'жоқ', gloss: 'нет' }]);

  // An explicit joint meaning for this sentence outranks a composed one.
  const authored = negative('істеген', 'жоқпын', 'сделавший');
  authored.ctx.tokens![2] = { ...authored.ctx.tokens![2], predicateExplanation: 'Вместе — «я так и не сделал». Форма называет действие.' };
  assert.deepEqual(constructionMeaning(authored.ctx, authored.whole), { text: 'я так и не сделал', basis: 'authored' });

  // A rule-backed construction composes its own whole meaning.
  const tokens = [glossed('Ол', 'ол', 'Subject', 'он', 'Pronoun'), glossed('ішіп', 'ішу', 'Predicate', 'пьёт'),
    glossed('отыр', 'отыру', 'Predicate', '', 'Auxiliary')];
  const present = context('Ол ішіп отыр.', tokens, 1);
  const study = constructionStudy(present, projectWordStudy(present), [1, 2])!;
  assert.deepEqual(constructionMeaning(present, study), { text: 'пьёт сейчас', basis: 'construction' });
  // A construction translation that is only a component gloss is rejected.
  const copied = { ...study, form: { ...study.form, translation: 'пьёт' } };
  assert.equal(constructionMeaning(present, copied).text, undefined);

  assert.equal(russianPastFromParticiple('сделавший'), 'сделал(а)');
  assert.equal(russianPastFromParticiple('сделавший', true), 'сделали');
  assert.equal(russianPastFromParticiple('вернувшийся'), 'вернулся(-ась)');
  assert.equal(russianPastFromParticiple('принёсший'), undefined);
  assert.equal(wholePredicateMeaning([glossed('біз', 'біз', 'Subject', 'мы'), glossed('жазған', 'жазу', 'Predicate', 'нет')],
    [0, 1], 'kz'), undefined);
});
