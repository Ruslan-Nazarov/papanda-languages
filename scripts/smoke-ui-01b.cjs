const assert = require('node:assert/strict');
const path = require('node:path');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const id = name => '[data-testid="' + name + '"]';
const tab = name => '[role="tab"][aria-label="' + name + '"]';
module.exports = async (page, { baseline, click, hidden, tapBackground, swipe, kazakhRain }) => {
  const folder = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || process.env.SMOKE_BUNDLE_DIR || 'dist-audit');
  const shot = async name => {
    await delay(350);
    await page.screenshot({ path: path.join(folder, name + '.png') });
  };
  const resize = (width, height) => page.setViewport({ width, height, hasTouch: true, isMobile: true });
  const point = async (selector, ratio = 0.5) => page.$eval(selector, (el, ratio) => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.left + ratio * r.width), Math.round(r.top + r.height / 2)];
  }, ratio);
  const tap = async (selector, ratio) => {
    const xy = await point(selector, ratio);
    console.log('tap', selector, xy);
    await page.touchscreen.tap(...xy);
    await delay(240);
  };
  const block = i => id('trainer-block-' + i);
  const text = id('trainer-sentence-text');
  await resize(390, 844);
  await page.waitForSelector(tab('Statistics'));
  await shot('start');
  if (baseline) await tap(tab('Statistics'));
  else await tap(id('progress-details'));
  await page.waitForFunction(() => document.body.innerText.includes('Статистика обучения'));
  await shot('statistics');
  for (const [name, file] of [['Word Triples', 'words'], ['Brain Workout', 'wink'], ['Sentence Trainer', 'trainer']]) {
    await tap(tab(name));
    await shot(file);
  }
  assert.equal(await page.$eval(text, e => e.innerText), kazakhRain.sentence);
  assert.equal(await hidden(), 7);
  await tap(text, 0.8);
  assert.equal(await hidden(), 6);
  assert.match(await page.$eval(block(2), e => e.getAttribute('aria-label')), /жауды/);
  await shot('step');
  const xy = await point(block(2));
  console.log('hold 600 ms', xy);
  await page.touchscreen.touchStart(...xy);
  await delay(600);
  await page.touchscreen.touchEnd();
  await delay(250);
  assert.equal(await hidden(), 6);
  assert.equal(await page.$(id('word-form-modal')), null);
  assert.ok(await page.$eval(block(2), e => Array.from(e.querySelectorAll('*')).some(n => n.textContent === 'шёл' && getComputedStyle(n).opacity === '1')));
  await shot('hold');
  const scrollTop = () => page.$eval(id('trainer-step-surface'), surface => surface.parentElement.parentElement.scrollTop);
  const offset = await scrollTop();
  await tap(block(2));
  await page.waitForSelector(id('word-form-modal'), {visible:true});
  await click('Закрыть');
  await page.waitForSelector(id('word-form-modal'), { hidden: true });
  assert.equal(await hidden(), 6);
  assert.equal(await scrollTop(), offset);
  assert.equal(await page.$eval(text, el => el.textContent), kazakhRain.sentence);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('papanda-storage')).state.sentenceAnalyses.length), 0);
  await tap(id('sentence-options'));
  await click('Закрыть');
  await page.waitForSelector('[aria-modal="true"]', {hidden:true});
  assert.equal(await hidden(), 6);
  for (let i = 0; i < 8 && await hidden(); i++) {
    const prev = await hidden();
    await tapBackground();
    await delay(250);
    console.log('free tap right of position', prev, '->', await hidden());
    assert.equal(await hidden(), prev - 1);
    assert.equal(await page.$(id('trainer-translation')), null);
  }
  assert.equal(await hidden(), 0);
  await tap(id('trainer-reveal'));
  if (!baseline) assert.equal(await page.$eval(id('trainer-translation'), e => e.innerText), kazakhRain.literalTranslation);
  await shot('translation');
  await tap(id('trainer-reveal'));
  assert.equal(await hidden(), 7);
  assert.equal(await page.$(id('trainer-translation')), null);
  await resize(320, 740);
  await shot('narrow');
  await tap(tab('Statistics'));
  if (!baseline) await tap(id('progress-settings'));
  else await tap(tab('Settings'));
  await shot('settings');
  if (!baseline) {
    await tap('[aria-label="Назад к сводке"]');
    await page.waitForSelector(id('progress-bars'));
    assert.equal(await page.$eval(id('progress-bars'), el => [...el.children].reduce((sum, bar) => sum + Number(bar.firstChild.textContent), 0)), 1);
    await tap(tab('Reading'));
    await page.waitForSelector(id('kazakh-reading-screen'), { visible: true });
    await shot('reading');
    await tap(tab('Sentence Trainer'));
    assert.equal(await hidden(), 7);
    await resize(390, 844);
    await delay(300);
    const session = await page.createCDPSession();
    const [x,y] = await point(text);
    console.log('cancel', x, y);
    await session.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x,y}]});
    await session.send('Input.dispatchTouchEvent', {type:'touchCancel', touchPoints:[]});
    await delay(250);
    assert.equal(await hidden(), 7);
    console.log('drag -28, 0 from sentence, below 48 px');
    await swipe(text, -28, 0, 4);
    await delay(500);
    assert.equal(await hidden(), 7);
    assert.equal(await page.$eval(text, el => el.textContent), kazakhRain.sentence);
    console.log('drag 0, 42 from sentence');
    await swipe(text, 0, 42, 5);
    await delay(400);
    assert.equal(await hidden(), 7, 'Downward drag is not a tap');
    console.log('swipe upwards at end');
    await page.$eval(block(6), e => e.scrollIntoView({ block: 'end' }));
    await delay(300);
    await swipe(block(6), 0, -80, 6);
    await delay(450);
    assert.equal(await hidden(), 0);
    assert.equal(await page.$eval(id('trainer-translation'), e => e.innerText), kazakhRain.literalTranslation);

    const words = require('../src/data/words.json');
    const profile = Object.fromEntries(words.slice(0, 12).map(word => [word.eng || word.word, { knowledge_stats: { kz: true } }]));
    const setup = await page.evaluateOnNewDocument((profile, sentence) => {
      const created = (days, language = 'Қазақша', text = 'Кітап оқыдым.') => {
        const d = new Date();
        d.setDate(d.getDate() - days);
        return { language, sentence: text, createdAt: d.toISOString(), labels: [] };
      };
      const date = new Date();
      const monday = (date.getDay() + 6) % 7;
      const events = [created(0), created(0), created(monday, 'Қазақша', 'Мен келдім.'), created(0, 'English', 'I came.'), created(60)];
      const state = JSON.parse(localStorage.getItem('papanda-storage')).state;
      state.sentenceAnalyses = events.map((e, i) => ({ ...e, id: 'test-' + i }));
      state.activeLanguages = ['kz', 'en'];
      state.userWordProgress = profile;
      state.generatedSentences = [sentence];
      const key = [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
      localStorage.setItem('papanda-storage', JSON.stringify({ state, version:0 }));
      localStorage.setItem('papanda-study-time', JSON.stringify({ [key + 'T00']: { words: 5400000 } }));
      // UI-01E2 (S13): 30 minutes of that hour belong to Kazakh, the rest was measured before languages were recorded.
      localStorage.setItem('papanda-study-time-language', JSON.stringify({ [key + 'T00']: { kz: 1800000 } }));
      // The seeded window replaces the profile, so the long-term history is rebuilt from it (as for a profile from before E2).
      localStorage.removeItem('papanda-study-history');
    }, profile, {
      id: 'long', language: 'Қазақша', source: 'generated', createdAt: Date.now() + 60000,
      sentence: 'Ұйымдастырушыларымыздың жұмысы аяқталды.', literalTranslation: 'Работа наших организаторов завершилась.',
      words: [
        ['Ұйымдастырушыларымыздың', 'Attribute_Subject', 'наших организаторов'],
        ['жұмысы', 'Subject', 'работа'], ['аяқталды.', 'Predicate', 'завершилась'],
      ].map(([text, role, translation]) => ({ text, role, label: role, translation, parts: [text], dictionary_form: text, clauseIndex: 0, is_in_my_dict: false })),
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.removeScriptToEvaluateOnNewDocument(setup.identifier);
    await page.waitForSelector(id('progress-bars'));
    assert.deepEqual(await page.$$eval('[role="tab"]', tabs => tabs.map(el => el.getAttribute('aria-label'))),
      ['Statistics', 'Word Triples', 'Sentence Trainer', 'Brain Workout', 'Reading']);
    const metrics = () => page.$eval(id('progress-summary'), el => [...el.children].flatMap(row => [...row.children].map(cell => cell.children[1].innerText)));
    const checkFit = async () => {
      const result = await page.$eval(id('progress-details'), button => {
        let view = button.parentElement;
        while (view && getComputedStyle(view).overflowY !== 'auto') view = view.parentElement;
        return { scroll: view.scrollHeight - view.clientHeight, bottom: button.getBoundingClientRect().bottom, tab: document.querySelector('[role="tab"]').getBoundingClientRect().top };
      });
      console.log('summary fit', result, await metrics());
      assert.ok(result.scroll <= 1 && result.bottom <= result.tab);
    };
    await checkFit();
    assert.deepEqual(await metrics(), ['12', '3', '2', '30 мин']);
    await shot('week');
    await tap(id('progress-month'));
    await shot('month');
    await tap(id('progress-all'));
    assert.deepEqual(await metrics(), ['12', '4', '2', '30 мин']);
    await shot('all');
    await tap(id('progress-language'));
    await click('English');
    await delay(250);
    assert.deepEqual(await metrics(), ['0', '1', '1', '0 мин']);
    await tap(id('progress-language'));
    await click('Қазақша');
    await page.focus(id('progress-week'));
    await page.keyboard.press('Enter');
    await delay(250);
    assert.equal((await metrics())[1], '3');
    await resize(320,740);
    await delay(300);
    await checkFit();
    await shot('week-320');
    await tap(id('progress-month'));
    await shot('month-320');
    // Browser-only typography stress test. Scale computed type, not the viewport.
    const enlarge = () => page.evaluate(() => {
      for (const el of document.querySelectorAll('div,span')) {
        if (![...el.childNodes].some(child => child.nodeType === 3)) continue;
        const style = getComputedStyle(el);
        const line = parseFloat(style.lineHeight);
        el.style.fontSize = 1.5 * parseFloat(style.fontSize) + 'px';
        if (line) el.style.lineHeight = 1.5 * line + 'px';
      }
    });
    await enlarge();
    await shot('large-summary');
    await page.$eval(id('progress-details'), button => button.scrollIntoView({block:'end'}));
    await shot('large-chart');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await require('./smoke-navigation.cjs').openTrainer(page);
    await page.waitForSelector(block(0));
    await page.waitForFunction(selector => document.querySelector(selector)?.textContent.startsWith('Ұйымдастырушыларымыздың'), {}, text);
    await tap(block(0));
    await enlarge();
    await page.$eval(block(0), el => el.scrollIntoView({block:'center'}));
    await shot('large-trainer');
    assert.equal(await page.$eval(block(0), el => el.scrollWidth <= el.clientWidth + 1), true);
  }
  console.log('PASS', baseline ? 'baseline' : 'UI-01B');
};
