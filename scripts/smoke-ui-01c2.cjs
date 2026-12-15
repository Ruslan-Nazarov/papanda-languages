const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openTrainer } = require('./smoke-navigation.cjs');

const id = name => `[data-testid="${name}"]`;
const modal = id('word-form-modal');
const inside = name => `${modal} ${id(name)}`;
const active = inside('word-study-active') + ':not([aria-hidden="true"] *)';
const section = name => inside(`word-study-section-${name}`);
const aria = label => `[aria-label="${label}"]`;
const card = (sentence, tokens) => ({
  id: 'c2-' + sentence, language: 'Қазақша', source: 'generated', createdAt: Date.now() + 60000, sentence,
  words: tokens.map(([text, dictionary_form, role, translation, label]) => ({
    text, dictionary_form, role, label, translation, is_in_my_dict: false, clauseIndex: 0,
  })),
});
const subject = ['Ол', 'ол', 'Subject', 'он', 'Pronoun'];
const drinking = card('Ол шай ішіп отыр.', [subject, ['шай', 'шай', 'Object', 'чай', 'Noun'],
  ['ішіп', 'ішу', 'Predicate', 'пьёт', 'Verb'], ['отыр', 'отыру', 'Predicate', '', 'Auxiliary']]);
drinking.syntaxLinks = [{ head: [2, 3], dependent: [1], kind: 'object', question: 'Что пьёт?',
  evidence: 'Шай — объект действия.', status: 'authored' }];

