import './setup';
import { it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { bookChapters, bookLanguages, bookLanguageCode, chaptersForLanguage, bookTopics, bookSnippet,
  getBookChapter, isBookLocation, bookURL, parseBookURL, selectBookPassages, bookContextPrompt } from '../src/services/bookService';
import { buildSentenceAnnotationPrompt } from '../src/services/sentencePrompts';
import { explainSentenceWithAI } from '../src/services/aiService';
import { aiHubPrompt, aiHubReply, clearTestAiHub, configureTestAiHub } from './aiHubMock';
import type { Token } from '../src/models/types';

const tokens: Token[] = [
  { text: 'She', label: 'местоимение', role: 'Subject', translation: 'она', is_in_my_dict: false },
  { text: 'did', label: 'вспомогательный глагол', role: 'Predicate', translation: 'прошедшее время', is_in_my_dict: false },
  { text: 'not', label: 'частица', role: 'Predicate', translation: 'не', is_in_my_dict: false },
  { text: 'come', label: 'глагол', role: 'Predicate', translation: 'пришла', is_in_my_dict: false },
];
it('book freshness checking accepts Windows checkouts but rejects changed content', () => {
  const script = path.resolve('scripts/build-book.cjs');
  const source = fs.readFileSync(script, 'utf8');
  const requireFromScript = createRequire(script);
  const run = (corrupt: boolean) => vm.runInNewContext(source, {
    __dirname: path.dirname(script), Buffer, console: { log() {} }, process: { argv: ['node', script, '--check'] },
    require: (name: string) => name === 'node:fs' ? { ...fs, readFileSync: (file: string, encoding: BufferEncoding) => {
      const text = fs.readFileSync(file, encoding);
      return file.endsWith('book.generated.json') ? text.replace(/\r?\n/g, '\r\n') + (corrupt ? 'changed' : '') : text;
    } } : requireFromScript(name),
  });
  assert.doesNotThrow(() => run(false));
  assert.throws(() => run(true), /Book data is stale/);
});
it('includes all 66 source documents, all seven languages, the scheme and introduction without changing source files', () => {
  assert.equal(bookChapters.length, 66);
  assert.equal(new Set(bookChapters.map(c => c.id)).size, 66);
  for (const language of ['en', 'de', 'it', 'fr', 'es', 'kz', 'scheme']) assert.equal(chaptersForLanguage(language).length, 8);
  assert.equal(chaptersForLanguage('ru').length, 9);
  for (const chapter of bookChapters) {
    const source = fs.readFileSync(path.join(process.cwd(), chapter.sourcePath), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(crypto.createHash('sha256').update(source).digest('hex'), chapter.sourceHash);
    assert.ok(chapter.blocks.length > 0);
    assert.equal(new Set(chapter.blocks.map(b => b.id)).size, chapter.blocks.length);
    for (const block of chapter.blocks) {
      assert.ok(block.text.trim(), block.id);
      assert.ok(isBookLocation({ chapterId: chapter.id, blockId: block.id }));
      assert.doesNotMatch(block.text, /<\/?(?:table|td|tr|th|colgroup|col|p|span|strong)\b/i);
      if (block.kind === 'table') for (const row of block.rows) for (const cell of row) {
        assert.ok(cell.colSpan >= 1 && cell.rowSpan >= 1);
        assert.doesNotMatch(cell.markdown, /<\/?[a-z][^>]*>/i);
      }
    }
  }
  const htmlSourceTables = bookChapters.reduce((n, c) => n + (fs.readFileSync(c.sourcePath, 'utf8').match(/<table\b/gi) || []).length, 0);
  const generatedTables = bookChapters.flatMap(c => c.blocks).filter(b => b.kind === 'table');
  assert.ok(generatedTables.length >= htmlSourceTables);
  assert.ok(generatedTables.some(b => b.rows.some(row => row.some(c => c.colSpan > 1))));
  assert.ok(getBookChapter('method-0')!.blocks.filter(b => b.kind === 'heading').length > 5);
  assert.ok(bookChapters.every(c => c.blocks.every(b => !b.text.includes('окончаниеслабая') && !b.text.includes('родапишется') && !b.text.includes('наоснове'))));
});
it('resolves application language labels and uses an explicitly identified fallback for Latin', () => {
  for (const [label, code] of [['English','en'], ['Deutsch','de'], ['Italiano','it'], ['Français','fr'], ['Español','es'], ['Қазақша','kz'], ['Русский','ru']]) {
    assert.equal(bookLanguageCode(label), code);
    assert.ok(chaptersForLanguage(label).every(c => c.language === code));
    assert.equal(bookTopics(label, 'Predicate')[0].number, 2);
  }
  assert.ok(chaptersForLanguage('Latin').every(c => c.language === 'scheme'));
  assert.match(bookContextPrompt('la', 'Puer legit.'), /отдельной главы нет/);
  assert.equal(bookLanguages.length, 9);
});
it('keeps sourced Kazakh study notes addressable and distinct from author passages', () => {
  for (const chapter of chaptersForLanguage('kz')) {
    const notes = chapter.blocks.filter(block => block.kind === 'ai-note');
    assert.ok(notes.length > 0, chapter.id);
    const markedParagraphs = fs.readFileSync(chapter.sourcePath, 'utf8').match(/^\{\*\*Дополнение ИИ\./gmu) || [];
    assert.equal(notes.length, markedParagraphs.length, chapter.id);
    for (const note of notes) {
      assert.match(note.markdown, /^\{\*\*Дополнение ИИ\.\*\* .*\]\(https:\/\/[^)]+\)\.\}$/u);
      assert.match(note.text, /^\{Дополнение ИИ\..*\}$/u);
      assert.deepEqual(parseBookURL(bookURL({ chapterId: chapter.id, blockId: note.id })), {
        chapterId: chapter.id, blockId: note.id,
      });
    }
  }
  const passages = selectBookPassages('kz', 'Ол ертең кітап оқиды.');
  assert.ok(passages.some(passage => passage.chapterId.startsWith('kz-')));
  assert.ok(passages.every(passage => !passage.text.startsWith('{Дополнение ИИ.')));
});
it('shows a compact preview of a book passage', () => {
  assert.equal(bookSnippet('Начальная\nформа глагола', 15), 'Начальная форма…');
  assert.equal(bookSnippet('Начальная\nформа глагола', 30), 'Начальная форма глагола');
});
it('selects actual passages only in the requested language within a bounded prompt, including the applicable negative rule', () => {
  for (const code of ['en','de','it','fr','es','ru','kz','la']) {
    const passages = selectBookPassages(code, 'She did not come.', tokens);
    assert.ok(passages.length >= 1);
    if (code === 'la') assert.equal(passages.length, 1);
    assert.ok(passages.reduce((n, p) => n + p.text.length, 0) <= 11000);
    assert.ok(passages.every(p => isBookLocation(p)));
    assert.ok(passages.every(p => p.chapterId.startsWith((code === 'la' ? 'scheme' : code) + '-') || p.chapterId === 'method-0'));
    assert.equal(new Set(passages.map(p => p.blockId)).size, passages.length);
  }
  const passages = selectBookPassages('en', 'She did not come.', tokens);
  assert.ok(passages.some(p => p.text.includes('did') && p.text.includes('начальн')));
  assert.ok(passages.every(p => !p.title.includes('Условные и сослагательные')));
  assert.ok(selectBookPassages('en', 'Hi.', [], 20).reduce((n,p) => n + p.text.length,0) <= 20);
  const prompt = buildSentenceAnnotationPrompt('kz', [{ id:'task-1', focus:'core', goal:'Найти основу' }], [{ taskId:'task-1', sentence:'Бала оқиды.' }]);
  assert.ok(prompt.startsWith('REVIEW_AND_ANNOTATE'));
  assert.match(prompt, /Проверенные грамматические сведения/);
  assert.doesNotMatch(prompt, /BOOK_SOURCE_CONTEXT|book:\/\//);
});
it('does not retrieve rules from incidental words in token labels', () => {
  const sentence = 'Xyzzy.';
  const plain: Token = { text: 'Xyzzy', label: '', role: 'Other', translation: '', is_in_my_dict: false };
  const noisy = { ...plain, label: 'дополнение обстоятельство подлежащее did come' };
  assert.deepEqual(selectBookPassages('en', sentence, [noisy]), selectBookPassages('en', sentence, [plain]));
  assert.deepEqual(selectBookPassages('en', sentence, [noisy]).map(p => p.chapterId), ['method-0']);
});
it('bounds repeated evidence and names the language and section without doubled chapter titles', () => {
  const passages = selectBookPassages('kz', 'Олар кеше жұмыс істеді ме?', [
    { text: 'Олар', label: 'местоимение', role: 'Subject', translation: 'они', is_in_my_dict: false },
    { text: 'кеше', label: 'наречие', role: 'Circumstance', translation: 'вчера', is_in_my_dict: false },
    { text: 'жұмыс істеді', label: 'глагол', role: 'Predicate', translation: 'работали', is_in_my_dict: false },
  ]);
  assert.ok(passages.length <= 5);
  const counts = new Map<string, number>();
  for (const passage of passages.filter(p => p.chapterId !== 'method-0')) {
    counts.set(passage.title, (counts.get(passage.title) || 0) + 1);
    assert.ok(passage.title.startsWith(bookLanguages.find(l => l.code === 'kz')!.title + ' · '));
    const chapter = getBookChapter(passage.chapterId)!;
    assert.ok(!passage.title.includes(`${chapter.title} · ${chapter.title}`));
  }
  assert.ok([...counts.values()].every(count => count <= 2));
  assert.ok(passages.some(p => p.title.includes('Вопросительное') && /ма \/|ме/.test(p.text)));
});
it('grounds Kazakh questions only in Kazakh rules and the common method', () => {
  for (const language of ['kz', 'kk', 'Қазақша', 'казахский']) {
    const passages = selectBookPassages(language, 'Олар кеше жұмыс істеді ме?');
    assert.ok(passages.some(p => p.chapterId === 'kz-1' && p.title.includes('Вопросительное')));
    assert.ok(passages.some(p => /ма \/|ме|вопросительным словом/.test(p.text)));
    assert.ok(passages.every(p => p.chapterId.startsWith('kz-') || p.chapterId === 'method-0'));
    assert.ok(passages.every(p => !p.title.includes('отрицанием')));
    assert.ok(passages.length <= 7);
  }
});
it('does not supply question or negative sections for affirmative sentences', () => {
  for (const [language, sentence] of [['kz', 'Бала кітап оқиды.'], ['en', 'She does read.'], ['en', 'She did come.']]) {
    const passages = selectBookPassages(language, sentence);
    assert.ok(passages.every(p => !/Вопросительное|отрицанием/.test(p.title)), JSON.stringify(passages));
    assert.ok(passages.every(p => !/-[4-8]$/.test(p.chapterId)), 'Do not automatically include every chapter when tokens are absent');
  }
});
it('keeps negative and question evidence separate, including Kazakh negative suffixes', () => {
  const negative = selectBookPassages('kz', 'Ол мәтінді аудармады.', [{
    text: 'аудармады', role: 'Predicate', label: 'глагол', parts: ['аудар', 'ма', 'ды'], translation: 'не перевёл', is_in_my_dict: false,
  }]);
  assert.ok(negative.some(p => p.title.includes('отрицанием')));
  assert.ok(negative.every(p => !p.title.includes('Вопросительное')));
  const question = selectBookPassages('en', 'Does she read?');
  assert.ok(question.some(p => p.title.includes('Вопросительное')));
  assert.ok(question.every(p => !p.title.includes('отрицанием')));
  assert.ok(selectBookPassages('la', 'Puer legit?').every(p => p.chapterId === 'method-0'));
});
it('resolves exact book addresses and rejects fabricated addresses', () => {
  const passage = selectBookPassages('en', 'She did not come.', tokens)[0];
  assert.deepEqual(parseBookURL(bookURL(passage)), { chapterId: passage.chapterId, blockId: passage.blockId });
  for (const url of ['book://en-999/fake', 'book://en-1/fake', 'https://example.com', 'book://../x']) assert.equal(parseBookURL(url), undefined);
  assert.equal(isBookLocation({ chapterId: 'en-1', blockId: 123 }), false);
});
const originalFetch = globalThis.fetch;
afterEach(async () => { globalThis.fetch = originalFetch; await clearTestAiHub(); });
it('passes verified grammar objects to the Kazakh explanation model', async () => {
  configureTestAiHub();
  let prompt = '';
  globalThis.fetch = async (_, init) => {
    prompt = aiHubPrompt(init);
    return aiHubReply('Частица «ме» превращает высказывание в вопрос.');
  };
  await explainSentenceWithAI('Олар кеше жұмыс істеді ме?', 'Қазақша', 'Они вчера работали?');
  assert.match(prompt, /Проверенные грамматические сведения/);
  assert.match(prompt, /Прошедшее время и лицо/);
  assert.match(prompt, /эвристика, только для сравнения/);
  assert.doesNotMatch(prompt, /BOOK_SOURCE_CONTEXT|book:\/\//);
});
it('does not send book excerpts and strips a legacy citation without losing the explanation', async () => {
  configureTestAiHub();
  const requests: string[] = [];
  globalThis.fetch = async (_, init) => {
    requests.push(aiHubPrompt(init));
    return aiHubReply('**Основа предложения**: сказуемое did not come. [Правило](book://en-999/fake)');
  };
  const text = await explainSentenceWithAI('She did not come.', 'English', 'Она не пришла.', tokens);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(requests[0], /BOOK_SOURCE_CONTEXT|book:\/\//);
  assert.match(requests[0], /одинаковая роль Predicate/);
  assert.equal(text, '**Основа предложения**: сказуемое did not come.');
});
it('strips inline book links from the Kazakh summary while preserving punctuation', async () => {
  const sentence = 'Асан дүкеннен жаңа дәптер сатып алды.';
  const words: Token[] = ['сатып', 'алды'].map(text => ({ text, label: 'глагол', role: 'Predicate', translation: 'купил', is_in_my_dict: false }));
  const passage = selectBookPassages('kz', sentence, words).find(p => p.chapterId === 'kz-2');
  assert.ok(passage);
  const link = `[${passage.title}](${bookURL(passage)})`;
  configureTestAiHub();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return aiHubReply(`Суффикс **-ды** показывает прошедшее время ${link}. **Асан** — подлежащее.`);
  };
  const result = await explainSentenceWithAI(sentence, 'Қазақша', 'Асан купил в магазине новую тетрадь.', words, undefined, 'summary');
  assert.equal(result, 'Суффикс **-ды** показывает прошедшее время. **Асан** — подлежащее.');
  assert.equal(calls, 1);
});
