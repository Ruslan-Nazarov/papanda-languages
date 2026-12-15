// UI-01E2: long-term statistics in the real app (T26–T32, T39). An existing profile with the old 500-event window,
// time without a language and known words is loaded; nothing in it may be lost. Delivery export, smoke.invalid proxy,
// no request leaves the machine. With E2_BEFORE=1 only the same profile is captured (for the previous checkpoint).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const seedCards = require('../src/data/sentences.json');
const words = require('../src/data/words.json');

const migrated = seedCards.find(card => card.sentence === 'Қыз қазір дүкенге бара жатыр.');
const liveSource = seedCards.find(card => card.sentence === 'Мен кітап оқып отырмын.') ??
  seedCards.find(card => card.language === 'Қазақша' && card !== migrated && card.words.length >= 4);
const labels = card => {
  const rows = new Map();
  for (const word of card.words) {
    const key = word.label.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!key) continue;
    const row = rows.get(key) ?? { label: word.label.trim(), count: 0, examples: [] };
    row.count++;
    if (!row.examples.includes(word.text) && row.examples.length < 3) row.examples.push(word.text);
    rows.set(key, row);
  }
  return [...rows.values()];
};

async function main() {
  const before = process.env.E2_BEFORE === '1';
  const root = path.resolve(__dirname, '..', process.env.SMOKE_BUNDLE_DIR || '.tmp-export/e2-delivery');
  const shots = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || '.tmp-export/e2-screens');
  fs.mkdirSync(shots, { recursive: true });
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end();
    response.setHeader('Content-Type', { '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ headless: true });
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const errors = [], outside = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    const origin = 'http://127.0.0.1:' + server.address().port;
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.origin === origin || url.protocol === 'data:') return void request.continue();
      outside.push(url.hostname);
      request.abort();
    });
    const id = name => `[data-testid="${name}"]`;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const shot = async (name, fullPage = false) => {
      await pause(250);
      await page.screenshot({ path: path.join(shots, name + '.png'), fullPage });
      console.log('Captured', name);
    };
    const click = async selector => {
      await page.waitForSelector(selector, { visible: true });
      await page.$eval(selector, element => element.scrollIntoView({ block: 'center' }));
      await page.click(selector);
    };
    const stored = key => page.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), key);
    const metrics = () => page.$eval(id('progress-summary'), el =>
      [...el.children].flatMap(row => [...row.children].map(cell => cell.children[1].innerText)));
    const openSummary = async () => {
      const tab = '[role="tab"][aria-label="Statistics"]';
      await page.waitForSelector(tab, { visible: true, timeout: 30000 });
      if (await page.$('[aria-label="Назад к сводке"]')) await page.click('[aria-label="Назад к сводке"]');
      else await page.click(tab);
      await page.waitForSelector(id('progress-summary'), { visible: true });
    };

    // 1. An existing profile from before E2: 3 analyses in the old window, old time, 12 known words.
    await page.evaluateOnNewDocument(() => { if (!localStorage.getItem('papanda-onboarded')) localStorage.setItem('papanda-onboarded', '1'); });
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[role="tab"]', { timeout: 30000 });
    const profile = Object.fromEntries(words.slice(0, 12).map(word => [word.eng || word.word, { knowledge_stats: { kz: true } }]));
    const day = new Date();
    const key = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
    const live = { ...liveSource, id: 'e2-live', source: 'generated', createdAt: Date.now() + 60000 };
    const legacy = [
      { id: 'old-1', language: 'Қазақша', sentence: migrated.sentence, createdAt: new Date(Date.now() - 3600000).toISOString(), labels: labels(migrated) },
      { id: 'old-2', language: 'Қазақша', sentence: migrated.sentence, createdAt: new Date(Date.now() - 7200000).toISOString(), labels: labels(migrated) },
      { id: 'old-3', language: 'Қазақша', sentence: 'Бұл карточка уже удалена.', createdAt: new Date(Date.now() - 40 * 86400000).toISOString(), labels: [] },
    ];
    const setup = await page.evaluateOnNewDocument((profile, legacy, live, key) => {
      if (sessionStorage.getItem('e2-seeded')) return;
      sessionStorage.setItem('e2-seeded', '1');
      const state = JSON.parse(localStorage.getItem('papanda-storage')).state;
      state.sentenceAnalyses = legacy;
      state.activeLanguages = ['kz', 'en'];
      state.userWordProgress = profile;
      state.generatedSentences = [live];
      localStorage.setItem('papanda-storage', JSON.stringify({ state, version: 0 }));
      localStorage.setItem('papanda-study-time', JSON.stringify({ [key + 'T00']: { words: 5400000 } }));
      for (const name of ['papanda-study-history', 'papanda-study-time-language']) localStorage.removeItem(name);
    }, profile, legacy, live, key);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.removeScriptToEvaluateOnNewDocument(setup.identifier);
    await openSummary();
    const original = await stored('papanda-storage');
    if (before) {
      await shot('before-summary-390');
      await page.click(id('progress-details'));
      await page.waitForSelector('[aria-label="Назад к сводке"]');
      await shot('before-statistics-390');
      console.log('PASS baseline capture');
      return;
    }

    // Migration (S05/T29): the history appears, the old window and everything else stay as they were.
    await page.waitForFunction(() => localStorage.getItem('papanda-study-history'));
    const history = await stored('papanda-study-history');
    assert.deepEqual(history.migration && [history.migration.events, history.migration.restored, history.migration.countsOnly], [3, 2, 1]);
    assert.deepEqual(original.state.sentenceAnalyses, legacy, 'old analyses are untouched');
    assert.deepEqual(original.state.userWordProgress, profile, 'known words are untouched');
    assert.deepEqual(await stored('papanda-study-time'), { [key + 'T00']: { words: 5400000 } });
    assert.deepEqual(await metrics(), ['12', '2', '1', '0 мин'], 'week: 2 analyses of 1 phrase, no time recorded for Kazakh yet');
    assert.match(await page.$eval(id('progress-summary'), el => el.innerText), /Всего 1 ч 30 мин/);
    await shot('summary-390');
    await click(id('progress-all'));
    assert.deepEqual((await metrics()).slice(1, 3), ['3', '2']);
    await click(id('progress-week'));

    // 2. A real completion in the trainer (T27): exactly one fact, projected, with Kazakh time.
    await page.click('[role="tab"][aria-label="Sentence Trainer"]');
    await page.waitForSelector(id('trainer-reveal'), { visible: true });
    await page.waitForFunction(text => document.body.innerText.includes(text.split(' ')[0]), {}, live.sentence);
    const analyses = () => page.evaluate(() => JSON.parse(localStorage.getItem('papanda-storage')).state.sentenceAnalyses.length);
    for (let i = 0; i < 12 && await analyses() === 3; i++) {
      await page.$eval(id('trainer-reveal'), el => el.click());
      await pause(150);
    }
    assert.equal(await analyses(), 4);
    await page.$eval(id('trainer-reveal'), el => el.click()); // translation: the same analysis
    await pause(900);
    const after = await stored('papanda-study-history');
    const bin = after.bins.kz[key];
    assert.equal(bin.n, 3, 'two migrated today + one live');
    assert.equal(bin.k.reveal, 1);
    assert.ok(Object.keys(bin.g).length > 0, 'the live analysis has confirmed phenomena');
    await page.click('[role="tab"][aria-label="Word Triples"]');
    await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('papanda-study-time-language') || '{}'))
      .some(slot => slot.kz > 0));

    // 3. Summary and detailed statistics share language and period (V01, V08).
    await openSummary();
    assert.deepEqual((await metrics()).slice(1, 3), ['3', '2']);
    assert.notEqual((await metrics())[3], '0 мин', 'trainer time belongs to Kazakh');
    await click(id('progress-month'));
    await click(id('progress-details'));
    await page.waitForSelector(id('statistics-tab-words'));
    assert.equal(await page.$eval(id('statistics-month'), el => el.getAttribute('aria-checked')), 'true');
    for (const [tab, marker] of [['words', 'statistics-consolidation'], ['sentences', 'statistics-analyses'],
      ['grammar', 'statistics-grammar'], ['activity', 'statistics-language-time'], ['analysis', null]]) {
      await click(id('statistics-tab-' + tab));
      if (marker) await page.waitForSelector(id(marker), { visible: true });
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(`statistics-${tab}-390`);
    }
    // Old metrics are all still reachable.
    await click(id('statistics-tab-words'));
    for (const text of ['слов в базе', 'Знание по языкам', 'По количеству повторений', 'Результаты тренировок', 'Оценка закрепления', 'Частые слова']) {
      assert.ok((await page.$eval('body', el => el.innerText)).includes(text), text);
    }
    await click(id('statistics-tab-sentences'));
    await page.waitForSelector(id('sentence-statistics'));
    const sentences = await page.$eval(id('statistics-analyses'), el => el.innerText);
    assert.match(sentences, /3\s*разборов/u);
    assert.match(sentences, /Только факт разбора, без деталей\s*0/u);
    await click(id('statistics-tab-activity'));
    await page.waitForSelector(id('study-time-statistics'));
    assert.match(await page.$eval(id('statistics-language-time'), el => el.innerText), /Без привязки к языку/u);

    // Grammar: phenomenon details, terms, registry coverage (S09, S10, T32).
    await click(id('statistics-tab-grammar'));
    const grammar = await page.$eval(id('statistics-grammar'), el => el.innerText);
    assert.match(grammar, /Наблюдалось \d+ из \d+ явлений реестра/u);
    assert.match(grammar, /Дательно-направительный падеж/u);
    await click(id('grammar-row-dative'));
    await page.waitForSelector(id('grammar-details-dative'), { visible: true });
    assert.match(await page.$eval(id('grammar-details-dative'), el => el.innerText), /дүкенге/u);
    await shot('statistics-grammar-details-390');
    await click('[aria-label="Определение: Дательно-направительный падеж"]');
    await page.waitForSelector(id('grammar-term-popover'), { visible: true });
    await shot('statistics-grammar-term-390');
    await page.click(id('grammar-term-close'));
    await page.waitForSelector(id('grammar-term-popover'), { hidden: true });
    await click(id('grammar-missing-toggle'));

    // The selection survives going back and forward.
    await click(id('statistics-language-en'));
    await page.click('[aria-label="Назад к сводке"]');
    await page.waitForSelector(id('progress-summary'));
    assert.match(await page.$eval(id('progress-language'), el => el.innerText), /English/u);
    // English has no analyses in this profile; the period stays "month" (the empty chart shows the month title).
    assert.match(await page.$eval('body', el => el.innerText), /За этот период пока нет завершённых разборов/u);
    await page.click(id('progress-language'));
    await page.evaluate(() => [...document.querySelectorAll('[role="button"]')].find(el => el.innerText.trim() === 'Қазақша').click());
    await click(id('progress-week'));

    // Narrow screen and enlarged type (T39).
    await page.setViewport({ width: 320, height: 740, isMobile: true, hasTouch: true });
    await pause(300);
    const fit = await page.$eval(id('progress-details'), button => {
      let view = button.parentElement;
      while (view && getComputedStyle(view).overflowY !== 'auto') view = view.parentElement;
      return { scroll: view.scrollHeight - view.clientHeight, bottom: button.getBoundingClientRect().bottom,
        tab: document.querySelector('[role="tab"]').getBoundingClientRect().top };
    });
    console.log('summary fit 320×740', fit);
    assert.ok(fit.scroll <= 1 && fit.bottom <= fit.tab, 'the summary fits one viewport');
    await shot('summary-320');
    await click(id('progress-details'));
    await click(id('statistics-tab-grammar'));
    await click(id('grammar-row-dative'));
    const overflow = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="statistics-"], [data-testid^="grammar-"]')]
      .filter(el => el.checkVisibility() && !el.dataset.testid.startsWith('statistics-tab-')).some(el => el.getBoundingClientRect().right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1));
    assert.equal(await overflow(), false, 'no horizontal overflow at 320 px');
    await shot('statistics-grammar-320');
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('div,span')) {
        if (![...el.childNodes].some(child => child.nodeType === 3)) continue;
        const style = getComputedStyle(el);
        const line = parseFloat(style.lineHeight);
        el.style.fontSize = 1.5 * parseFloat(style.fontSize) + 'px';
        if (line) el.style.lineHeight = 1.5 * line + 'px';
      }
    });
    await shot('statistics-grammar-320-150');
    await click(id('statistics-tab-sentences'));
    await shot('statistics-sentences-320-150');
    const small = await page.$$eval('[data-testid^="statistics-tab-"], [data-testid^="grammar-row-"], [data-testid^="statistics-week"]',
      elements => elements.filter(el => el.checkVisibility()).map(el => el.getBoundingClientRect().height).filter(h => h < 44));
    assert.deepEqual(small, [], 'touch targets at least 44 px');

    // Reload: nothing doubles (T28 restart).
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.reload({ waitUntil: 'networkidle0' });
    await openSummary();
    assert.equal((await stored('papanda-study-history')).bins.kz[key].n, 3);
    assert.deepEqual((await metrics()).slice(1, 3), ['3', '2']);
    assert.deepEqual(errors, []);
    // smoke.invalid is the fake proxy of the delivery export (queue refill); it is aborted here, nothing leaves the machine.
    assert.deepEqual(outside.filter(host => host !== 'smoke.invalid'), []);
    console.log('aborted requests to the fake proxy:', outside.length);
    console.log('PASS UI-01E2');
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
