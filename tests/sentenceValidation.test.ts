import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findLemmaSpan, sentenceFingerprint, tokensMatchSentence, validateGeneratedSentences, validateGeneratedSentencesAsync } from '../src/utils/sentenceValidation';
import { formatTokenTranslation } from '../src/constants/sentencePresentation';
import { isAbortError } from '../src/services/generationControl';
import { planSentenceBatch } from '../src/services/sentenceCurriculum';
import { Token } from '../src/models/types';

const tok = (text: string, role: Token['role'], lemma = text): Token => ({ text, role, label: 'Noun',
  dictionary_form: lemma, translation: 'перевод', parts: [text], is_in_my_dict: false, clauseIndex: 0 });
const train = { sentence: 'The train stopped.', words: [tok('The', 'Article'), tok('train', 'Subject'), tok('stopped', 'Predicate', 'stop')] };
const validate = (value: unknown) => validateGeneratedSentences(value, 'en', 'English', []);

export const reviewedTrain = () => ({ ...train, taskId: 'task-1', literalTranslation: 'Поезд остановился.',
  review: { natural: true, taskFit: true, analysisReliable: true }, words: train.words.map(word => ({ ...word })) });

// Fixtures cover actual failures observed in the old engine, not model fluency.
 describe('generated sentence contract', () => {
  it('rejects malformed payloads and incomplete annotations', () => {
    for (const value of [null, {}, [{ sentence: '', words: [] }], [{ ...train, words: [null] }]]) assert.equal(validate(value).sentences.length, 0);
  });
  it('accepts a short complete sentence without dictionary prerequisites', () => {
    assert.equal(validate([train]).sentences.length, 1);
    assert.equal(validate([{ sentence: 'Келді.', words: [tok('Келді', 'Predicate', 'келу')] }]).sentences.length, 1);
    assert.equal(validate([{ sentence: 'Ол — дәрігер.', words: [tok('Ол', 'Subject'), tok('дәрігер', 'Predicate')] }]).sentences.length, 1);
  });
  it('keeps the contextual explanation of a generated multiword predicate and normalises its wording', () => {
    const explanation = 'Вместе — «может взлететь». Can выражает возможность.';
    const words = [tok('It', 'Subject'), { ...tok('can', 'Predicate'), predicateExplanation: ` ${explanation} ` }, tok('fly', 'Predicate')];
    assert.equal(validate([{ sentence: 'It can fly.', words }]).sentences[0].words[1].predicateExplanation,
      'Вместе — «может взлететь». Модальный глагол «can» выражает возможность.');
  });
  it('rejects text/token mismatches, dropped words, merged words and false boundaries', () => {
    for (const sentence of ['The train drinks.', 'The train stopped yesterday.', 'Thetrain stopped.', 'The train stop ped.']) {
      assert.equal(validate([{ ...train, sentence }]).sentences.length, 0, sentence);
    }
    assert.equal(tokensMatchSentence('a part', [{ text: 'apart' }]), false);
    assert.equal(tokensMatchSentence('apart', [{ text: 'a' }, { text: 'part' }]), false);
  });
  it('handles apostrophe clitics, hyphens and Spanish punctuation without rewriting letters', () => {
    assert.equal(tokensMatchSentence('La fille n’a pas acheté le livre.', ['La', 'fille', 'n’', 'a', 'pas', 'acheté', 'le', 'livre'].map(text => ({ text }))), true);
    assert.equal(tokensMatchSentence('¿Llegó?', [{ text: 'Llegó' }]), true);
    assert.equal(tokensMatchSentence('Ата-ана келді.', [{ text: 'Ата-ана' }, { text: 'келді' }]), true);
    assert.equal(tokensMatchSentence('Ата-ана келді.', [{ text: 'Ата' }, { text: 'ана' }, { text: 'келді' }]), false);
  });
  it('rejects wrong lengths for trainer tasks even when the model approves the annotation', () => {
    const tasks = planSentenceBatch(10);
    const short = reviewedTrain();
    const words = [...train.words, tok('near', 'Preposition'), tok('the', 'Article'), tok('bridge', 'Circumstance')];
    const expanded = { ...short, taskId: 'task-10', sentence: 'The train stopped near the bridge.', words };
    const valid = [short, expanded];
    assert.equal(validateGeneratedSentences(valid, 'en', 'English', [], { tasks, drafts: valid }).sentences.length, 2);
    const swapped = [{ ...short, taskId: 'task-10' }, { ...expanded, taskId: 'task-1' }];
    const result = validateGeneratedSentences(swapped, 'en', 'English', [], { tasks, drafts: swapped });
    assert.equal(result.sentences.length, 0);
    assert.match(result.errors[0], /не меньше 6 слов/);
    assert.match(result.errors[1], /не больше 5 слов/);
  });
  it('never guesses syntactic role from part of speech', () => {
    assert.equal(validate([{ ...train, words: train.words.map(word => ({ ...word, role: 'Noun' })) }]).sentences.length, 0);
    assert.equal(validate([{ ...train, words: train.words.map(word => ({ ...word, role: 'Subject' })) }]).sentences.length, 0);
  });
  it('does not confuse a lemma with surface morphemes', () => {
    const result = validate([{ sentence: 'She is happier.', words: [tok('She', 'Subject'), tok('is', 'Predicate'),
      { ...tok('happier', 'Predicate', 'happy'), parts: ['happy', 'er'] }] }]);
    assert.deepEqual(result.sentences[0].words[2].parts, ['happi', 'er']);
    assert.equal(result.sentences[0].words[2].dictionary_form, 'happy');
  });
  it('ignores forged dictionary references and recognises inflected expressions', () => {
    const words = [tok('He', 'Subject'), tok('took', 'Predicate', 'take'), tok('care', 'Object'), tok('of', 'Preposition'), tok('her', 'Object')];
    const result = validateGeneratedSentences([{ sentence: 'He took care of her.', words }], 'en', 'English', [{ lemma: 'take care of', translation: 'заботиться' }]);
    assert.deepEqual(result.sentences[0].words.slice(1, 4).map(word => word.dictionary_word), ['take care of', 'take care of', 'take care of']);
    assert.deepEqual(findLemmaSpan(words, 'take care of'), [1, 2, 3]);
    const forged = validateGeneratedSentences([{ ...train, words: train.words.map(word => ({ ...word, dictionary_word: 'cat', is_in_my_dict: true })) }], 'en', 'English', [{ lemma: 'cat', translation: 'кот' }]);
    assert.ok(forged.sentences[0].words.every(word => !word.is_in_my_dict));
  });
  it('marks every occurrence of a dictionary lexeme', () => {
    const words = [tok('Dogs', 'Subject', 'dog'), tok('see', 'Predicate'), tok('dogs', 'Object', 'dog')];
    const result = validateGeneratedSentences([{ sentence: 'Dogs see dogs.', words }], 'en', 'English', [{ lemma: 'dog', translation: 'собака' }]);
    assert.deepEqual(result.sentences[0].words.map(word => word.is_in_my_dict), [true, false, true]);
  });
  it('preserves longest-expression and dictionary-order priority with overlapping inflected matches', () => {
    const words = [tok('He', 'Subject'), tok('took', 'Predicate', 'take'), tok('care', 'Object'),
      tok('of', 'Preposition'), tok('her', 'Object'), tok('and', 'Conjunction'), tok('took', 'Predicate', 'take'), tok('care', 'Object')];
    const dictionary = ['take', 'care of', 'take care of', 'take care', 'TAKE CARE OF', 'unrelated']
      .map(lemma => ({ lemma, translation: '' }));
    const result = validateGeneratedSentences([{ sentence: 'He took care of her and took care.', words }], 'en', 'English', dictionary);
    assert.deepEqual(result.sentences[0].words.map(word => word.dictionary_word),
      [null, 'take care of', 'take care of', 'take care of', null, null, 'take care', 'take care']);
  });
  it('matches Unicode-normalized forms and expressions mixing surface words with lemmas', () => {
    const words = [tok('Éva', 'Subject'), tok('took', 'Predicate', 'take'), tok('care', 'Object'), tok('of', 'Preposition'),
      tok('l’enfant', 'Object', "l'enfant")];
    const dictionary = ['E\u0301va', 'take care of', "L'ENFANT"].map(lemma => ({ lemma, translation: '' }));
    const result = validateGeneratedSentences([{ sentence: 'Éva took care of l’enfant.', words }], 'en', 'English', dictionary);
    assert.deepEqual(result.sentences[0].words.map(word => word.dictionary_word),
      ['E\u0301va', 'take care of', 'take care of', 'take care of', "L'ENFANT"]);
  });
  it('validates asynchronously with the same errors, task uniqueness and dictionary matches', async () => {
    const cards = [reviewedTrain(), null, reviewedTrain()];
    const context = { tasks: planSentenceBatch(1), drafts: [{ taskId: 'task-1', sentence: train.sentence }] };
    const dictionary = [{ lemma: 'stop', translation: '' }];
    const sync = validateGeneratedSentences(cards, 'en', 'English', dictionary, context);
    const asyncResult = await validateGeneratedSentencesAsync(cards, 'en', 'English', dictionary, context);
    assert.deepEqual(asyncResult.errors, sync.errors);
    assert.equal(asyncResult.sentences.length, sync.sentences.length);
    assert.deepEqual(asyncResult.sentences[0].words, sync.sentences[0].words);
  });
  it('processes cancellation between cards instead of monopolizing the event loop', async () => {
    const controller = new AbortController();
    let inspectedSecond = false;
    const first = { ...train, get sentence() {
      setTimeout(() => controller.abort(), 0);
      return train.sentence;
    } };
    const second = { ...train, get sentence() { inspectedSecond = true; return train.sentence; } };
    await assert.rejects(validateGeneratedSentencesAsync([first, second], 'en', 'English', [], undefined, controller.signal), isAbortError);
    assert.equal(inspectedSecond, false);
  });
  it('distinguishes intonation questions from affirmative sentences when deduplicating', () => {
    assert.notEqual(sentenceFingerprint('Français', 'Tu viens.'), sentenceFingerprint('Français', 'Tu viens ?'));
    assert.equal(sentenceFingerprint('Français', 'Tu viens?'), sentenceFingerprint('Français', 'Tu viens ?'));
    assert.equal(sentenceFingerprint('English', 'The train stopped.'), sentenceFingerprint('English', ' the TRAIN stopped! '));
  });
  it('requires surface morphemes to preserve written case too', () => {
    const result = validate([{ ...train, words: train.words.map(word => ({ ...word, parts: [word.text.toUpperCase()] })) }]);
    assert.deepEqual(result.sentences[0].words[1].parts, ['train']);
  });
  it('does not display invented visible stems for irregular English auxiliaries', () => {
    const sentence = { sentence: 'Does the train stop?', words: [tok('Does', 'Predicate', 'do'),
      tok('the', 'Article'), tok('train', 'Subject'), tok('stop', 'Predicate')] };
    sentence.words[0].parts = ['Doe', 's'];
    const result = validate([sentence]);
    assert.deepEqual(result.sentences[0].words[0].parts, ['Does']);
  });
  it('rejects a bare Kazakh object separated from the predicate, including a falsely tagged subject piece', () => {
    const tasks = planSentenceBatch(1);
    const check = (sentence: string, words: Token[]) => validateGeneratedSentences([{
      taskId: 'task-1', sentence, words, literalTranslation: 'Ребёнок читает книгу.',
      review: { natural: true, taskFit: true, analysisReliable: true },
    }], 'kz', 'Қазақша', [], { tasks, drafts: [{ taskId: 'task-1', sentence }] });
    assert.equal(check('Бала кітап мектепте оқиды.', [tok('Бала', 'Subject', 'бала'),
      tok('кітап', 'Object', 'кітап'), tok('мектепте', 'Circumstance', 'мектеп'), tok('оқиды', 'Predicate', 'оқу')]).sentences.length, 0);
    assert.equal(check('Сатып алушы келді.', [tok('Сатып', 'Object', 'сату'),
      tok('алушы', 'Subject', 'алу'), tok('келді', 'Predicate', 'келу')]).sentences.length, 0);
    assert.equal(check('Бала мектепте кітап оқиды.', [tok('Бала', 'Subject', 'бала'),
      tok('мектепте', 'Circumstance', 'мектеп'), tok('кітап', 'Object', 'кітап'), tok('оқиды', 'Predicate', 'оқу')]).sentences.length, 1);
    assert.equal(check('Бала кітапты мектепте оқиды.', [tok('Бала', 'Subject', 'бала'),
      tok('кітапты', 'Object', 'кітап'), tok('мектепте', 'Circumstance', 'мектеп'), tok('оқиды', 'Predicate', 'оқу')]).sentences.length, 1);
  });
  it('normalizes Italian predicate negation and rejects joined Russian question particle', () => {
    const sentence = 'La donna non canta.';
    const result = validateGeneratedSentences([{ taskId: 'task-1', sentence,
      literalTranslation: 'Женщина не поёт.', review: { natural: true, taskFit: true, analysisReliable: true },
      words: [tok('La', 'Article'), tok('donna', 'Subject'), tok('non', 'Particle'), tok('canta', 'Predicate')],
    }], 'it', 'Italiano', [], { tasks: planSentenceBatch(1), drafts: [{ taskId: 'task-1', sentence }] });
    assert.equal(result.sentences[0].words[2].role, 'Predicate');
    const bad = validateGeneratedSentences([{ ...reviewedTrain(), literalTranslation: 'Поезд остановился-ли?' }],
      'en', 'English', [], { tasks: planSentenceBatch(1), drafts: [{ taskId: 'task-1', sentence: train.sentence }] });
    assert.equal(bad.sentences.length, 0);
  });
  it('rejects an isolated Russian participle in an Italian compound past even if the sentence translation is correct', () => {
    const sentence = "L'amico non ha telefonato ieri.";
    const words = [tok("L'", 'Article'), tok('amico', 'Subject'),
      { ...tok('non', 'Predicate'), translation: 'не' },
      { ...tok('ha', 'Predicate', 'avere'), label: 'Verb', translation: 'имеет' },
      { ...tok('telefonato', 'Predicate', 'telefonare'), label: 'Verb', translation: 'позвонивший' },
      tok('ieri', 'Circumstance')];
    const card = { taskId: 'task-1', sentence, words, literalTranslation: 'Друг не позвонил вчера.',
      review: { natural: true, taskFit: true, analysisReliable: true } };
    const context = { tasks: planSentenceBatch(1), drafts: [{ taskId: 'task-1', sentence }] };
    const rejected = validateGeneratedSentences([card], 'it', 'Italiano', [], context);
    assert.equal(rejected.sentences.length, 0);
    assert.match(rejected.errors[0], /ha telefonato/);

    const corrected = { ...card, words: words.map(word => word.text === 'telefonato' ? { ...word, translation: 'позвонил' } : word) };
    const accepted = validateGeneratedSentences([corrected], 'it', 'Italiano', [], context);
    assert.deepEqual(accepted.errors, []);
    assert.equal(accepted.sentences[0].literalTranslation, card.literalTranslation);
    assert.deepEqual(accepted.sentences[0].words.filter(word => word.role === 'Predicate').map(word => word.translation),
      ['не', 'вспом. гл.', 'позвонил']);
  });
  it('distinguishes Italian avere and essere compound tenses from lexical possession and predicative adjectives', () => {
    const ha = { ...tok('Ha', 'Predicate', 'avere'), label: 'Verb', translation: 'имеет' };
    const detto = { ...tok('detto', 'Predicate', 'dire'), label: 'Participle', translation: 'сказал' };
    const eAux = { ...tok('è', 'Predicate', 'essere'), label: 'Verb (Presente)', translation: 'есть' };
    const partito = { ...tok('partito', 'Predicate', 'partire'), label: 'Verb (Passato prossimo)', translation: 'отправился' };
    const scesi = { ...tok('scesi', 'Predicate', 'scendere'), label: 'Verb (Passato prossimo)', translation: 'вышли' };
    const siamo = { ...tok('Siamo', 'Predicate', 'essere'), label: 'Verb', translation: 'являемся' };
    const compoundAvere = { sentence: 'Ha già detto tutto.', words: [ha, tok('già', 'Circumstance'), detto, tok('tutto', 'Object')] };
    const possession = { sentence: 'Ha un libro.', words: [ha, tok('un', 'Article'), tok('libro', 'Object')] };
    const compoundEssere = { sentence: 'Il treno è partito.', words: [tok('Il', 'Article'), tok('treno', 'Subject'), eAux, partito] };
    const compoundIrregularEssere = { sentence: 'Siamo subito scesi.', words: [siamo, tok('subito', 'Circumstance'), scesi] };
    const copulaAdjective = { sentence: 'La porta è aperta.', words: [tok('La', 'Article'), tok('porta', 'Subject'), eAux,
      { ...tok('aperta', 'Predicate', 'aperto'), label: 'Adjective', translation: 'открыта' }] };
    const result = validateGeneratedSentences([compoundAvere, possession, compoundEssere, compoundIrregularEssere, copulaAdjective], 'it', 'Italiano', []);
    assert.deepEqual(result.errors, []);
    assert.equal(result.sentences[0].words[0].translation, 'вспом. гл.');
    assert.equal(result.sentences[1].words[0].translation, 'имеет');
    assert.equal(result.sentences[2].words[2].translation, 'вспом. гл.');
    assert.equal(result.sentences[3].words[0].translation, 'вспом. гл.');
    assert.equal(result.sentences[4].words[2].translation, 'есть');
  });
  it('accepts Italian homographic object pronouns but rejects their misannotation as articles', () => {
    for (const [pronoun, verb] of [['Lo', 'leggo'], ['La', 'vedo'], ['Gli', 'parlo'], ['Le', 'scrivo']]) {
      const words = [{ ...tok(pronoun, 'Object'), label: 'Pronoun' }, { ...tok(verb, 'Predicate'), label: 'Verb' }];
      const card = { sentence: `${pronoun} ${verb}.`, words };
      assert.equal(validateGeneratedSentences([card], 'it', 'Italiano', []).sentences.length, 1);
      for (const label of ['Pronoun', 'Article']) {
        const bad = { ...card, words: [{ ...words[0], role: 'Article', label }, words[1]] };
        assert.equal(validateGeneratedSentences([bad], 'it', 'Italiano', []).sentences.length, 0);
      }
    }
    const words = [tok('È', 'Predicate'), tok('un', 'Article'), tok('medico', 'Predicate')];
    assert.equal(validateGeneratedSentences([{ sentence: 'È un medico.', words }], 'it', 'Italiano', []).sentences.length, 1);
  });
  it('uses grammatical glosses for English articles and auxiliary verbs', () => {
    const sentence = 'Does the child read a book?';
    const words = [tok('Does', 'Predicate', 'do'), tok('the', 'Article'), tok('child', 'Subject'),
      tok('read', 'Predicate'), tok('a', 'Article'), tok('book', 'Object')];
    words[0].translation = 'делает';
    words[0].label = 'Verb';
    words[3].label = 'Verb';
    words[1].translation = 'этот';
    words[4].translation = 'один';
    const result = validateGeneratedSentences([{ taskId: 'task-1', sentence, words,
      literalTranslation: 'Читает ли ребёнок книгу?', review: { natural: true, taskFit: true, analysisReliable: true },
    }], 'en', 'English', [], { tasks: [{ ...planSentenceBatch(1)[0], focus: 'question' }], drafts: [{ taskId: 'task-1', sentence }] });
    assert.deepEqual(result.sentences[0].words.filter(word => ['Does', 'the', 'a'].includes(word.text))
      .map(word => word.translation), ['вспом. гл.', 'опред.', 'неопред.']);
    assert.equal(formatTokenTranslation({ text: 'è', role: 'Predicate', translation: 'вспомогательный глагол' }), 'вспом. гл.');
    assert.equal(formatTokenTranslation({ text: 'will', role: 'Predicate', translation: 'вспом. глагол будущего времени' }), 'вспом. гл.');
    assert.equal(formatTokenTranslation({ text: 'ricordò', role: 'Predicate', translation: 'вспомнил' }), 'вспомнил');
    const itSentence = 'Il fuoco brucia una legna.';
    const itWords = [
      { ...tok('Il', 'Article'), translation: 'соотв. неперев. артикль' },
      tok('fuoco', 'Subject'),
      tok('brucia', 'Predicate'),
      { ...tok('una', 'Article'), translation: 'соотв. неперев. артикль' },
      tok('legna', 'Object'),
    ];
    const itResult = validateGeneratedSentences([{ taskId: 'task-1', sentence: itSentence, words: itWords,
      literalTranslation: 'Огонь сжигает дрова.', review: { natural: true, taskFit: true, analysisReliable: true },
    }], 'it', 'Italiano', [], { tasks: planSentenceBatch(1), drafts: [{ taskId: 'task-1', sentence: itSentence }] });
    assert.deepEqual(itResult.sentences[0].words.filter(word => ['Il', 'una'].includes(word.text))
      .map(word => word.translation), ['опред.', 'неопред.']);
  });
  it('rejects Kazakh question translation with sentence-final «ли» and isolated negative participle gloss', () => {
    const question = 'Қыз кітап оқыды ма?';
    const questionWords = [tok('Қыз', 'Subject'), tok('кітап', 'Object'), tok('оқыды', 'Predicate', 'оқу'), tok('ма', 'Particle')];
    const questionTask = [{ ...planSentenceBatch(1)[0], focus: 'question' as const }];
    const context = { tasks: questionTask, drafts: [{ taskId: 'task-1', sentence: question }] };
    const card = { taskId: 'task-1', sentence: question, words: questionWords,
      review: { natural: true, taskFit: true, analysisReliable: true } };
    assert.equal(validateGeneratedSentences([{ ...card, literalTranslation: 'Девочка книгу читала ли?' }],
      'kz', 'Қазақша', [], context).sentences.length, 0);
    assert.equal(validateGeneratedSentences([{ ...card, literalTranslation: 'Читала ли девочка книгу?' }],
      'kz', 'Қазақша', [], context).sentences.length, 1);
    const negative = 'Қыз ұйықтаған жоқ.';
    const negativeWords = [tok('Қыз', 'Subject'), { ...tok('ұйықтаған', 'Predicate', 'ұйықтау'), translation: 'спавшая' }, tok('жоқ', 'Predicate')];
    assert.equal(validateGeneratedSentences([{ taskId: 'task-1', sentence: negative, words: negativeWords,
      literalTranslation: 'Девочка не спала.', review: { natural: true, taskFit: true, analysisReliable: true },
    }], 'kz', 'Қазақша', [], { tasks: planSentenceBatch(1), drafts: [{ taskId: 'task-1', sentence: negative }] }).sentences.length, 0);
  });
  it('rejects missing predicates in clauses and incomplete/gapped clause IDs', () => {
    for (const clauseIndex of [1, -1, 0.5, undefined]) {
      assert.equal(validate([{ ...train, words: train.words.map((word, i) => i === 1 ? { ...word, clauseIndex } : word) }]).sentences.length, 0);
    }
  });
  it('corrects a clause linker assigned to the preceding clause before saving', () => {
    const words = [tok('Birds', 'Subject'), tok('sing', 'Predicate'), tok('and', 'Conjunction'),
      { ...tok('bees', 'Subject'), clauseIndex: 1 }, { ...tok('buzz', 'Predicate'), clauseIndex: 1 }];
    const result = validate([{ sentence: 'Birds sing and bees buzz.', words }]);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.sentences[0].words.map(word => word.clauseIndex), [0, 0, 1, 1, 1]);
  });
  it('requires independent review, unchanged draft, literal translation and requested lemma', () => {
    const context = { tasks: planSentenceBatch(1), drafts: [{ taskId: 'task-1', sentence: train.sentence }], requiredWord: 'stop' };
    const check = (data: unknown) => validateGeneratedSentences([data], 'en', 'English', [], context);
    assert.equal(check(reviewedTrain()).sentences.length, 1);
    for (const change of [{ review: { natural: false, taskFit: true, analysisReliable: true } }, { taskId: 'unknown' },
      { literalTranslation: '' }, { sentence: 'The train stopped!' }, { words: train.words.map(word => ({ ...word, dictionary_form: 'wrong' })) }]) {
      assert.equal(check({ ...reviewedTrain(), ...change }).sentences.length, 0);
    }
  });
});
