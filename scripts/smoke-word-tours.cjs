// Run after: npx expo export --platform web --output-dir dist/word-tour
// The browser has a test profile and cannot send requests outside localhost.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { openSettings } = require('./smoke-navigation.cjs');

async function main() {
  const root = path.resolve(__dirname, '..', process.env.SMOKE_BUNDLE_DIR || 'dist/word-tour');
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf' })[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ headless: true });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', req => {
      if (req.url().startsWith('http://127.0.0.1:') || req.url().startsWith('data:')) return void req.continue();
      return void req.respond({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":"Offline test","retryable":false}' });
    });
    await page.evaluateOnNewDocument(() => {
      if (window !== window.top || location.origin === 'null') return;
      localStorage.setItem('papanda-onboarded', '1');
    });
    await page.setViewport({ width: 360, height: 780, hasTouch: true, isMobile: true });
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'networkidle0' });
    await page.evaluate(() => localStorage.setItem('papanda-storage', JSON.stringify({ state: { userWordProgress: {}, activeLanguages: ['en'] }, version: 0 })));
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-testid="progress-summary"]');
    const initialShows = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('papanda-storage')).state.dailyShows ?? {}).reduce((a, b) => a + b, 0));
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('papanda-storage')).state);
    const shows = async () => Object.values((await state()).dailyShows).reduce((a, b) => a + b, 0) - initialShows;
    const waitShows = count => page.waitForFunction((initial, count) =>
      Object.values(JSON.parse(localStorage.getItem('papanda-storage')).state.dailyShows ?? {}).reduce((a, b) => a + b, 0) === initial + count, {}, initialShows, count);
    const waitLearned = count => page.waitForFunction(count =>
      Object.values(JSON.parse(localStorage.getItem('papanda-storage')).state.userWordProgress).filter(value => value.knowledge_stats?.en === true).length === count, {}, count);
    const tab = async name => {
      await page.waitForSelector(`[role="tab"][aria-label="${name}"]`);
      await page.click(`[role="tab"][aria-label="${name}"]`);
    };
    const click = async text => {
      await page.waitForFunction(text => [...document.querySelectorAll('div')].some(el => el.textContent === text && el.getBoundingClientRect().height > 0), {}, text);
      await page.evaluate(text => [...document.querySelectorAll('div')].filter(el => el.textContent === text && el.getBoundingClientRect().height > 0).at(-1).click(), text);
    };
    const progress = (done, total) => page.waitForFunction(expected => document.querySelector('[data-testid="word-tour-progress"]')?.textContent === expected, {}, `Пройдено: ${done} / ${total}`);
    const complete = () => page.waitForSelector('[data-testid="word-tour-complete"]');
    await tab('Word Triples');
    await progress(0, 10);
    assert.equal(await page.$('[data-testid="word-undo"]'), null);
    await page.click('[data-testid="word-mark-learned"]');
    await progress(1, 10);
    await waitLearned(1);
    const learnedKey = Object.entries((await state()).userWordProgress).find(([, value]) => value.knowledge_stats?.en === true)[0];
    await click('↶ Отменить «Выучено»');
    await progress(0, 10);
    await waitLearned(0);
    assert.equal((await state()).userWordProgress[learnedKey].is_learned, 0);
    assert.equal((await state()).userWordProgress[learnedKey].knowledge_stats?.en, undefined);
    assert.equal(await page.$eval('[data-testid="word-show-count"]', el => el.getAttribute('aria-label')), 'Показов слова: 2');
    assert.equal(await page.$('[data-testid="word-undo"]'), null);
    assert.equal((await state()).wordTourSize, 10);
    assert.ok(!(await page.$eval('body', el => el.innerText)).includes('за заход'));
    const swipe = await page.$eval('[data-testid="word-sentence-en"]', el => {
      const r = el.getBoundingClientRect();
      return { x: r.right - 8, y: r.top + r.height / 2, end: Math.max(16, r.right - 188) };
    });
    await page.touchscreen.touchStart(swipe.x, swipe.y);
    for (let step = 1; step <= 12; step++) await page.touchscreen.touchMove(swipe.x + (swipe.end - swipe.x) * step / 12, swipe.y);
    await page.touchscreen.touchEnd();
    await progress(1, 10);
    for (let done = 2; done <= 10; done++) {
      await page.click('[data-testid="word-mark-learned"]');
      if (done < 10) await progress(done, 10); else await complete();
    }
    await waitShows(12);
    await tab('Statistics');
    await tab('Word Triples');
    await complete();
    assert.equal(await shows(), 12, 'Returning to a completed tour must not display another card');
    await page.screenshot({ path: path.join(root, 'word-tour-complete.png') });
    const learnedBeforeUndo = Object.values((await state()).userWordProgress).filter(value => value.knowledge_stats?.en === true).length;
    await click('↶ Отменить «Выучено»');
    await progress(9, 10);
    await waitLearned(learnedBeforeUndo - 1);
    assert.equal(Object.values((await state()).userWordProgress).filter(value => value.knowledge_stats?.en === true).length, learnedBeforeUndo - 1);
    await page.click('[data-testid="word-mark-learned"]');
    await complete();
    await waitLearned(learnedBeforeUndo);
    await waitShows(13);
    assert.equal(Object.values((await state()).userWordProgress).filter(value => value.knowledge_stats?.en === true).length, learnedBeforeUndo);
    assert.equal(await shows(), 13, 'Undo at tour completion must only show the restored card');
    await click('Следующий тур');
    await progress(0, 10);
    await waitShows(14);
    assert.equal(await shows(), 14);
    await openSettings(page);
    await page.waitForSelector('[aria-label="Карточек за тур: 5"]');
    await page.click('[aria-label="Карточек за тур: 5"]');
    await page.waitForFunction(() => document.querySelector('[aria-label="Карточек за тур: 5"]')?.getAttribute('aria-selected') === 'true');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('papanda-storage')).state.wordTourSize === 5);
    await page.screenshot({ path: path.join(root, 'word-tour-settings.png') });
    assert.equal((await state()).wordTourSize, 5);
    assert.equal((await state()).workoutWordCount, 10);
    await tab('Word Triples');
    await progress(0, 5);
    await waitShows(15);
    const start = await shows();
    for (let done = 1; done <= 5; done++) {
      await page.click('[data-testid="word-mark-learned"]');
      if (done < 5) await progress(done, 5); else await complete();
    }
    await waitShows(start + 4);
    await page.reload({ waitUntil: 'networkidle0' });
    await openSettings(page);
    await page.waitForFunction(() => document.querySelector('[aria-label="Карточек за тур: 5"]')?.getAttribute('aria-selected') === 'true');
    await tab('Word Triples');
    await progress(0, 5);
    const swipeCard = async () => {
      const s = await page.$eval('[data-testid="word-sentence-en"]', el => {
        const r = el.getBoundingClientRect();
        return { x: r.right - 8, y: r.top + r.height / 2, end: Math.max(16, r.right - 188) };
      });
      await page.touchscreen.touchStart(s.x, s.y);
      for (let step = 1; step <= 12; step++) await page.touchscreen.touchMove(s.x + (s.end - s.x) * step / 12, s.y);
      await page.touchscreen.touchEnd();
    };
    const assertCardVisible = async () => {
      await page.waitForSelector('[data-testid="word-study-card"]');
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="word-study-card"]');
        return el && parseFloat(getComputedStyle(el).opacity) > 0.99 && el.getBoundingClientRect().height > 0;
      });
    };
    for (let done = 1; done <= 4; done++) {
      await page.click('[data-testid="word-mark-learned"]');
      await progress(done, 5);
    }
    await swipeCard();
    await complete();
    await click('Следующий тур');
    await progress(0, 5);
    await assertCardVisible();
    for (let done = 1; done <= 4; done++) {
      await page.click('[data-testid="word-mark-learned"]');
      await progress(done, 5);
    }
    await swipeCard();
    await complete();
    await click('← Предыдущее слово');
    await progress(4, 5);
    await assertCardVisible();
    for (const width of [320, 430]) {
      await page.setViewport({ width, height: 780, hasTouch: true, isMobile: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: path.join(root, `word-tour-progress-${width}.png`) });
    }
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log('PASS: default ten, undo learned on next card and at completion, restored knowledge and show counts, swipe, exact tour limit, next tour, settings, five-card limit, reload and narrow layout.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
