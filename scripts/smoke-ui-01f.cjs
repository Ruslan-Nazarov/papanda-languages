// UI-01F: the author's visual remarks in the real app (T39).
// 1. The "Прогресс" tab label at 320 px with 150% text: one line, not broken inside the word.
// 2. Readability of the full statistics (sentences, grammar with an open phenomenon, words) at 390 and 320 px.
// 3. The analytic summary names the language and the period once, not on every line.
// 4. F-E1-2 / F-E2-2 (web part): a backup exported with the Settings button and imported again with the Settings
//    button restores the long-term history, the language time and the reading state (fields statistics, reading).
// A profile in the pre-E2 format (three analyses of two seed cards) is migrated by the app, as in UI-01E3.
// With F_BEFORE=1 the same screens are captured on the previous checkpoint without the assertions.
// Requests to the fake proxy (smoke.invalid) are aborted locally; nothing leaves the machine.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const seedCards = require('../src/data/sentences.json');
const { openSettings } = require('./smoke-navigation.cjs');

const atHome = seedCards.find(card => card.sentence === 'Әке үйде отыр, өйткені ол демалады.');
const toSchool = seedCards.find(card => card.sentence === 'Мұғалім мектепке күнде келеді.');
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
  const before = process.env.F_BEFORE === '1';
  const prefix = before ? 'before-' : 'f-';
  const root = path.resolve(__dirname, '..', process.env.SMOKE_BUNDLE_DIR || '.tmp-export/f-delivery');
  const shots = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || '.tmp-export/f-screens');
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
    const shot = async name => {
      await pause(250);
      await page.screenshot({ path: path.join(shots, prefix + name + '.png') });
      console.log('Captured', prefix + name);
    };
    const click = async selector => {
      await page.waitForSelector(selector, { visible: true });
      await page.$eval(selector, element => element.scrollIntoView({ block: 'center' }));
      await page.click(selector);
    };
    const scrollTo = selector => page.$eval(selector, element => element.scrollIntoView({ block: 'start' }));
    const text = selector => page.$eval(selector, el => el.innerText);
    const openDetails = async tab => {
      const statistics = '[role="tab"][aria-label="Statistics"]';
      await page.waitForSelector(statistics, { visible: true, timeout: 30000 });
      if (!await page.$(id('statistics-tab-words'))) {
        if (await page.$('[aria-label="Назад к сводке"]')) await page.click('[aria-label="Назад к сводке"]');
        else await page.click(statistics);
        await click(id('progress-details'));
      }
      await click(id('statistics-tab-' + tab));
      await page.evaluate(() => document.activeElement?.blur());
    };
    // 150% system text, emulated with styles. The tab labels carry maxFontSizeMultiplier={1.2}, which native Text
    // honours and the CSS emulation cannot see: with capTabs they are scaled by 1.2, as on a phone; without it by
    // 1.5, as every label was before UI-01F.
    const enlarge = capTabs => page.evaluate(capTabs => {
      for (const el of document.querySelectorAll('div,span')) {
        if (![...el.childNodes].some(child => child.nodeType === 3)) continue;
        const navTab = el.closest('[role="tab"]')?.getAttribute('aria-label');
        const factor = capTabs && ['Statistics', 'Word Triples', 'Sentence Trainer', 'Brain Workout', 'Reading'].includes(navTab) ? 1.2 : 1.5;
        const style = getComputedStyle(el);
        const line = parseFloat(style.lineHeight);
        el.style.fontSize = factor * parseFloat(style.fontSize) + 'px';
        if (line) el.style.lineHeight = factor * line + 'px';
      }
    }, capTabs);
    const tabLabel = () => page.evaluate(() => {
      const tab = document.querySelector('[role="tab"][aria-label="Statistics"]');
      const label = [...tab.querySelectorAll('div,span')].find(el => el.innerText === 'Прогресс' && !el.children.length);
      const style = getComputedStyle(label);
      const rect = label.getBoundingClientRect();
      return { height: rect.height, lineHeight: parseFloat(style.lineHeight), fontSize: parseFloat(style.fontSize),
        clipped: label.scrollWidth > label.clientWidth + 1, width: rect.width, tab: tab.getBoundingClientRect().width };
    });

    // The pre-E2 profile, migrated by the app.
    await page.evaluateOnNewDocument(() => { if (!localStorage.getItem('papanda-onboarded')) localStorage.setItem('papanda-onboarded', '1'); });
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[role="tab"]', { timeout: 30000 });
    const legacy = [
      { id: 'old-1', language: 'Қазақша', sentence: atHome.sentence, createdAt: new Date(Date.now() - 3 * 3600000).toISOString(), labels: labels(atHome) },
      { id: 'old-2', language: 'Қазақша', sentence: atHome.sentence, createdAt: new Date(Date.now() - 2 * 3600000).toISOString(), labels: labels(atHome) },
      { id: 'old-3', language: 'Қазақша', sentence: toSchool.sentence, createdAt: new Date(Date.now() - 3600000).toISOString(), labels: labels(toSchool) },
    ];
    const setup = await page.evaluateOnNewDocument(legacy => {
      if (sessionStorage.getItem('f-seeded')) return;
      sessionStorage.setItem('f-seeded', '1');
      const state = JSON.parse(localStorage.getItem('papanda-storage')).state;
      state.sentenceAnalyses = legacy;
      state.activeLanguages = ['kz'];
      state.generatedSentences = [];
      localStorage.setItem('papanda-storage', JSON.stringify({ state, version: 0 }));
      for (const name of ['papanda-study-history', 'papanda-study-time-language']) localStorage.removeItem(name);
    }, legacy);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.removeScriptToEvaluateOnNewDocument(setup.identifier);
    await page.waitForFunction(() => localStorage.getItem('papanda-study-history'));

    // 2. Full statistics at 390 and 320 px.
    for (const width of [390, 320]) {
      await page.setViewport({ width, height: width === 390 ? 844 : 740, isMobile: true, hasTouch: true });
      await openDetails('sentences');
      await click(id('statistics-all'));
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(`statistics-sentences-${width}`);
      await openDetails('grammar');
      await click(id('grammar-row-locative'));
      await scrollTo(id('grammar-row-locative'));
      await page.evaluate(() => window.scrollBy(0, -120));
      await shot(`statistics-grammar-${width}`);
      await click(id('grammar-row-locative'));
      await openDetails('words');
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(`statistics-words-${width}`);
      // 3. The analytic summary.
      await openDetails('analysis');
      await scrollTo(id('statistics-report-facts'));
      await page.evaluate(() => window.scrollBy(0, -16));
      await shot(`analysis-facts-${width}`);
    }
    const facts = await text(id('statistics-report-facts'));
    if (!before) {
      assert.match(facts, /3 завершённых разбора \(2 разных предложения\)/u);
      assert.equal(facts.split('Қазақша').length - 1, 1, 'the language is named once in the summary');
      assert.equal(facts.split('за всё время').length - 1, 1, 'the period is named once, in the heading');
      await openDetails('grammar');
      const grammar = await text(id('statistics-grammar'));
      assert.match(grammar, /\d+ (вхождение|вхождения|вхождений) · \d+ (встреча|встречи|встреч) · /u);
      assert.doesNotMatch(grammar, /вхожд\. ·/u);
    }

    // 4. Backup through the interface (web): export with the button, change the profile, import the file.
    if (!before) {
      const downloads = fs.mkdtempSync(path.join(shots, '..', '.f-download-'));
      const cdp = await page.createCDPSession();
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      const clickText = async label => {
        await page.waitForFunction(label => [...document.querySelectorAll('div')]
          .some(el => el.textContent.trim() === label && el.getBoundingClientRect().height > 0), {}, label);
        await page.evaluate(label => [...document.querySelectorAll('div')]
          .find(el => el.textContent.trim() === label && el.getBoundingClientRect().height > 0).click(), label);
        await pause(350);
      };
      const keys = ['papanda-study-history', 'papanda-study-time-language', 'papanda-corpus-reading'];
      const snapshot = () => page.evaluate(keys => keys.map(key => localStorage.getItem(key)), keys);
      // A reading position, so that the reading field carries something to restore.
      await page.click('[role="tab"][aria-label="Reading"]');
      await page.waitForFunction(() => localStorage.getItem('papanda-corpus-reading'), { timeout: 30000 }).catch(() => {});
      const original = await snapshot();
      await openSettings(page);
      await clickText('📤 Экспортировать прогресс');
      let file;
      for (let i = 0; i < 40 && !file; i++) { await pause(250); file = fs.readdirSync(downloads).find(name => name.endsWith('.json')); }
      assert.ok(file, 'the export button saved a backup file');
      const backup = JSON.parse(fs.readFileSync(path.join(downloads, file), 'utf8'));
      assert.equal(backup.version, 1);
      for (const field of ['data', 'book', 'reading', 'statistics']) assert.ok(field in backup, 'backup field ' + field);
      assert.equal(backup.statistics.history.migration.events, 3);
      // The profile changes after the export: the history and the reading state are removed.
      await page.evaluate(keys => keys.forEach(key => localStorage.removeItem(key)), keys);
      await page.reload({ waitUntil: 'networkidle0' });
      await page.waitForSelector('[role="tab"]', { timeout: 30000 });
      await openSettings(page);
      const chooser = page.waitForFileChooser();
      await clickText('📥 Импортировать прогресс');
      await (await chooser).accept([path.join(downloads, file)]);
      await page.waitForFunction(() => document.body.innerText.includes('Проверка резервной копии'));
      await pause(350);
      await clickText('Заменить прогресс');
      await page.waitForFunction(events => JSON.parse(localStorage.getItem('papanda-study-history') || 'null')?.migration?.events === events, {}, 3);
      const restored = await snapshot();
      assert.deepEqual(JSON.parse(restored[0]).bins, JSON.parse(original[0]).bins, 'the long-term history is restored by the import');
      // Study time keeps running while the page is open: the restored total is at least the exported one.
      const total = value => typeof value === 'number' ? value : value && typeof value === 'object' ? Object.values(value).reduce((sum, item) => sum + total(item), 0) : 0;
      const exportedTime = total(backup.statistics.studyTimeByLanguage);
      assert.ok(exportedTime > 0 && total(JSON.parse(restored[1])) >= exportedTime, 'the language time is restored');
      if (original[2]) assert.deepEqual(JSON.parse(restored[2]).state?.bookmarks ?? null, JSON.parse(original[2]).state?.bookmarks ?? null, 'reading bookmarks restored');
      await page.evaluate(() => [...document.querySelectorAll('div')]
        .find(el => el.textContent.trim() === 'Резервная копия' && el.getBoundingClientRect().height > 0)?.scrollIntoView({ block: 'start' }));
      await pause(300);
      await shot('backup-import-390');
      fs.rmSync(downloads, { recursive: true, force: true });
      console.log('PASS backup export and import through the Settings buttons (web)');
    }

    // 1. The tab label at 320 px with 150% text.
    await page.setViewport({ width: 320, height: 740, isMobile: true, hasTouch: true });
    await openDetails('analysis');
    await enlarge(!before);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('nav-320-150');
    const label = await tabLabel();
    console.log('"Прогресс" label at 320 px / 150%:', JSON.stringify(label));
    if (!before) {
      assert.ok(label.height <= label.lineHeight + 1, 'the label stays on one line');
      assert.equal(label.clipped, false, 'the label is not cut');
    }
    assert.deepEqual(errors, []);
    // Every outside request was aborted locally; the reading tab asks the corpus source, which is offline here.
    assert.deepEqual([...new Set(outside)].filter(host => !['smoke.invalid', 'datasets-server.huggingface.co'].includes(host)), []);
    console.log(before ? 'PASS baseline capture' : 'PASS UI-01F visual remarks');
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
