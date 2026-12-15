// UI-01D1: semantic word-form constructor in the existing word card (T16–T18, T10/T11, T39).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openTrainer } = require('./smoke-navigation.cjs');

const id = name => `[data-testid="${name}"]`;
const modal = id('word-form-modal');
const inside = name => `${modal} ${id(name)}`;
// The thought bar is pinned above the scrolled results; both live in the active section of the card.
const thought = name => `${modal} ${id(name)}`;
const aria = label => `[aria-label="${label}"]`;
const card = (sentence, tokens) => ({
  id: 'd1-' + sentence, language: 'Қазақша', source: 'generated', createdAt: Date.now() + 60000, sentence,
  words: tokens.map(([text, dictionary_form, role, translation, label]) => ({
    text, dictionary_form, role, label, translation, is_in_my_dict: false, clauseIndex: 0,
  })),
});
const books = card('Балалар кітаптарымызды сөмкеге салды.', [['Балалар', 'бала', 'Subject', 'дети', 'Noun'],
  ['кітаптарымызды', 'кітап', 'Object', 'наши книги', 'Noun'], ['сөмкеге', 'сөмке', 'Adverbial', 'в сумку', 'Noun'],
  ['салды', 'салу', 'Predicate', 'положили', 'Verb']]);
const house = card('Ол үлкен үйде тұрады.', [['Ол', 'ол', 'Subject', 'он', 'Pronoun'], ['үлкен', 'үлкен', 'Attribute', 'большом', 'Adjective'],
  ['үйде', 'үй', 'Adverbial', 'в доме', 'Noun'], ['тұрады', 'тұру', 'Predicate', 'живёт', 'Verb']]);
const pen = card('Мен қаламды алдым.', [['Мен', 'мен', 'Subject', 'я', 'Pronoun'], ['қаламды', 'қалам', 'Object', 'ручку', 'Noun'],
  ['алдым', 'алу', 'Predicate', 'взял', 'Verb']]);

