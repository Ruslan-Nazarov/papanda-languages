const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openTrainer, openDetails } = require('./smoke-navigation.cjs');

const id = name => `[data-testid="${name}"]`;
const aria = label => `[aria-label="${label}"]`;
const modal = id('word-form-modal');
const popover = id('grammar-term-popover');
const active = id('word-study-active');
const section = name => id(`word-study-section-${name}`);
const card = (sentence, tokens, language = 'Қазақша') => ({
  id: 'c1-' + sentence, language, source: 'generated', createdAt: Date.now() + 60000, sentence,
  words: tokens.map(([text, dictionary_form, role, translation, label]) => ({
    text, dictionary_form, role, label: label || role, translation, is_in_my_dict: false, clauseIndex: 0,
  })),
});
const noun = card('Балалар кітаптарымызды сөреге салды.', [
  ['Балалар', 'бала', 'Subject', 'дети'], ['кітаптарымызды', 'кітап', 'Object', 'наши книги'],
  ['сөреге', 'сөре', 'Circumstance', 'на полку'], ['салды.', 'салу', 'Predicate', 'положили'],
]);
noun.syntaxLinks = [{ head: [3], dependent: [1], kind: 'object', question: 'Что положили?', evidence: 'Книги — объект действия.', status: 'authored' }];
const ambiguous = card('Ол бұрын барған.', [
  ['Ол', 'ол', 'Subject', 'он'], ['бұрын', 'бұрын', 'Circumstance', 'раньше'],
  ['барған.', 'бару', 'Other', 'ходил'],
]);
const present = card('Ол кітап оқып отыр.', [
  ['Ол', 'ол', 'Subject', 'он'], ['кітап', 'кітап', 'Object', 'книгу'],
  ['оқып', 'оқу', 'Predicate', 'читает', 'Verb'], ['отыр.', 'отыру', 'Predicate', '', 'Auxiliary'],
]);

