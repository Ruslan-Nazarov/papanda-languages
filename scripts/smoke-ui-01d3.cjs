// UI-01D3: two-way syntactic relations from the trainer and the word card (T21, T22, T10, T11, T39, T40).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openTrainer } = require('./smoke-navigation.cjs');
const seeds = require('../src/data/sentences.json');

const id = name => `[data-testid="${name}"]`;
const modal = id('syntax-relations');
const inside = name => `${modal} ${id(name)}`;
const wordCard = id('word-form-modal');
const children = {
  id: 'd3-children', language: 'Қазақша', source: 'generated', createdAt: Date.now() + 60000,
  sentence: 'Балалар кітаптарымызды сөмкеге салды.',
  words: [['Балалар', 'бала', 'Subject', 'дети', 'Noun'], ['кітаптарымызды', 'кітап', 'Object', 'наши книги', 'Noun'],
    ['сөмкеге', 'сөмке', 'Adverbial', 'в сумку', 'Noun'], ['салды', 'салу', 'Predicate', 'положили', 'Verb']]
    .map(([text, dictionary_form, role, translation, label]) => ({ text, dictionary_form, role, label, translation, is_in_my_dict: false, clauseIndex: 0 })),
  syntaxLinks: [
    { head: [3], dependent: [0], kind: 'subject', question: 'Кто положил?', evidence: '«Балалар» называет тех, кто положил.', status: 'authored' },
    { head: [3], dependent: [1], kind: 'object', question: 'Что положили?', evidence: '«Кітаптарымызды» называет то, что положили.', status: 'authored' },
    { head: [3], dependent: [2], kind: 'circumstance', question: 'Куда положили?', evidence: '«Сөмкеге» называет направление.', status: 'authored' },
  ],
};
// The grammar overlay belongs to the seed itself (same id, text and tokens), so the seed is put first in the queue unchanged.
const card = seedId => ({ ...JSON.parse(JSON.stringify(seeds.find(item => item.id === seedId))), createdAt: Date.now() + 60000 });