module.exports = async function smokeD1(page) {
  const folder = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || '.tmp-export/d1-screens');
  fs.mkdirSync(folder, { recursive: true });
  const viewport = (width, height) => page.setViewport({ width, height, hasTouch: true, isMobile: true });
  const click = async selector => {
    await page.waitForSelector(selector, { visible: true });
    await page.$eval(selector, element => element.scrollIntoView({ block: 'center' }));
    await page.click(selector);
  };
  const text = selector => page.$eval(selector, element => element.innerText);
  const button = async (title, scope = modal) => {
    const handle = await page.waitForFunction((selector, title) => [...document.querySelectorAll(selector + ' [role=button]')]
      .find(button => button.innerText === title && button.getBoundingClientRect().height > 0) || false, {}, scope, title);
    await handle.asElement().click();
    await handle.dispose();
  };
  const shot = async (name, anchor = 'word-thought-phrase') => {
    await page.waitForFunction(modal => {
      let element = document.querySelector(modal);
      if (!element) return false;
      while (element) {
        if (Number(getComputedStyle(element).opacity) < 0.999) return false;
        element = element.parentElement;
      }
      return true;
    }, {}, modal);
    await page.$eval(thought(anchor), element => element.scrollIntoView({ block: 'start' }));
    // Keep the anchor below the pinned thought bar.
    await page.evaluate((anchor, bar, scroll) => {
      const target = document.querySelector(anchor);
      const pinned = document.querySelector(bar);
      if (!pinned || pinned.contains(target)) return;
      const top = target.getBoundingClientRect().top;
      const bottom = pinned.getBoundingClientRect().bottom;
      if (top < bottom) document.querySelector(scroll).scrollTop -= bottom - top + 6;
    }, thought(anchor), thought('word-thought'), inside('word-study-scroll'));
    await page.screenshot({ path: path.join(folder, name + '.png') });
    console.log('Captured', name);
  };
  const seed = async sentence => {
    const handle = await page.evaluateOnNewDocument(sentence => localStorage.setItem('papanda-storage', JSON.stringify({
      version: 0, state: { userWordProgress: {}, generatedSentences: [sentence], activeLanguages: ['kz'], sentenceWorkoutCount: 5 },
    })), sentence);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.removeScriptToEvaluateOnNewDocument(handle.identifier);
    await openTrainer(page);
    await page.waitForFunction((selector, expected) => document.querySelector(selector)?.textContent === expected,
      {}, id('trainer-sentence-text'), sentence.sentence);
  };
  const reveal = async index => {
    const selector = id(`trainer-block-${index}`);
    await page.waitForSelector(selector);
    if ((await page.$eval(selector, element => element.getAttribute('aria-label'))).startsWith('Раскрыть')) {
      await page.click(selector);
      await page.waitForSelector(selector + '[aria-label^="Объяснить"]');
    }
    return selector;
  };
  const open = async index => {
    await page.click(await reveal(index));
    await page.waitForSelector(modal, { visible: true });
  };
  const compare = async () => {
    await click(inside('word-study-section-compare'));
    await page.waitForSelector(inside('word-thought'), { visible: true });
  };
  const close = async () => {
    await button('Закрыть');
    await page.waitForSelector(modal, { hidden: true });
  };
  const choose = async (slot, option) => {
    await click(thought(`word-thought-slot-${slot}`));
    await page.waitForSelector(thought('word-thought-selector'), { visible: true });
    assert.equal((await page.$$(thought('word-thought-selector'))).length, 1, 'Only one selector is open');
    await click(thought(`word-thought-option-${option}`));
    await page.waitForSelector(thought('word-thought-selector'), { hidden: true });
  };
  const phrase = async () => (await text(thought('word-thought-phrase'))).replace(/\s*▾/gu, '').replace(/\s+/gu, ' ').trim();
  const kazakh = () => text(thought('word-thought-kazakh'));
  const progress = () => page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('papanda-storage')).state.sentenceAnalyses ?? []));
  const noPageOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await viewport(390, 844);
  await seed(books);
  const before = await progress();
  await open(1);
  assert.equal(await text(inside('grammar-word')), 'кітаптарымызды');
  await compare();
  // T16: whole thought from the selected word and its sentence, unchanged source, direct comparison kept.
  assert.equal(await text(thought('word-thought-original')), 'кітаптарымызды');
  assert.equal(await phrase(), 'Они кладут наши книги');
  assert.equal(await kazakh(), 'Олар біздің кітаптарымызды салады.');
  assert.ok(!(await page.$(thought('word-thought-selector'))), 'No questionnaire: selectors are closed');
  // Acceptance fix 4: the source sentence and the experimental learning phrase are labelled apart.
  assert.match(await text(thought('word-thought-source')), /Исходное предложение · не меняется[\s\S]*Балалар кітаптарымызды сөмкеге салды\./u);
  assert.match(await text(thought('word-thought-learning')), /^Учебная фраза · эксперимент, не из текста/u);
  // Acceptance fix 3: the routine verification note is in the collapsed details, boundaries stay visible.
  assert.ok(!(await page.$(thought('word-thought-verification'))), 'Verification note is not in the main view');
  assert.ok(!(await page.$(thought('word-thought-status'))), 'No status line for a supported form');
  await shot('d1-01-initial-thought', 'word-thought-source');

  await choose('actor', 'i');
  assert.equal(await phrase(), 'Я кладу наши книги');
  assert.equal(await kazakh(), 'Мен біздің кітаптарымызды саламын.');
  await click(thought('word-thought-slot-possessor'));
  await shot('d1-02-possessor-selector');
  await click(thought('word-thought-slot-actor'));
  assert.equal((await page.$$(thought('word-thought-selector'))).length, 1, 'Opening another fragment closes the previous one');
  assert.match(await text(thought('word-thought-selector')), /Кто действует/u);
  await click(thought('word-thought-option-i'));
  await choose('possessor', 'my');
  assert.equal(await phrase(), 'Я кладу мои книги');
  assert.equal(await kazakh(), 'Мен кітаптарымды саламын.');
  assert.equal(await text(thought('word-thought-form')), 'кітаптарымды');
  await choose('count', 'one');
  assert.equal(await phrase(), 'Я кладу мою книгу');
  assert.equal(await kazakh(), 'Мен кітабымды саламын.');
  assert.match(await text(thought('word-thought-change-root')), /кітап → кітаб/u);
  // Acceptance fix 2: «Было — стало» keeps each form on one line at the normal font size.
  const oneLine = async () => assert.ok(await page.$$eval(thought('word-thought-comparison') + ' div[dir="auto"]', elements => {
    const forms = elements.filter(element => /[\u0400-\u04FF]{6,}/u.test(element.innerText));
    return forms.length === 2 && forms.every(element => element.getBoundingClientRect().height < parseFloat(getComputedStyle(element).lineHeight) * 1.5);
  }), 'No break inside a word');
  await oneLine();
  await shot('d1-03-one-object-alternation', 'word-thought-result');

  // T18: the relation chooses the form; the term opens independently of the selection.
  await choose('relation', 'look');
  assert.equal(await phrase(), 'Я смотрю на мою книгу');
  assert.equal(await kazakh(), 'Мен кітабыма қараймын.');
  const caseChange = await text(thought('word-thought-change-case'));
  assert.match(caseChange, /қарау/u);
  assert.match(caseChange, /-ды → -а/u);
  await shot('d1-04-relation-dative', 'word-thought-result');
  await click(thought('word-thought-change-case') + ' ' + aria('Термин: Дательно-направительный падеж'));
  await page.waitForSelector(inside('grammar-term-popover'), { visible: true });
  await button('Закрыть определение');
  assert.equal(await kazakh(), 'Мен кітабыма қараймын.', 'The selection survives the definition');
  await choose('relation', 'searchIn');
  assert.equal(await phrase(), 'Я ищу в моей книге');
  assert.equal(await kazakh(), 'Мен кітабымнан іздеймін.');
  assert.match(await text(thought('word-thought-alternative')), /кітабымда/u);
  await choose('relation', 'takeFrom');
  assert.equal(await kazakh(), 'Мен кітабымнан аламын.');

  // T17: actor and possessor are independent; he/she does not create a Kazakh gender.
  await choose('possessor', 'their');
  await choose('count', 'many');
  assert.equal(await phrase(), 'Я беру из их книг');
  assert.equal(await kazakh(), 'Мен олардың кітаптарынан аламын.');
  await choose('actor', 'she');
  await choose('possessor', 'self');
  const herOwn = await kazakh();
  assert.equal(await phrase(), 'Она берёт из своих книг');
  await choose('actor', 'he');
  assert.equal(await phrase(), 'Он берёт из своих книг');
  assert.equal(await kazakh(), herOwn);
  assert.equal(herOwn, 'Ол өз кітаптарынан алады.');
  await choose('actor', 'youPolite');
  assert.equal(await kazakh(), 'Сіз өз кітаптарыңыздан аласыз.');
  await oneLine();
  await shot('d1-05-polite-self', 'word-thought-result');
  // Acceptance fix 1: the thought stays reachable while the results are scrolled.
  await page.$eval(inside('word-study-scroll'), element => { element.scrollTop = element.scrollHeight; });
  await page.waitForFunction((scroll, bar) => {
    const area = document.querySelector(scroll).getBoundingClientRect();
    const box = document.querySelector(bar).getBoundingClientRect();
    return box.top >= area.top - 1 && box.bottom <= area.bottom && document.querySelector(scroll).scrollTop > 200;
  }, {}, inside('word-study-scroll'), thought('word-thought-phrase'));
  await page.screenshot({ path: path.join(folder, 'd1-09-pinned-thought.png') });
  console.log('Captured d1-09-pinned-thought');
  await choose('actor', 'they');
  assert.equal(await kazakh(), 'Олар өз кітаптарынан алады.', 'The pinned thought changes the result in place');
  await choose('actor', 'youPolite');
  await click(thought('word-thought-details-toggle'));
  assert.match(await text(thought('word-thought-verification')), /прочитана анализатором обратно/u);
  assert.match(await text(thought('word-thought-details')), /Реестр ограничений · Неподтверждённое управление глаголов/u);
  await page.$eval(thought('word-thought-details'), element => element.scrollIntoView({ block: 'end' }));
  await page.screenshot({ path: path.join(folder, 'd1-10-details.png') });
  console.log('Captured d1-10-details');
  await choose('actor', 'youPlural');
  await page.waitForSelector(thought('word-thought-limit'), { visible: true });
  assert.ok(!(await page.$(thought('word-thought-form'))), 'No invented form for an unsupported combination');
  assert.match(await text(thought('word-thought-status')), /Недостаточно знания/u);
  assert.match(await text(thought('word-thought-details')), /Нет притяжательных форм владельцев «сендер»/u);
  await shot('d1-06-limit-alternatives', 'word-thought-result');
  await button('Перейти: вы · вежливо');
  assert.equal(await kazakh(), 'Сіздер өз кітаптарыңыздан аласыздар.');

  // Matrix follows the form; direct comparison remains; reset restores the source state.
  await click(`${thought('word-thought-result')} ${id('grammar-morpheme-0-2')}`);
  await page.waitForSelector(thought('word-thought-cell'), { visible: true });
  assert.match(await text(thought('word-thought-cell')), /Принадлежность|притяжательн/iu);
  await button('Единственное');
  await page.waitForSelector(inside('word-study-comparison'), { visible: true });
  assert.match(await text(inside('word-study-comparison')), /кітаптарымызды → кітабымызды/u);
  await click(thought('word-thought-reset'));
  assert.equal(await phrase(), 'Они кладут наши книги');
  assert.equal(await kazakh(), 'Олар біздің кітаптарымызды салады.');
  await close();
  assert.equal(await progress(), before, 'Experiments do not record learning events');
  console.log('PASS T16/T17/T18: one-selector thought, independent actor/possessor/number/relation, engine forms, matrix, terms, limits, direct comparison and reset.');

  // Another lemma and context: the dwelling relation with a locative source.
  await seed(house);
  await open(2);
  await compare();
  assert.equal(await phrase(), 'Он живёт в чей? доме');
  await choose('actor', 'we');
  await choose('possessor', 'self');
  assert.equal(await phrase(), 'Мы живём в своём доме');
  assert.equal(await kazakh(), 'Біз өз үйімізде тұрамыз.');
  await choose('relation', 'goTo');
  assert.equal(await kazakh(), 'Біз өз үйімізге барамыз.');
  await shot('d1-07-house-goto', 'word-thought-result');
  await close();

  // A Russian word outside the constructor lexicon: the Kazakh form is still built, the thought is limited.
  await seed(pen);
  await open(1);
  await compare();
  assert.match(await text(thought('word-thought-limit')), /Русское слово не найдено/u);
  await click(thought('word-thought-details-toggle'));
  assert.match(await text(thought('word-thought-details')), /Ограниченное лексическое покрытие/u);
  assert.match(await kazakh(), /қаламға/u, 'Only the generic relation is offered for an unknown meaning class');
  assert.match(await text(thought('word-thought-comparison')), /қаламды[\s\S]*қаламға/u);
  await close();
  console.log('PASS T18: other lemmas, locative and dative contexts, unknown Russian lexicon kept explicit.');

  // T39: 320 px and 150% text.
  await viewport(320, 740);
  await seed(books);
  await open(1);
  await page.evaluate(selector => {
    const update = () => [...document.querySelectorAll(selector + ' div,' + selector + ' span')]
      .filter(element => !element.dataset.scaled && [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE))
      .forEach(element => {
        const style = getComputedStyle(element);
        element.dataset.scaled = '1';
        element.style.fontSize = parseFloat(style.fontSize) * 1.5 + 'px';
        if (Number.isFinite(parseFloat(style.lineHeight))) element.style.lineHeight = parseFloat(style.lineHeight) * 1.5 + 'px';
      });
    new MutationObserver(update).observe(document.body, { childList: true, subtree: true });
    update();
  }, modal);
  await compare();
  await choose('relation', 'look');
  await noPageOverflow();
  const chips = await page.$$eval(thought('word-thought-phrase') + ' [role=button]', elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return [box.height, box.right, window.innerWidth];
  }));
  assert.ok(chips.every(([height, right, width]) => height >= 44 && right <= width), 'Fragments keep 44 px targets and wrap');
  await shot('d1-08-320-large');
  await close();
  console.log('PASS T39: 320 px, 150% text, wrapping fragments with 44 px targets and no page overflow.');
};