module.exports = async function smokeC1(page, { discussions }) {
  const folder = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || '.tmp-export/c1-screens');
  fs.mkdirSync(folder, { recursive: true });
  const resize = (width, height = 844) => page.setViewport({ width, height, hasTouch: true, isMobile: true });
  const shot = async name => {
    await page.evaluate(async (popover, modal) => {
      let element = document.querySelector(popover) || document.querySelector(modal);
      const animations = [];
      while (element) {
        animations.push(...element.getAnimations().filter(animation =>
          Number.isFinite(animation.effect?.getComputedTiming().endTime)));
        element = element.parentElement;
      }
      await Promise.allSettled(animations.map(animation => animation.finished));
    }, popover, modal);
    await page.screenshot({ path: path.join(folder, name + '.png') });
    console.log('Captured', name);
  };
  const text = selector => page.$eval(selector, element => element.innerText);
  const button = async (title, scope = modal) => {
    await page.waitForFunction((scope, title) => [...document.querySelectorAll(scope + ' [role="button"]')]
      .some(button => button.textContent === title && button.getBoundingClientRect().height > 0), {}, scope, title);
    const handle = await page.evaluateHandle((scope, title) =>
      [...document.querySelectorAll(scope + ' [role="button"]')].find(button => button.textContent === title), scope, title);
    await handle.asElement().click();
    await handle.dispose();
  };
  const seed = async (sentence, language = 'kz', history = [], count = 5) => {
    const setup = await page.evaluateOnNewDocument((sentence, language, history, count) => {
      localStorage.setItem('papanda-storage', JSON.stringify({ version: 0, state: {
        userWordProgress: {}, generatedSentences: sentence ? [sentence] : [],
        activeLanguages: [language], sentenceAnalyses: history, sentenceWorkoutCount: count,
      } }));
    }, sentence, language, history, count);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.removeScriptToEvaluateOnNewDocument(setup.identifier);
    await openTrainer(page);
    if (sentence) await page.waitForFunction((selector, expected) => document.querySelector(selector)?.textContent === expected,
      {}, id('trainer-sentence-text'), sentence.sentence);
  };
  const openWord = async index => {
    const selector = id(`trainer-block-${index}`);
    await page.waitForSelector(selector);
    const label = await page.$eval(selector, element => element.getAttribute('aria-label'));
    if (label.startsWith('Раскрыть')) {
      await page.tap(selector);
      await page.waitForSelector(selector + '[aria-label^="Объяснить"]');
    }
    await page.tap(selector);
    await page.waitForSelector(modal, { visible: true });
  };
  const select = async name => {
    await page.click(section(name));
    await page.waitForSelector(active);
    assert.equal((await page.$$(active)).length, 1);
  };
  const close = async () => {
    await button('Закрыть');
    await page.waitForSelector(modal, { hidden: true });
  };
  const term = async (title, scope = modal) => {
    await page.click(scope + ' ' + aria('Термин: ' + title));
    await page.waitForSelector(popover, { visible: true });
  };
  const shape = selector => page.$eval(selector, element => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return [left, top, width, height];
  });
  const checkSurface = async value => {
    await page.waitForFunction((selector, value) => document.querySelector(selector)?.textContent === value,
      {}, id('word-synthesis-surface'), value);
  };
  const responsePending = async count => {
    for (let i = 0; i < 50 && discussions.length < count; i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(discussions.length, count);
  };

  await resize(390);
  await seed(noun);
  await openWord(1);
  assert.match(await text(modal), /Что положили/);
  assert.equal(await text(id('grammar-word')), 'кітаптарымызды');
  await shot('01-word-context');
  const recorded = () => page.evaluate(() => JSON.parse(localStorage.getItem('papanda-storage')).state.sentenceAnalyses.length);
  const established = await recorded();
  await select('discussion');
  const matrix = id('word-study-header');
  const bounds = await shape(matrix);
  await page.type(id('word-study-question'), 'Почему здесь винительный падеж?');
  await shot('02-question-draft');
  await select('formation');
  assert.deepEqual(await shape(matrix), bounds);
  for (const [i, value] of ['кітап', 'кітаптар', 'кітаптарымыз', 'кітаптарымызды'].entries()) {
    await checkSurface(value);
    assert.deepEqual(await shape(matrix), bounds);
    await shot(`0${i + 3}-formation-${i + 1}`);
    if (i !== 3) await button('Далее');
  }
  await button('Назад');
  await checkSurface('кітаптарымыз');
  const slider = await page.waitForSelector(id('word-synthesis-slider'));
  const rect = await slider.boundingBox();
  await page.touchscreen.tap(Math.round(rect.x + 0.97 * rect.width), Math.round(rect.y + rect.height / 2));
  await checkSurface('кітаптарымызды');
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await checkSurface('кітаптарымыз');
  await page.keyboard.press('End');
  await checkSurface('кітаптарымызды');
  await button('Повторить с основы');
  await checkSurface('кітап');
  await select('discussion');
  assert.match(await page.$eval(id('word-study-question'), input => input.value), /винительный падеж/);
  await button('Отправить вопрос');
  await responsePending(1);
  await discussions[0].respond('«Кітаптарымызды» — дополнение. Здесь употреблён винительный падеж.');
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText.includes('Здесь употреблён'), {}, active);
  await shot('07-discussion-reply');
  await select('compare');
  assert.deepEqual(await shape(matrix), bounds);
  await button('Единственное');
  await page.waitForSelector(id('word-study-comparison'));
  await shot('08-compare');
  await select('examples');
  await shot('09-examples');
  await select('sources');
  await shot('10-sources');
  await select('rules');
  await button('Все варианты');
  await shot('11-rules-variants');
  await page.click(id('grammar-morpheme-0-3'));
  await page.waitForSelector(id('grammar-detail'));
  await shot('12-segment');
  await page.click(id('grammar-detail-close'));
  await page.waitForSelector(id('grammar-detail'), { hidden: true });
  await page.waitForFunction((rules, active) =>
    Boolean(document.querySelector(rules)?.compareDocumentPosition(document.querySelector(active)) & Node.DOCUMENT_POSITION_FOLLOWING),
  {}, section('rules'), active);
  await select('formation');
  await checkSurface('кітап');
  await close();
  assert.equal(await recorded(), established);
  assert.ok(await page.$(id('trainer-block-1') + '[aria-label^="Объяснить"]'));
  await page.click(id('trainer-block-1') + ' [aria-label^="Термин: Дополнение"]');
  await page.waitForSelector(popover, { visible: true });
  assert.equal(await page.$(modal), null);
  await button('Закрыть определение', popover);
  assert.equal(await recorded(), established);

  await seed(present);
  await openWord(2);
  await select('discussion');
  await term('Собственно-настоящее время', active);
  assert.match(await text(popover), /деепричастием/);
  await shot('13-definition');
  await term('деепричастием', popover);
  await shot('14-nested-definition');
  await button('Назад к термину', popover);
  assert.match(await text(popover), /Собственно-настоящее/);
  await button('Закрыть определение', popover);
  assert.equal(discussions.length, 1, 'Definitions and sections do not dispatch questions');
  await close();

  await seed(ambiguous);
  await openWord(2);
  const option = i => id(`word-study-reading-${i}`);
  await page.waitForSelector(option(1));
  await page.click(option(1));
  await shot('15-alternative-reading');
  const help = id('word-study-readings') + ' [aria-label^="Определение:"]';
  if (await page.$(help)) {
    await page.click(help);
    await page.waitForSelector(popover, { visible: true });
    await shot('15a-reading-definition');
    await button('Закрыть определение', popover);
  }
  await select('discussion');
  await page.type(id('word-study-question'), 'Первый вопрос по выбранному чтению');
  await button('Отправить вопрос');
  await responsePending(2);
  const selected = discussions[1].input.context.evidence.selected;
  assert.equal(selected.index, 2);
  await page.click(option(0));
  assert.equal(await page.$eval(id('word-study-question'), input => input.value), '');
  await discussions[1].respond('Этот ответ устарел.').catch(() => {});
  await page.type(id('word-study-question'), 'Вопрос по другому чтению');
  await button('Отправить вопрос');
  await responsePending(3);
  assert.notEqual(discussions[2].input.context.evidence.selected.readingId, selected.readingId);
  await discussions[2].respond('Ответ относится к текущему чтению.');
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText.includes('текущему чтению'), {}, active);
  assert.doesNotMatch(await text(active), /ответ устарел/);
  await close();
  await openWord(2);
  await select('discussion');
  assert.match(await text(active), /текущему чтению/);
  await close();
  assert.match(await text(id('trainer-block-2')), /Другое/);
  assert.equal(await page.$(id('trainer-block-2') + ' ' + aria('Термин: Другое')), null);

  await resize(320, 740);
  await seed(card('Менің кітабым осында.', [
    ['Менің', 'мен', 'Attribute_Subject', 'мой'], ['кітабым', 'кітап', 'Subject', 'моя книга'],
    ['осында.', 'осында', 'Circumstance', 'здесь'],
  ]));
  await openWord(1);
  await select('formation');
  await checkSurface('кітап');
  await button('Далее');
  await checkSurface('кітабым');
  await shot('16-stem-alternation-320');
  await close();
  await seed(noun);
  await openWord(1);
  await page.evaluate(selector => {
    for (const element of document.querySelectorAll(selector + ' div,' + selector + ' span')) {
      if (![...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE)) continue;
      const style = getComputedStyle(element);
      element.style.fontSize = parseFloat(style.fontSize) * 1.5 + 'px';
      if (style.lineHeight !== 'normal') element.style.lineHeight = parseFloat(style.lineHeight) * 1.5 + 'px';
    }
  }, modal);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const dialogBounds = await shape(modal);
  assert.ok(dialogBounds[0] >= 0 && dialogBounds[0] + dialogBounds[2] <= 320);
  await shot('17-long-word-320-large');
  await close();

  const history = [{ id: 'terms-c1', language: 'Қазақша', sentence: present.sentence,
    createdAt: new Date().toISOString(), labels: [{ label: 'converb', count: 1, examples: ['оқып'] }] }];
  await seed(noun, 'kz', history);
  await openDetails(page, 'sentences');
  await page.waitForSelector(id('sentence-statistics'));
  const statistics = id('sentence-statistics');
  const toggle = await page.$(statistics + ' ' + aria('Разбор предложений, развернуть'));
  if (toggle) await toggle.click();
  const statTerm = statistics + ' ' + aria('Термин: Деепричастие');
  await page.waitForSelector(statTerm, { visible: true });
  await page.click(statTerm);
  await page.waitForSelector(popover, { visible: true });
  await shot('18-statistics-term');
  await button('Закрыть определение', popover);
  assert.equal(discussions.length, 3);

  await seed(null, 'kz', [], 100);
  await page.waitForSelector(id('trainer-block-0'));
  const source = id('trainer-sentence-text');
  const targets = new Map([['particle', /\s(?:ма|ме|ба|бе|па|пе)\?$/u], ['conjunction', /(?:^|\s)бірақ(?:\s|$)/u]]);
  for (let i = 0; targets.size && i < 99; i++) {
    const current = await text(source);
    for (const [name, pattern] of targets) {
      if (!pattern.test(current)) continue;
      const pieces = current.split(/\s+/u);
      const index = name === 'particle' ? pieces.length - 1 : pieces.indexOf('бірақ');
      await openWord(index);
      await page.waitForSelector(id('kazakh-morpheme-matrix'));
      assert.equal((await text(id('grammar-word'))).replace(/[?!.,]+$/u, ''), pieces[index].replace(/[?!.,]+$/u, ''));
      assert.doesNotMatch(await text(id('kazakh-morpheme-matrix')), /[∅Ø]/u);
      await shot(`19-${name}-seed`);
      await close();
      targets.delete(name);
    }
    if (!targets.size) break;
    await page.click(id('trainer-next'));
    await page.waitForFunction((selector, current) => document.querySelector(selector)?.textContent !== current, {}, source, current);
  }
  assert.equal(targets.size, 0, 'A particle and an invariable conjunction must render their actual seed overlay');
  console.log('PASS: UI-01C1 fixed matrix, single active section, local definitions, synthesis, reading isolation and discussion.');
};