module.exports = async function smokeD3(page) {
  const folder = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || '.tmp-export/d3-screens');
  fs.mkdirSync(folder, { recursive: true });
  const viewport = (width, height) => page.setViewport({ width, height, hasTouch: true, isMobile: true });
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const click = async selector => {
    await page.waitForSelector(selector, { visible: true });
    await page.$eval(selector, element => element.scrollIntoView({ block: 'center' }));
    await page.click(selector);
  };
  const text = selector => page.$eval(selector, element => element.innerText);
  const settled = selector => page.waitForFunction(selector => {
    let element = document.querySelector(selector);
    if (!element) return false;
    while (element) {
      if (Number(getComputedStyle(element).opacity) < 0.999) return false;
      element = element.parentElement;
    }
    return true;
  }, {}, selector);
  const shot = async (name, anchor, scope = modal) => {
    await settled(scope);
    // The centre is pinned at the top of the list since UI-01F: the anchor is brought to the middle, not under it.
    if (anchor) await page.$eval(`${scope} ${id(anchor)}`, element => element.scrollIntoView({ block: 'center' }));
    await pause(150);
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
    for (let step = 0; step < 20 && (await text(id('trainer-reveal'))) === 'Разбор'; step++) {
      await click(id('trainer-reveal'));
      await pause(150);
    }
    await page.waitForSelector(id('syntax-relations-open'), { visible: true });
  };
  const open = async () => {
    await click(id('syntax-relations-open'));
    await page.waitForSelector(modal, { visible: true });
  };
  const close = async () => {
    await click(inside('syntax-close'));
    await page.waitForSelector(modal, { hidden: true });
  };
  const centre = () => text(inside('syntax-centre-word'));
  const question = relation => text(inside(`syntax-question-${relation}`));

  // T21: centre «салды», then «Балалар»; the question changes with the direction.
  await viewport(390, 844);
  await seed(children);
  await revealAll();
  assert.ok(await page.$(id('sentence-thought-open')), 'D2 entry stays next to the relations entry');
  await open();
  assert.equal(await centre(), 'салды');
  assert.equal(await question('3>0'), 'Кто положил?');
  assert.equal(await question('3>1'), 'Что положили?');
  assert.equal(await question('3>2'), 'Куда положили?');
  assert.match(await text(inside('syntax-relation-3>0')), /Подлежащее и сказуемое/u);
  await shot('d3-01-centre-predicate');
  await click(inside('syntax-partner-3>0'));
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText === 'Балалар', {}, inside('syntax-centre-word'));
  assert.equal(await question('3>0'), 'Что сделали дети?');
  assert.match(await text(inside('syntax-relation-3>0')), /главное слово/u);
  assert.match(await text(inside('syntax-back')), /Назад к «салды»/u);
  await shot('d3-02-centre-children');
  // Another member: its question changes by meaning, and the layers are separate.
  await click(inside('syntax-token-1'));
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText === 'кітаптарымызды', {}, inside('syntax-centre-word'));
  assert.equal(await question('3>1'), 'Что сделали с этим предметом?');
  const layers = await text(inside('syntax-relation-3>1'));
  assert.match(layers, /Содержание: Предмет/u);
  assert.match(layers, /Синтаксическая связь: Дополнение при сказуемом/u);
  assert.match(layers, /Выражение: Окончание «-ды»: винительный падеж/u);
  assert.match(layers, /размечена автором карточки/u);
  await click(inside('syntax-details-toggle'));
  assert.match(await text(inside('syntax-details')), /Основание: «Кітаптарымызды» называет то, что положили/u);
  await shot('d3-03-object-layers', 'syntax-relation-3>1');
  await click(inside('syntax-details-toggle'));
  // Open the partner's card and return to the same centre and path.
  await click(inside('syntax-partner-card-3>1'));
  await page.waitForSelector(wordCard, { visible: true });
  assert.equal(await text(`${wordCard} ${id('grammar-word')}`), 'салды');
  await shot('d3-04-partner-card', undefined, wordCard);
  await page.evaluate(selector => [...document.querySelectorAll(selector + ' [role=button]')]
    .find(button => button.innerText === 'Закрыть').click(), wordCard);
  await page.waitForSelector(wordCard, { hidden: true });
  assert.equal(await centre(), 'кітаптарымызды', 'The centre survives a card visit');
  await click(inside('syntax-back'));
  assert.equal(await centre(), 'Балалар');
  await click(inside('syntax-back'));
  assert.equal(await centre(), 'салды');
  assert.equal(await page.$(inside('syntax-back')), null);
  // Back (Escape on the web): first the path, then the card.
  await click(inside('syntax-token-0'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText === 'салды', {}, inside('syntax-centre-word'));
  await click(inside('syntax-token-2'));
  await click(inside('syntax-details-toggle'));
  await page.keyboard.press('Escape');
  await page.waitForSelector(inside('syntax-details'), { hidden: true });
  assert.equal(await centre(), 'сөмкеге', 'Back closes the details before changing the centre');
  await page.keyboard.press('Escape');
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText === 'салды', {}, inside('syntax-centre-word'));
  await page.keyboard.press('Escape');
  await page.waitForSelector(modal, { hidden: true });
  // Reopening returns to the remembered centre.
  await open();
  await click(inside('syntax-token-0'));
  await close();
  await open();
  assert.equal(await centre(), 'Балалар', 'The relations card remembers its centre for this sentence');
  await close();
  // From the word card: relations with that word as centre, then back to the card.
  await click(id('trainer-block-2'));
  await page.waitForSelector(wordCard, { visible: true });
  await click(`${wordCard} ${id('word-study-relations')}`);
  await page.waitForSelector(modal, { visible: true });
  assert.equal(await centre(), 'сөмкеге');
  assert.equal(await question('3>2'), 'Что сделали в этом направлении?');
  assert.match(await text(inside('syntax-relation-3>2')), /дательно-направительный/u);
  await shot('d3-05-from-word-card');
  await close();
  assert.ok(await page.$(wordCard), 'The word card is still open after the relations card closes');
  await page.evaluate(selector => [...document.querySelectorAll(selector + ' [role=button]')]
    .find(button => button.innerText === 'Закрыть').click(), wordCard);
  await page.waitForSelector(wordCard, { hidden: true });
  console.log('PASS T21: centre, both directions, changing questions, layers, card and back, remembered state.');

  // T22: complex sentence, construction centre, proposed links, internal links without questions.
  await seed(card('kz_9'));
  await revealAll();
  await open();
  assert.equal(await centre(), 'барамыз', 'Default centre: the main predicate');
  assert.equal(await question('6>2,3'), 'При каком условии поедем?');
  assert.match(await text(inside('syntax-certainty-6>2,3')), /Предложено/u);
  assert.match(await text(inside('syntax-clause')), /Часть 2 из 2 · главная часть/u);
  await shot('d3-06-complex-main');
  await click(inside('syntax-group-2-3'));
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText === 'жақсы болса', {}, inside('syntax-centre-word'));
  assert.equal(await question('6>2,3'), 'Что произойдёт при этом условии?');
  const clause = await text(inside('syntax-relation-6>2,3'));
  assert.match(clause, /Связь частей предложения/u);
  assert.match(clause, /Показатель зависимой части «Егер»/u);
  assert.match(await text(inside('syntax-clause')), /Часть 1 из 2 · зависимая часть: условие/u);
  // F-D3-4 (UI-01F): the construction centre is glossed word by word and says the whole is not established here.
  const glossOfWhole = await page.$(inside('syntax-centre-translation'));
  if (glossOfWhole) assert.match(await text(inside('syntax-centre-translation')), /^пословно: .+ \+ /u);
  assert.match(await text(inside('syntax-centre-whole')), /Значение целой конструкции здесь не устанавливается/u);
  await click(inside('syntax-details-toggle'));
  await page.waitForSelector(inside('syntax-registry-construction-meaning'));
  assert.ok(await page.$(inside('syntax-registry-relation-alternatives')), 'F-D3-1: the alternatives boundary is named in the card');
  await click(inside('syntax-details-toggle'));
  assert.match(await text(inside('syntax-relation-2,3>1')), /Кто или что в этой части\?/u);
  await shot('d3-07-complex-condition');
  await click(inside('syntax-token-0'));
  await page.waitForSelector(inside('syntax-no-question-2>0'), { visible: true });
  assert.match(await text(inside('syntax-relation-2>0')), /вопрос не задаётся/u);
  await click(inside('syntax-details-toggle'));
  assert.match(await text(inside('syntax-details')), /Реестр ограничений · Связи разметки на проверке/u);
  await shot('d3-08-internal-no-question', 'syntax-relation-2>0');
  await close();
  // A sentence without data relations offers no relations entry.
  await seed({ ...children, id: 'd3-plain', syntaxLinks: undefined });
  await page.waitForSelector(id('trainer-reveal'));
  for (let step = 0; step < 20 && (await text(id('trainer-reveal'))) === 'Разбор'; step++) { await click(id('trainer-reveal')); await pause(150); }
  await page.waitForSelector(id('sentence-thought-open'), { visible: true });
  assert.equal(await page.$(id('syntax-relations-open')), null, 'No relations entry without relations in the data');
  console.log('PASS T22: complex sentence, construction centre, proposed status, no invented question, no invented relation.');

  // T39: 320 px and 150% text.
  await viewport(320, 740);
  await seed(card('kz_7'));
  await revealAll();
  await open();
  await page.evaluate(selector => {
    const update = () => [...document.querySelectorAll(selector + ' div,' + selector + ' span')]
      .filter(element => !element.dataset.scaled && [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE))
      .forEach(element => {
        const style = getComputedStyle(element);
        element.dataset.scaled = '1';
        if (element.tagName === 'SPAN' && element.parentElement?.closest('[data-scaled]')
          && style.fontSize === getComputedStyle(element.parentElement).fontSize) return;
        element.style.fontSize = parseFloat(style.fontSize) * 1.5 + 'px';
        if (Number.isFinite(parseFloat(style.lineHeight))) element.style.lineHeight = parseFloat(style.lineHeight) * 1.5 + 'px';
      });
    new MutationObserver(update).observe(document.body, { childList: true, subtree: true });
    update();
  }, modal);
  await click(inside('syntax-token-5'));
  await pause(300);
  const clipped = await page.$$eval(`${modal} [role=button]`, (elements, selector) => {
    const area = document.querySelector(selector).getBoundingClientRect();
    return elements.flatMap(element => {
      const box = element.getBoundingClientRect();
      if (!box.height) return [];
      const texts = [...element.querySelectorAll('*')].filter(node => [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE));
      const cut = box.left < area.left - 1 || box.right > area.right + 1 || box.height < 44
        || texts.some(node => node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > box.right + 1);
      return cut ? [element.innerText.trim() + ' ' + JSON.stringify([box.left, box.right, box.height])] : [];
    });
  }, modal);
  assert.deepEqual(clipped, [], 'No relations control is cut off at 320 px and 150% text, all keep 44 px');
  const overflow = await page.evaluate(selector => [...document.querySelectorAll(selector + ' *')]
    .filter(element => element.getBoundingClientRect().right > innerWidth + 1).length, modal);
  assert.equal(overflow, 0, 'No overflow to the right');
  assert.equal(await question('2>5'), 'Что происходит по этой причине?');
  await shot('d3-09-320-large', 'syntax-relation-2>5');
  // F-D3-3 (UI-01F): the centre stays visible when the relation list is scrolled to its end.
  const centreInView = await page.evaluate(selector => {
    const scroll = document.querySelector(selector + ' [data-testid="syntax-relations-scroll"]');
    const scroller = [scroll, ...scroll.querySelectorAll('*')].find(element => element.scrollHeight > element.clientHeight + 1
      && /(auto|scroll)/.test(getComputedStyle(element).overflowY)) ?? scroll;
    scroller.scrollTop = scroller.scrollHeight;
    const area = scroller.getBoundingClientRect();
    const box = document.querySelector(selector + ' [data-testid="syntax-centre"]').getBoundingClientRect();
    return { scrolled: scroller.scrollTop > 0, visible: box.top >= area.top - 1 && box.top < area.bottom };
  }, modal);
  assert.deepEqual(centreInView, { scrolled: true, visible: true }, 'The centre stays in view while the relations scroll');
  await shot('d3-10-320-centre-pinned');
  await close();
  await viewport(390, 844);
  console.log('PASS T39: 320 px, 150% text, wrapping controls with 44 px targets and no overflow.');
};