module.exports = async function smokeC2(page, { discussions }) {
  const folder = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || '.tmp-export/c2-screens');
  fs.mkdirSync(folder, { recursive: true });
  const viewport = (width, height) => page.setViewport({ width, height, hasTouch: true, isMobile: true });
  const click = async selector => {
    await page.waitForSelector(selector, { visible: true });
    await page.click(selector);
  };
  const text = selector => page.$eval(selector, element => element.innerText);
  const button = async (title, scope = modal) => {
    const handle = await page.waitForFunction((selector, title) => [...document.querySelectorAll(selector + ' [role=button]')]
      .find(button => button.innerText === title && button.getBoundingClientRect().height > 0) || false, {}, scope, title);
    await handle.asElement().click();
    await handle.dispose();
  };
  const shot = async name => {
    await page.waitForFunction(modal => {
      let element = document.querySelector(modal);
      if (!element) return false;
      while (element) {
        if (Number(getComputedStyle(element).opacity) < 0.999) return false;
        element = element.parentElement;
      }
      return true;
    }, {}, modal);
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
      await click(selector);
      await page.waitForSelector(selector + '[aria-label^="Объяснить"]');
    }
    return selector;
  };
  const open = async index => click(await reveal(index));
  const select = async name => {
    await click(section(name));
    await page.waitForSelector(active, { visible: true });
    assert.equal(await page.$$eval(active, elements => elements.filter(element => element.clientHeight > 0).length), 1);
  };
  const close = async () => {
    await button('Закрыть');
    await page.waitForSelector(modal, { hidden: true });
  };
  const largerText = async () => {
    await page.evaluate(selector => {
      const scaled = new WeakSet();
      const update = () => {
        const text = [...document.querySelectorAll(selector + ' div,' + selector + ' span')]
          .filter(element => !scaled.has(element) && [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE));
        const sizes = text.map(element => {
          const style = getComputedStyle(element);
          return [element, parseFloat(style.fontSize), parseFloat(style.lineHeight)];
        });
        for (const [element, size, line] of sizes) {
          scaled.add(element);
          element.style.fontSize = size * 1.5 + 'px';
          if (Number.isFinite(line)) element.style.lineHeight = line * 1.5 + 'px';
        }
      };
      new MutationObserver(update).observe(document.body, { childList: true, subtree: true });
      update();
    }, modal);
  };
  const openMarker = async (cell, overlay = false) => {
    await click(inside(cell));
    await page.waitForSelector(inside(overlay ? 'kazakh-morpheme-detail' : 'grammar-detail'), { visible: true });
    assert.equal(await text(inside('marker-surface')), '-ды');
    assert.equal(await text(inside('marker-highlight')), 'ды');
  };
  const noPageOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const progress = () => page.evaluate(() => JSON.stringify(
    JSON.parse(localStorage.getItem('papanda-storage')).state.sentenceAnalyses ?? []));

  await viewport(390, 844);
  await seed(drinking);
  await reveal(2);
  await reveal(3);
  assert.doesNotMatch(await text(id('trainer-predicate-2')), /Сказуемое целиком|называет/u,
    'The dashed frame shows only the words; the whole is opened from the group card');
  await page.screenshot({ path: path.join(folder, '00-construction-entry.png') });
  await click(id('trainer-block-2'));
  assert.equal(await text(inside('grammar-word')), 'ішіп отыр');
  assert.match(await text(inside('construction-study')), /Что пьёт\?.*ішіп отыр → шай/u);
  await shot('01-construction');
  const initialProgress = await progress();
  await select('formation');
  assert.equal(await text(inside('word-synthesis-surface')), 'іш');
  await button('Далее');
  assert.equal(await text(inside('word-synthesis-change')), 'іп');
  await shot('02-formation');
  await click(inside('construction-component-1'));
  assert.equal(await text(inside('grammar-word')), 'отыр');
  await shot('03-component');
  await button('Назад к конструкции');
  assert.equal(await text(inside('word-synthesis-surface')), 'ішіп');
  await page.focus(inside('word-synthesis-slider'));
  await page.keyboard.press('End');
  assert.equal(await text(inside('word-synthesis-surface')), 'ішіп отыр');
  await button('Повторить с основы');
  assert.equal(await text(inside('word-synthesis-surface')), 'іш');
  await select('compare');
  await button('Показать близкую форму');
  assert.match(await text(active), /ішеді/u);
  await shot('04-construction-comparison');
  await close();
  assert.equal(await progress(), initialProgress);
  await open(3);
  assert.equal(await text(inside('grammar-word')), 'ішіп отыр');
  await close();

  const negative = card('Мен бұл ауыр жұмысты істеген жоқпын.', [['Мен', 'мен', 'Subject', 'я', 'Pronoun'],
    ['бұл', 'бұл', 'Attribute_Object', 'эту', 'Pronoun'], ['ауыр', 'ауыр', 'Attribute_Object', 'тяжёлую', 'Adjective'],
    ['жұмысты', 'жұмыс', 'Object', 'работу', 'Noun'], ['істеген', 'істеу', 'Predicate', 'сделавший', 'Verb'],
    ['жоқпын', 'жоқ', 'Predicate', 'нет', 'Other']]);
  await seed(negative);
  await reveal(4);
  await reveal(5);
  assert.doesNotMatch(await text(id('trainer-predicate-4')), /Сказуемое целиком|называет/u);
  await open(4);
  await page.waitForSelector(inside('word-form-unit-note'), { visible: true });
  const single = await text(inside('grammar-word'));
  assert.doesNotMatch(single, /\s/u, 'The tapped word opens on its own first');
  await shot('00a-group-card-entry');
  await click(inside('word-study-construction'));
  assert.equal(await text(inside('grammar-word')), 'істеген жоқпын');
  await page.waitForSelector(inside('construction-study'), { visible: true });
  // Acceptance fix: the whole does not show the gloss of its first component.
  assert.equal(await text(inside('construction-meaning')), 'я не сделал(а)');
  assert.match(await text(inside('construction-meaning-basis')), /выведено из перевода действия, правило: отрицание/u);
  assert.ok(!(await page.$(inside('construction-meaning-boundary'))));
  await shot('00b-group-whole');
  await button('Назад к слову');
  assert.equal(await text(inside('grammar-word')), single);
  await close();

  const unknownWhole = card('Ол келген жоқ.', [subject, ['келген', 'келу', 'Predicate', 'пришедший', 'Verb'],
    ['жоқ', 'жоқ', 'Predicate', 'нет', 'Other']]);
  await seed(unknownWhole);
  await reveal(1);
  await reveal(2);
  await open(1);
  await click(inside('word-study-construction'));
  assert.equal(await text(inside('grammar-word')), 'келген жоқ');
  await page.waitForSelector(inside('construction-meaning-boundary'), { visible: true });
  assert.ok(!(await page.$(inside('construction-meaning'))), 'No component gloss stands for the whole');
  const limit = await text(inside('construction-meaning-boundary'));
  assert.match(limit, /Значение целого в локальных данных не установлено/u);
  assert.match(limit, /келген · только этот компонент: «пришедший»/u);
  await shot('00c-group-whole-boundary');
  await button('Назад к слову');
  await close();
  console.log('PASS C2 fix: whole meaning by rule for істеген жоқпын and explicit boundary without component inheritance.');
  console.log('PASS T13: group card entry with a caption-free frame, legacy word route, anchored relations, component return, formation and comparison.');

  const accusative = card('Ол ауылды көрді.', [
    subject, ['ауылды', 'ауыл', 'Object', 'аул', 'Noun'], ['көрді', 'көру', 'Predicate', 'увидел', 'Verb'],
  ]);
  await seed(accusative);
  await open(1);
  await openMarker('grammar-morpheme-0-3');
  assert.equal(await text(inside('marker-word')), 'ауылды');
  assert.ok(await page.$(inside('marker-variant-6')));
  await shot('05-marker-table');
  await click(inside('marker-variant-5'));
  assert.match(await text(inside('marker-variant-example')), /-ті · мектепті/u);
  await select('marker-choice');
  assert.match(await text(active), /мені/u);
  await select('marker-functions');
  assert.match(await text(inside('marker-other-definitePast')), /жазды/u);
  assert.match(await text(inside('marker-other-personPresent')), /жазады/u);
  await shot('06-marker-other-functions');
  await select('marker-examples');
  assert.match(await text(active), /Данных о частоте в языке здесь нет/u);
  await button('Свернуть');
  assert.equal(await text(inside('grammar-word')), 'ауылды');
  await close();

  const written = card('Ол хат жазды.', [subject, ['хат', 'хат', 'Object', 'письмо', 'Noun'], ['жазды', 'жазу', 'Predicate', 'написал', 'Verb']]);
  await seed(written);
  await open(2);
  await openMarker('grammar-morpheme-0-2');
  assert.match(await text(inside('grammar-detail')), /Прошедшее категорическое время/u);
  await shot('07-marker-past');
  await click(inside('grammar-detail') + ' ' + aria('Термин: Прошедшее категорическое время'));
  assert.match(await text(inside('grammar-term-popover')), /нет проверенного определения/u);
  await button('Закрыть определение');
  await button('Свернуть');
  await close();

  const writes = card('Ол кітап жазады.', [subject, ['кітап', 'кітап', 'Object', 'книгу', 'Noun'], ['жазады', 'жазу', 'Predicate', 'пишет', 'Verb']]);
  await viewport(320, 740);
  await seed(writes);
  await open(2);
  await largerText();
  await openMarker('grammar-morpheme-0-3');
  assert.equal(await page.$$(inside('marker-variant-table') + ' [role=button]').then(buttons => buttons.length), 14);
  await noPageOverflow();
  const heading = inside('marker-variant-table') + ' ' + aria('Термин: Твёрдый ряд');
  await page.focus(heading);
  await page.keyboard.press('Enter');
  await page.waitForSelector(inside('grammar-term-popover'), { visible: true });
  assert.match(await text(inside('grammar-term-popover')), /заднего ряда/u);
  await shot('08-marker-term-320-large');
  await button('Закрыть определение');
  await click(inside('marker-variant-13'));
  assert.match(await text(inside('marker-variant-example')), /-сіздер/u);
  assert.equal(await page.$$eval(inside('marker-variant-table') + ' [role=button]', buttons =>
    buttons.filter(button => button.scrollWidth > button.clientWidth + 1).length), 0);
  await shot('09-marker-long-320-large');
  await button('Свернуть');
  await close();
  console.log('PASS T14/T15: -ды in three actual contexts; long table, heading definition, independent variant, sources and frequency boundary.');

  await viewport(390, 844);
  await seed(card('Ол бұрын барған.', [subject, ['бұрын', 'бұрын', 'Circumstance', 'раньше', 'Adverb'],
    ['барған', 'бару', 'Other', 'ходил', 'Other']]));
  await open(2);
  await click(inside('word-study-reading-1'));
  const reading = await text(inside('word-study-reading-1'));
  const suffix = modal + ' [aria-label^="ған ·"]';
  await click(suffix);
  assert.equal(await text(inside('marker-surface')), '-ған');
  await select('marker-functions');
  assert.match(await text(active), /Причастие|Давнопрошедшее/u);
  await button('Свернуть');
  assert.equal(await text(inside('word-study-reading-1')), reading);
  assert.equal(await page.$eval(inside('word-study-reading-1'), button => button.getAttribute('aria-pressed')), 'true');
  await shot('11-reading-after-marker');
  await close();
  console.log('PASS T10: the marker follows the selected reading and returns to it.');

  const long = card('Ол кітаптарымызды алды.', [
    subject, ['кітаптарымызды', 'кітап', 'Object', 'наши книги', 'Noun'], ['алды', 'алу', 'Predicate', 'взял', 'Verb'],
  ]);
  await viewport(320, 560);
  await seed(long);
  await open(1);
  await largerText();
  await page.waitForSelector(modal + ' ' + aria('Матрица вправо'), { visible: true });
  const matrix = inside('grammar-matrix-scroll');
  await page.focus(matrix);
  await page.keyboard.press('End');
  await page.waitForFunction(selector => document.querySelector(selector).scrollLeft > 0, {}, matrix);
  const matrixOffset = await page.$eval(matrix, element => element.scrollLeft);
  await select('formation');
  await page.focus(inside('word-synthesis-slider'));
  await page.keyboard.press('End');
  assert.equal(await text(inside('word-synthesis-surface')), 'кітаптарымызды');
  assert.equal(await page.$eval(matrix, element => element.scrollLeft), matrixOffset);
  await page.$eval(inside('word-study-scroll'), element => { element.scrollTop = 0; });
  const surfaceVisible = await page.$eval(inside('word-synthesis-surface'), element => {
    const scroll = element.closest('[data-testid="word-study-scroll"]').getBoundingClientRect();
    const surface = element.getBoundingClientRect();
    const line = document.createRange();
    line.selectNodeContents(element);
    return surface.top >= scroll.top && surface.bottom <= scroll.bottom &&
      [...line.getClientRects()].every(part => part.left >= surface.left - 1 && part.right <= surface.right + 1);
  });
  assert.ok(surfaceVisible, 'The current formation frame must be fully visible in the working area');
  await noPageOverflow();
  await shot('10-matrix-workspace-320-large');
  await close();
  assert.equal(discussions.length, 0);
  console.log('PASS T39: keyboard matrix scroll, fixed header, reachable formation and no document overflow at 320 px and 150% text.');
};
