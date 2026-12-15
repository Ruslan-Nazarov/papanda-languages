// UI-01D2: whole-sentence transformation from the trainer (T19, T20, T10, T11, T36, T37, T39, T40).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openTrainer } = require('./smoke-navigation.cjs');
const seeds = require('../src/data/sentences.json');

const id = name => `[data-testid="${name}"]`;
const modal = id('sentence-thought');
const inside = name => `${modal} ${id(name)}`;
const card = seedId => {
  const source = seeds.find(item => item.id === seedId);
  return { ...JSON.parse(JSON.stringify(source)), id: 'd2-' + seedId, language: 'Қазақша', source: 'generated', createdAt: Date.now() + 60000 };
};

module.exports = async function smokeD2(page) {
  const folder = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || '.tmp-export/d2-screens');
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
  const settled = () => page.waitForFunction(modal => {
    let element = document.querySelector(modal);
    if (!element) return false;
    while (element) {
      if (Number(getComputedStyle(element).opacity) < 0.999) return false;
      element = element.parentElement;
    }
    return true;
  }, {}, modal);
  const shot = async (name, anchor) => {
    await settled();
    if (anchor) {
      await page.$eval(inside(anchor), element => element.scrollIntoView({ block: 'start' }));
      // Keep the anchor below the pinned thought bar.
      await page.evaluate((anchor, bar, scroll) => {
        const target = document.querySelector(anchor);
        const pinned = document.querySelector(bar);
        if (!pinned || pinned.contains(target)) return;
        const top = target.getBoundingClientRect().top;
        const bottom = pinned.getBoundingClientRect().bottom;
        if (top < bottom) document.querySelector(scroll).scrollTop -= bottom - top + 6;
      }, inside(anchor), inside('sentence-thought-pinned'), inside('sentence-thought-scroll'));
    }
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
  const revealAll = async () => {
    // «Разбор» reveals the next block; the label turns into «Перевод» once the analysis is complete.
    for (let step = 0; step < 20 && (await text(id('trainer-reveal'))) === 'Разбор'; step++) {
      await click(id('trainer-reveal'));
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    await page.waitForSelector(id('sentence-thought-open'), { visible: true });
  };
  const open = async sentence => {
    await seed(sentence);
    await revealAll();
    await click(id('sentence-thought-open'));
    await page.waitForSelector(modal, { visible: true });
  };
  const close = async () => {
    await click(inside('sentence-thought-close'));
    await page.waitForSelector(modal, { hidden: true });
  };
  const choose = async (slot, option) => {
    // The selector stays open after a choice, so several features of one part can be set in a row.
    const chip = inside(`sentence-thought-slot-${slot}`);
    await page.waitForSelector(chip, { visible: true });
    if (await page.$eval(chip, element => element.getAttribute('aria-expanded')) !== 'true') await click(chip);
    await page.waitForSelector(inside('sentence-thought-selector'), { visible: true });
    assert.equal((await page.$$(inside('sentence-thought-selector'))).length, 1, 'Only one selector is open');
    await click(inside(`sentence-thought-option-${option}`));
  };
  const done = async () => {
    await click(inside('sentence-thought-selector-close'));
    await page.waitForSelector(inside('sentence-thought-selector'), { hidden: true });
  };
  const phrase = async () => (await text(inside('sentence-thought-phrase'))).replace(/\s*▾/gu, '').replace(/\s+,/gu, ',').replace(/\s+/gu, ' ').trim();
  const newText = () => text(inside('sentence-thought-new-text'));
  const marked = () => page.$$eval(inside('sentence-thought-new-text') + ' span', elements => elements.map(element => element.innerText));
  const read = () => page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('papanda-storage')).state;
    return JSON.stringify([state.sentenceAnalyses ?? [], state.userWordProgress ?? {}, state.studiedSentences ?? {}, state.generatedSentences ?? []]);
  });
  // Persisted progress is written asynchronously: read it once it has settled.
  const progress = async () => {
    let last = await read();
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 700));
      const next = await read();
      if (next === last) return next;
      last = next;
    }
  };
  const noPageOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await viewport(390, 844);
  // Entry point: after the full analysis, next to the existing trainer controls.
  const gifts = card('kz_91');
  await seed(gifts);
  assert.ok(!(await page.$(id('sentence-thought-open'))), 'The entry appears only after the analysis is complete');
  await revealAll();
  await page.$eval(id('sentence-thought-open'), element => element.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(folder, 'd2-01-entry.png') });
  console.log('Captured d2-01-entry');
  const before = await progress();
  await click(id('sentence-thought-open'));
  await page.waitForSelector(modal, { visible: true });

  // The source stays, labelled; the editable thought is the Russian meaning of the whole sentence.
  assert.match(await text(inside('sentence-thought-source')), /^Исходное предложение · не меняется/u);
  assert.equal(await text(inside('sentence-thought-original')), gifts.sentence);
  assert.equal(await phrase(), 'Мы дарим нашим друзьям интересную книгу');
  assert.ok(await page.$(inside('sentence-thought-hint')));
  assert.ok(!(await page.$(inside('sentence-thought-new'))), 'Nothing new before a change');
  assert.ok(!(await page.$(inside('sentence-thought-selector'))), 'No questionnaire: selectors are closed');
  await shot('d2-02-initial');

  // T19: person → subject, possessive object (with its case variant) and predicate.
  await click(inside('sentence-thought-slot-actor:0'));
  await shot('d2-03-actor-selector');
  await click(inside('sentence-thought-option-i'));
  await done();
  // Actor and owner are independent: «наши друзья» stay «наши» for a new actor until the identity is stated.
  assert.equal(await phrase(), 'Я дарю нашим друзьям интересную книгу');
  assert.equal(await newText(), 'Мен достарымызға қызықты кітап сыйлаймын.');
  assert.deepEqual(await marked(), ['Мен', 'сыйлаймын']);
  assert.match(await text(inside('sentence-thought-unchanged')), /Владелец не зависит от действующего лица/u);
  await shot('d2-16-owner-independent', 'sentence-thought-new');
  await click(inside('sentence-thought-slot-possessor:1'));
  const ownerOptions = await page.$$eval(inside('sentence-thought-selector') + ' [data-testid^="sentence-thought-option-"]', elements => elements.map(element => element.innerText.trim()));
  assert.deepEqual(ownerOptions, ['как в исходном: «наш»', 'свой: владелец — само действующее лицо']);
  await click(inside('sentence-thought-option-follow'));
  await done();
  assert.equal(await phrase(), 'Я дарю своим друзьям интересную книгу');
  assert.equal(await newText(), 'Мен достарыма қызықты кітап сыйлаймын.');
  assert.deepEqual(await marked(), ['Мен', 'достарыма', 'сыйлаймын']);
  assert.match(await text(inside('sentence-thought-new')), /^Новое предложение · учебный эксперимент, не из текста/u);
  assert.equal(await text(inside('sentence-thought-original')), gifts.sentence, 'The source sentence is not replaced');
  const changes = await text(inside('sentence-thought-changes'));
  assert.match(changes, /Что изменилось и почему/u);
  assert.match(changes, /Владелец предмета — само действующее лицо/u);
  assert.match(changes, /Следствие · Падеж не менялся/u);
  assert.match(changes, /Сказуемое согласуется с подлежащим в лице и числе/u);
  assert.match(await text(inside('sentence-thought-unchanged')), /«қызықты», «кітап»/u);
  assert.ok(!(await page.$(inside('sentence-thought-status'))), 'No boundary line for a supported change');
  assert.ok(!(await page.$(inside('sentence-thought-details'))), 'Checks are in the collapsed details');
  await shot('d2-04-person-chain', 'sentence-thought-new');
  await shot('d2-05-person-reasons', 'sentence-thought-changes');
  // The morpheme matrix of the new form opens a morpheme in place (K11: updated readings and matrices).
  await click(`${inside('sentence-thought-change-1')} ${id('grammar-morpheme-0-2')}`);
  assert.match(await text(inside('sentence-thought-cell')), /Принадлежност|притяжательн/iu);
  assert.equal(await newText(), 'Мен достарыма қызықты кітап сыйлаймын.', 'Opening a morpheme keeps the experiment');

  // Tense on top of the person change; the pinned thought stays reachable while the results scroll.
  await page.$eval(inside('sentence-thought-scroll'), element => { element.scrollTop = element.scrollHeight; });
  await page.waitForFunction((scroll, bar) => {
    const area = document.querySelector(scroll).getBoundingClientRect();
    const box = document.querySelector(bar).getBoundingClientRect();
    return box.top >= area.top - 1 && box.bottom <= area.bottom && document.querySelector(scroll).scrollTop > 150;
  }, {}, inside('sentence-thought-scroll'), inside('sentence-thought-phrase'));
  await page.screenshot({ path: path.join(folder, 'd2-06-pinned-thought.png') });
  console.log('Captured d2-06-pinned-thought');
  await choose('verb:0', 'tense:definitePast');
  await choose('verb:0', 'polarity:negative');
  assert.match(await text(inside('sentence-thought-selector')), /Время[\s\S]*Утверждение или отрицание/u);
  assert.match(await text(inside('sentence-thought-selector')), /Граница знания: Другие времена, включая собственно-настоящее, не строятся/u);
  await done();
  assert.equal(await newText(), 'Мен достарыма қызықты кітап сыйламадым.');
  assert.match(await phrase(), /^Я не подарил\(а\)|^Я не дарил\(а\)/u);
  await click(inside('sentence-thought-details-toggle'));
  const details = await text(inside('sentence-thought-details'));
  assert.match(details, /✓ «достарыма»/u);
  assert.match(details, /✓ «сыйламадым»/u);
  assert.match(details, /\[31–40\] → «сыйламадым» \[28–38\]/u);
  assert.match(details, /Прогресс, словарь и исходное предложение не изменяются/u);
  assert.match(details, /Граница конструктора: не строятся времена, кроме настояще-будущего[\s\S]*числа[\s\S]*отношения[\s\S]*составного сказуемого[\s\S]*других частях/u);
  await shot('d2-07-details', 'sentence-thought-details');
  await click(inside('sentence-thought-reset'));
  assert.equal(await phrase(), 'Мы дарим нашим друзьям интересную книгу');
  assert.ok(!(await page.$(inside('sentence-thought-new'))));
  // Back closes the selector first, then the card.
  await click(inside('sentence-thought-slot-actor:0'));
  await page.keyboard.press('Escape');
  await page.waitForSelector(inside('sentence-thought-selector'), { hidden: true });
  assert.ok(await page.$(modal), 'Back closed only the selector');
  await page.keyboard.press('Escape');
  await page.waitForSelector(modal, { hidden: true });
  assert.equal(await progress(), before, 'Experiments do not record progress or change the dictionary');
  console.log('PASS T19: person, possessive and predicate change together; reasons, unchanged words, ranges, details, reset, back.');

  // Negation alone: the tense suffix changes as a consequence (а/е → й).
  await open(card('kz_5'));
  await choose('verb:0', 'polarity:negative');
  await done();
  assert.equal(await newText(), 'Мен таңертең ыстық шай ішпеймін.');
  assert.equal(await phrase(), 'Я не пью утром горячий чай');
  assert.match(await text(inside('sentence-thought-changes')), /Следствие · Суффикс времени -е → -й/u);
  await shot('d2-08-negation-dependency', 'sentence-thought-changes');
  await close();

  // Ambiguous owner: a visible alternative, not a silent choice.
  await open(card('kz_99'));
  await choose('actor:0', 'you');
  await done();
  assert.equal(await newText(), 'Сен баласына жылы сөз айттың.');
  assert.match(await text(inside('sentence-thought-alternative')), /своё: следует за лицом/u);
  await shot('d2-09-alternatives', 'sentence-thought-alternative');
  await button('Выбрать: «баласына» — своё: следует за лицом');
  assert.equal(await newText(), 'Сен балаңа жылы сөз айттың.');
  assert.match(await phrase(), /своему ребенку/u);
  await close();

  // T20: incompatible time word; question particle and compound tense are knowledge boundaries.
  await open(card('kz_55'));
  await choose('verb:0', 'tense:presentFuture');
  await done();
  assert.match(await text(inside('sentence-thought-status')), /несовместимо/u);
  assert.match(await text(inside('sentence-thought-limit')), /«кеше» \(вчера\)/u);
  assert.ok(!(await page.$(inside('sentence-thought-new'))), 'No sentence for an incompatible combination');
  await shot('d2-10-incompatible', 'sentence-thought-result');
  await button('Выбрать: вернуть время: прошедшее');
  assert.ok(!(await page.$(inside('sentence-thought-status'))));
  await close();
  await open(card('kz_2'));
  await click(inside('sentence-thought-slot-verb:0'));
  assert.match(await text(inside('sentence-thought-selector')), /Граница знания: Вопросительная частица «ма»/u);
  assert.ok(!(await page.$(inside('sentence-thought-selector') + ' [data-testid^="sentence-thought-option-"]')), 'No options past the boundary');
  await shot('d2-11-question-boundary');
  await close();
  await open(card('kz_61'));
  await choose('actor:0', 'you');
  await done();
  assert.equal(await newText(), 'Сен достарымызбен саябақта серуендеп жүрсің.', 'The owner «біз» stays for a new actor');
  await choose('possessor:1', 'follow');
  await done();
  assert.equal(await newText(), 'Сен достарыңмен саябақта серуендеп жүрсің.');
  assert.match(await text(inside('sentence-thought-changes')), /Следствие · Первая часть «серуендеп» — деепричастие/u);
  // Tense and negation of the whole construction are not described: the selector names the boundary instead of options.
  await click(inside('sentence-thought-slot-verb:0'));
  assert.match(await text(inside('sentence-thought-boundary')), /Граница знания: Для составного сказуемого/u);
  assert.ok(!(await page.$(inside('sentence-thought-option-tense:definitePast'))), 'No tense option past the boundary');
  await shot('d2-12-compound-limit', 'sentence-thought-new');
  await close();
  // Two clauses: the other clause and an unrelated identical word stay.
  await open(card('kz_6'));
  await choose('actor:0', 'you');
  await done();
  assert.equal(await newText(), 'Сен сурет саласың және ұл кітап оқиды.');
  assert.match(await text(inside('sentence-thought-unchanged')), /своё подлежащее «ұл»/u);
  await shot('d2-13-two-clauses', 'sentence-thought-new');
  await close();
  console.log('PASS T20: incompatible time word, question and compound boundaries, independent clauses, alternatives.');

  // T39: 320 px and 150% text.
  await viewport(320, 740);
  await open(card('kz_91'));
  await page.evaluate(selector => {
    const update = () => [...document.querySelectorAll(selector + ' div,' + selector + ' span')]
      .filter(element => !element.dataset.scaled && [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE))
      .forEach(element => {
        const style = getComputedStyle(element);
        element.dataset.scaled = '1';
        // A nested text span inherits the size of its already scaled parent: scaling it again would be 225%.
        if (element.tagName === 'SPAN' && element.parentElement?.closest('[data-scaled]')
          && style.fontSize === getComputedStyle(element.parentElement).fontSize) return;
        element.style.fontSize = parseFloat(style.fontSize) * 1.5 + 'px';
        if (Number.isFinite(parseFloat(style.lineHeight))) element.style.lineHeight = parseFloat(style.lineHeight) * 1.5 + 'px';
      });
    new MutationObserver(update).observe(document.body, { childList: true, subtree: true });
    update();
  }, modal);
  // Long options wrap inside the selector instead of being cut off.
  const clipped = () => page.$$eval(inside('sentence-thought-selector') + ' [data-testid^="sentence-thought-option-"]', (elements, selector) => {
    const area = document.querySelector(selector).getBoundingClientRect();
    return elements.flatMap(element => {
      const box = element.getBoundingClientRect();
      const texts = [...element.querySelectorAll('*')].filter(node => [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE));
      const cut = box.left < area.left - 1 || box.right > area.right + 1 || box.height < 44
        || texts.some(node => node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > box.right + 1);
      return cut ? [element.innerText.trim() + ' ' + JSON.stringify([box.left, box.right, area.left, area.right, box.height])] : [];
    });
  }, inside('sentence-thought-selector'));
  await choose('actor:0', 'i');
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(await clipped(), [], 'No actor option is cut off at 320 px and 150% text');
  await done();
  await click(inside('sentence-thought-slot-possessor:1'));
  await page.waitForSelector(inside('sentence-thought-selector'), { visible: true });
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(await clipped(), [], 'No owner option is cut off at 320 px and 150% text');
  await page.screenshot({ path: path.join(folder, 'd2-17-320-long-options.png') });
  console.log('Captured d2-17-320-long-options');
  await click(inside('sentence-thought-option-follow'));
  // With large text the selector keeps its «Готово» and the pinned thought on screen.
  await new Promise(resolve => setTimeout(resolve, 300));
  const reachable = await page.evaluate((done, phrase, scroll) => {
    const button = document.querySelector(done).getBoundingClientRect();
    const chips = document.querySelector(phrase).getBoundingClientRect();
    const area = document.querySelector(scroll).getBoundingClientRect();
    return button.top >= 0 && button.bottom <= innerHeight && chips.top >= area.top - 1 && chips.bottom <= area.bottom + 1;
  }, inside('sentence-thought-selector-close'), inside('sentence-thought-phrase'), inside('sentence-thought-scroll'));
  assert.ok(reachable, 'Selector and thought stay reachable at 150% text');
  await page.screenshot({ path: path.join(folder, 'd2-15-320-selector.png') });
  console.log('Captured d2-15-320-selector');
  await done();
  assert.ok(await page.$(modal), 'The card stays open');
  assert.equal(await newText(), 'Мен достарыма қызықты кітап сыйлаймын.');
  await noPageOverflow();
  const chips = await page.$$eval(inside('sentence-thought-phrase') + ' [role=button]', elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return [box.height, box.right, window.innerWidth];
  }));
  assert.ok(chips.length >= 3 && chips.every(([height, right, width]) => height >= 44 && right <= width), 'Fragments keep 44 px targets and wrap');
  await shot('d2-14-320-large', 'sentence-thought-new');
  await close();
  await viewport(390, 844);
  console.log('PASS T39: 320 px, 150% text, wrapping chips with 44 px targets and no page overflow.');
};
