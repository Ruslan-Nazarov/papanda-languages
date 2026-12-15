// Run after `expo export --platform web --output-dir dist/imw`.
// Uses isolated browser storage and blocks all remote requests.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { openTrainer, openSettings, openDetails, statisticsTab } = require('./smoke-navigation.cjs');

async function main() {
  const root = path.resolve(__dirname, '..', process.env.SMOKE_BUNDLE_DIR || 'dist/imw');
  const words = require('../src/data/words.json');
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
    page.on('request', request => {
      if (request.url().startsWith('http://127.0.0.1:') || request.url().startsWith('data:')) return void request.continue();
      return void request.respond({ status: 503, contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' }, body: '{"error":"Offline test","retryable":false}' });
    });
    await page.evaluateOnNewDocument(() => localStorage.setItem('papanda-onboarded', '1'));
    await page.setViewport({ width: 320, height: 740 });
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'networkidle0' });
    const seed = async state => {
      // Seed before hydration. A still-mounted screen may queue a snapshot write
      // after an in-page localStorage edit and silently overwrite the fixture.
      const setup = await page.evaluateOnNewDocument(state => {
        localStorage.setItem('papanda-storage', JSON.stringify({ state, version: 0 }));
        if (state.studyTime) localStorage.removeItem('papanda-study-time');
      }, state);
      try { await page.reload({ waitUntil: 'networkidle0' }); }
      finally { await page.removeScriptToEvaluateOnNewDocument(setup.identifier); }
      await page.waitForSelector('[role="tab"][aria-label="Statistics"]');
      await openDetails(page);
      await page.waitForFunction(() => [...document.querySelectorAll('div')]
        .some(el => el.textContent === 'Оценка закрепления' && el.getBoundingClientRect().height > 0));
      if (!await page.$('[data-testid="memory-estimate"]')) {
        await page.evaluate(() => [...document.querySelectorAll('div')]
          .filter(el => el.textContent === 'Оценка закрепления').at(-1).click());
        await page.waitForSelector('[data-testid="memory-estimate"]', { visible: true });
      }
    };
    const score = () => page.$eval('[data-testid="memory-score"]', el => el.textContent);
    const timeByActivity = () => page.evaluate(() => {
      const history = JSON.parse(localStorage.getItem('papanda-study-time') || '{}');
      const totals = {};
      for (const slot of Object.values(history)) {
        for (const [activity, ms] of Object.entries(slot)) totals[activity] = (totals[activity] ?? 0) + ms;
      }
      return totals;
    });
    const tab = name => page.click(`[role="tab"][aria-label="${name}"]`);

    await openTrainer(page);
    // Route changes commit the outgoing exercise, and hidden time is not charged.
    await tab('Word Triples');
    await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('papanda-study-time') || '{}'))
      .some(slot => slot.sentences > 0));
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('papanda-study-time') || '{}'))
      .some(slot => slot.words > 0));
    const beforeHidden = await timeByActivity();
    await tab('Brain Workout');
    await openDetails(page, 'activity');
    assert.deepEqual(await timeByActivity(), beforeHidden);
    await page.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForSelector('[data-testid="study-time-chart"]');
    await tab('Brain Workout');
    await page.waitForSelector('[data-testid="workout-card"]', { visible: true });
    await openDetails(page);
    await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('papanda-study-time') || '{}'))
      .some(slot => slot.wink > 0));
    await page.reload({ waitUntil: 'networkidle0' });
    assert.equal((await timeByActivity()).words, beforeHidden.words);

    // Refreshing a stale tab commits its time without overwriting a newer setting.
    const secondTab = await browser.newPage();
    try {
      await secondTab.setRequestInterception(true);
      secondTab.on('request', request => request.url().startsWith('http://127.0.0.1:')
        ? void request.continue() : void request.abort());
      await secondTab.goto(page.url(), { waitUntil: 'networkidle0' });
      await openSettings(secondTab);
      await secondTab.waitForSelector('[aria-label="Карточек за тур: 5"]');
      await secondTab.click('[aria-label="Карточек за тур: 5"]');
      await secondTab.waitForFunction(() => JSON.parse(localStorage.getItem('papanda-storage')).state.wordTourSize === 5);
      await page.bringToFront();
      await page.waitForFunction(() => document.visibilityState === 'visible');
      await page.reload({ waitUntil: 'networkidle0' });
      assert.equal(await secondTab.evaluate(() => JSON.parse(localStorage.getItem('papanda-storage')).state.wordTourSize), 5);
    } finally {
      await secondTab.close();
    }

    const slot = daysAgo => {
      const date = new Date();
      date.setDate(date.getDate() - daysAgo);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T00`;
    };
    const earlierThisWeek = (new Date().getDay() + 6) % 7;
    const dailySamples = [['wink', 22], ['sentences', 13], ['book', 31], ['words', 8], ['sentences', 18], ['workshop', 29]]
      .slice(0, earlierThisWeek);
    const studyTime = {
      [slot(0)]: { words: 25 * 60000, sentences: 8 * 60000, book: 5 * 60000 },
      [slot(7)]: { wink: 42 * 60000 },
      ...Object.fromEntries(dailySamples.map(([activity, minutes], index) => [slot(index + 1), { [activity]: minutes * 60000 }])),
    };
    const weekMinutes = 38 + dailySamples.reduce((total, [, minutes]) => total + minutes, 0);
    const displayMinutes = minutes => [
      minutes >= 60 && `${Math.floor(minutes / 60)} ч`,
      minutes % 60 > 0 && `${minutes % 60} мин`,
    ].filter(Boolean).join(' ');
    await seed({ userWordProgress: {}, activeLanguages: ['kz'], studyTime });
    const migratedTime = await page.evaluate(slot => ({
      legacy: JSON.parse(localStorage.getItem('papanda-storage')).state.studyTime,
      current: JSON.parse(localStorage.getItem('papanda-study-time'))[slot],
    }), slot(7));
    assert.deepEqual(migratedTime.current, { wink: 42 * 60000 });
    assert.equal(migratedTime.legacy, undefined);
    await statisticsTab(page, 'activity');
    const timeCard = '[data-testid="study-time-statistics"]';
    const totalTime = () => page.$eval('[data-testid="study-time-total"]', el => el.textContent);
    const timeButton = label => page.$eval(timeCard, (card, label) => {
      const button = [...card.querySelectorAll('[role="radio"]')].find(el => el.textContent.trim() === label);
      if (!button) throw new Error(`Missing statistics button: ${label}`);
      button.click();
    }, label);
    assert.equal(await totalTime(), displayMinutes(weekMinutes));
    await page.click(`${timeCard} [aria-label="Предыдущий период"]`);
    assert.equal(await totalTime(), '42 мин');
    await page.click(`${timeCard} [aria-label="Следующий период"]`);
    await timeButton('День');
    assert.equal(await totalTime(), '38 мин');
    await page.click(`${timeCard} [aria-expanded="false"]`);
    assert.match(await page.$eval(timeCard, el => el.textContent), /00:00–01:00/);
    await page.click(`${timeCard} [aria-expanded="true"]`);
    await timeButton('Месяц');
    const monthMinutes = Object.entries(studyTime)
      .filter(([date]) => date.startsWith(slot(0).slice(0, 7)))
      .flatMap(([, activities]) => Object.values(activities))
      .reduce((total, ms) => total + ms / 60000, 0);
    assert.equal(await totalTime(), displayMinutes(monthMinutes));
    await timeButton('Всё');
    assert.equal(await totalTime(), displayMinutes(weekMinutes + 42));
    for (const width of [320, 430]) {
      await page.setViewport({ width, height: 740 });
      await timeButton('Год');
      assert.ok(await page.$eval(timeCard, card => {
        const rect = card.getBoundingClientRect();
        const controls = card.querySelectorAll('[role="radio"]');
        return rect.left >= 0 && rect.right <= innerWidth && card.scrollWidth <= card.clientWidth &&
          controls[0].getBoundingClientRect().top === controls[controls.length - 1].getBoundingClientRect().top;
      }));
      await timeButton('Неделя');
      await page.$eval(timeCard, card => card.scrollIntoView({ block: 'start' }));
      await page.screenshot({ path: path.join(root, `study-time-${width}.png`) });
    }

    // Keep the score fixture isolated from the normal first-card word exposures.
    const noExposure = { id: 'statistics-no-exposure', source: 'generated', language: 'Қазақша', sentence: 'Тест.', words: [] };
    const empty = Object.fromEntries(words.map((word, i) => [word.eng || word.word, {
      custom_translations: { kz: `imw-fixture-${i}` },
    }]));
    await seed({ userWordProgress: empty, activeLanguages: ['kz'], generatedSentences: [noExposure] });
    assert.equal(await score(), '0 из 100');
    const progress = { ...empty, ...Object.fromEntries(words.slice(0, 10).map(word => [word.eng || word.word, {
      ...empty[word.eng || word.word],
      count: 1, show_stats: { kz: 1 }, knowledge_stats: { kz: false },
    }])) };
    await seed({ userWordProgress: progress, activeLanguages: ['kz'], generatedSentences: [noExposure] });
    assert.equal(await score(), '0,002 из 100');
    assert.equal(await page.$eval('[data-testid="memory-score-kz"]', el => el.textContent), '0,002 / 100');
    const body = await page.$eval('[data-testid="memory-estimate"]', el => el.textContent);
    assert.ok(body.includes(`По всему словарю: ${words.length} слов`));
    assert.ok(!body.includes('начали учить'));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('papanda-storage')).state.imwSnapshots?.length > 0);
    const snapshot = await page.evaluate(() => JSON.parse(localStorage.getItem('papanda-storage')).state.imwSnapshots.at(-1));
    assert.ok(Math.abs(snapshot.imw - (10 * 0.00625 / words.length) * 100) < 1e-12);
    for (const width of [320, 430]) {
      await page.setViewport({ width, height: 740 });
      await page.$eval('[data-testid="memory-estimate"]', el => el.scrollIntoView());
      assert.ok(await page.$eval('[data-testid="memory-score"]', el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth;
      }));
      await page.screenshot({ path: path.join(root, `statistics-${width}.png`) });
    }
    await statisticsTab(page, 'activity');
    await page.click('[aria-label="Как считается: Активность за 14 дней"]');
    await page.waitForFunction(() => document.body.innerText.includes('Количество учтённых показов слов'));
    const activityHelp = await page.$eval('[aria-modal="true"]', el => el.innerText);
    assert.ok(activityHelp.includes('В разделе «Слова»'));
    assert.ok(!/тройк/iu.test(activityHelp));
    await page.screenshot({ path: path.join(root, 'statistics-activity-help.png') });
    await page.evaluate(() => [...document.querySelector('[aria-modal="true"]').querySelectorAll('div')].filter(el => el.textContent === 'Понятно').at(-1).click());
    await page.waitForSelector('[aria-modal="true"]', { hidden: true });
    await statisticsTab(page, 'words');
    await page.click('[aria-label="Как считается: Оценка закрепления"]');
    await page.waitForFunction(() => document.body.innerText.includes('Непоказанные слова тоже учитываются'));
    await page.evaluate(() => [...document.querySelector('[aria-modal="true"]').querySelectorAll('div')].filter(el => el.textContent === 'Понятно').at(-1).click());
    await page.waitForSelector('[aria-modal="true"]', { hidden: true });

    // Count completed reveals, including repeats, rather than passive card visits.
    const card = { id: 'statistics-sentence', source: 'generated', createdAt: Date.now(), language: 'English', sentence: 'She read.',
      words: [
        { text: 'She', label: 'Pronoun', role: 'Subject', clauseIndex: 0, translation: 'она', is_in_my_dict: false },
        { text: 'read', label: 'Verb (Past)', role: 'Predicate', clauseIndex: 0, translation: 'читала', is_in_my_dict: false },
      ] };
    await seed({ userWordProgress: {}, activeLanguages: ['en'], generatedSentences: [card] });
    await statisticsTab(page, 'sentences');
    assert.ok((await page.$eval('[data-testid="sentence-statistics"]', el => el.textContent)).includes('Полностью раскройте'));
    assert.ok(!(await page.$eval('body', el => el.innerText)).includes('Повторение на сегодня'));
    await page.click('[role="tab"][aria-label="Sentence Trainer"]');
    await page.waitForSelector('[data-testid="trainer-reveal"]');
    const count = () => page.evaluate(() => JSON.parse(localStorage.getItem('papanda-storage')).state.sentenceAnalyses.length);
    const reveal = () => page.$eval('[data-testid="trainer-reveal"]', el => el.click());
    assert.equal(await count(), 0);
    await reveal();
    assert.equal(await count(), 0);
    await reveal();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('papanda-storage')).state.sentenceAnalyses.length === 1);
    await reveal(); // Translation is part of the same analysis.
    assert.equal(await count(), 1);
    await reveal(); // Restart.
    await page.$eval('[data-testid="trainer-block-1"]', el => el.click());
    assert.equal(await count(), 1);
    await page.$eval('[data-testid="trainer-block-0"]', el => el.click());
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('papanda-storage')).state.sentenceAnalyses.length === 2);
    await page.reload({ waitUntil: 'networkidle0' });
    await openDetails(page, 'sentences');
    await page.waitForSelector('[data-testid="sentence-statistics-summary"]');
    const text = await page.$eval('[data-testid="sentence-statistics"]', el => el.textContent);
    assert.ok(text.includes('Разборов: 2'));
    assert.ok(text.includes('Разных предложений: 1'));
    assert.ok(text.includes('Прошедшее время'));
    assert.ok(text.includes('read'));
    for (const width of [320, 430]) {
      await page.setViewport({ width, height: 740 });
      await page.$eval('[data-testid="sentence-statistics"]', el => el.scrollIntoView({ block: 'start' }));
      assert.ok(await page.$eval('[data-testid="sentence-statistics"]', el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth;
      }));
      await page.screenshot({ path: path.join(root, `sentence-statistics-${width}.png`) });
    }
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log(`Statistics UI passed: time tracking, background pause, two-tab reload, history migration, period charts at 320/430px; ${words.length} words, memory estimate and sentence reveals.`);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
