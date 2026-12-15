// UI-01E3: generator feedback and analytics in the real app (T33–T35, T38 browser part, T39).
// An old profile is migrated to the long-term history, then its 500-event window is emptied (cards "evicted").
// The trainer's request to the generator must still carry history-based goals; the statistics "Анализ" tab
// shows one programmatic summary, the generator goals and the registry; the local report needs no request;
// the model request fails (smoke.invalid is aborted locally) and this is shown. Nothing leaves the machine.
// With E3_BEFORE=1 only the same profile's analysis tab is captured (for the previous checkpoint).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const seedCards = require('../src/data/sentences.json');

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
  const before = process.env.E3_BEFORE === '1';
  const root = path.resolve(__dirname, '..', process.env.SMOKE_BUNDLE_DIR || '.tmp-export/e3-delivery');
  const shots = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || '.tmp-export/e3-screens');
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
    const errors = [], outside = [], prompts = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    const origin = 'http://127.0.0.1:' + server.address().port;
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.origin === origin || url.protocol === 'data:') return void request.continue();
      // A cross-origin JSON POST is preceded by a CORS preflight: answer it locally so the POST itself can be
      // inspected, then abort the POST. Neither request leaves the machine.
      if (request.method() === 'OPTIONS') {
        return void request.respond({ status: 204, headers: { 'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
      }
      outside.push(url.hostname);
      try {
        const body = JSON.parse(request.postData() || '{}');
        const prompt = body.prompt ?? body.input ?? body.contents?.[0]?.parts?.[0]?.text;
        if (prompt) prompts.push(prompt); else console.log('request without prompt to', url.hostname, Object.keys(body).join(','));
      } catch { console.log('request without JSON body to', url.hostname); }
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
    const scrollTo = selector => page.$eval(selector, element => element.scrollIntoView({ block: 'start' }));
    const stored = key => page.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), key);
    const text = selector => page.$eval(selector, el => el.innerText);
    const statisticsPrompts = () => prompts.filter(prompt => prompt.includes('лингвистический наставник'));
    const composePrompts = () => prompts.filter(prompt => prompt.startsWith('COMPOSE_SENTENCES'));
    const openDetails = async tab => {
      const statistics = '[role="tab"][aria-label="Statistics"]';
      await page.waitForSelector(statistics, { visible: true, timeout: 30000 });
      if (!await page.$(id('statistics-tab-words'))) {
        if (await page.$('[aria-label="Назад к сводке"]')) await page.click('[aria-label="Назад к сводке"]');
        else await page.click(statistics);
        await click(id('progress-details'));
      }
      await click(id('statistics-tab-' + tab));
    };

    // 1. An existing profile: three analyses of two seed cards in the old window, no long-term history yet.
    await page.evaluateOnNewDocument(() => { if (!localStorage.getItem('papanda-onboarded')) localStorage.setItem('papanda-onboarded', '1'); });
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[role="tab"]', { timeout: 30000 });
    const legacy = [
      { id: 'old-1', language: 'Қазақша', sentence: atHome.sentence, createdAt: new Date(Date.now() - 3 * 3600000).toISOString(), labels: labels(atHome) },
      { id: 'old-2', language: 'Қазақша', sentence: atHome.sentence, createdAt: new Date(Date.now() - 2 * 3600000).toISOString(), labels: labels(atHome) },
      { id: 'old-3', language: 'Қазақша', sentence: toSchool.sentence, createdAt: new Date(Date.now() - 3600000).toISOString(), labels: labels(toSchool) },
    ];
    const setup = await page.evaluateOnNewDocument(legacy => {
      if (sessionStorage.getItem('e3-seeded')) return;
      sessionStorage.setItem('e3-seeded', '1');
      const state = JSON.parse(localStorage.getItem('papanda-storage')).state;
      state.sentenceAnalyses = legacy;
      state.activeLanguages = ['kz'];
      state.generatedSentences = [];
      localStorage.setItem('papanda-storage', JSON.stringify({ state, version: 0 }));
      for (const name of ['papanda-study-history', 'papanda-study-time-language']) localStorage.removeItem(name);
    }, legacy);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.removeScriptToEvaluateOnNewDocument(setup.identifier);
    if (before) {
      await openDetails('analysis');
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot('before-analysis-390');
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await shot('before-analysis-390-end');
      console.log('PASS baseline capture');
      return;
    }
    await page.waitForFunction(() => localStorage.getItem('papanda-study-history'));
    const migrated = await stored('papanda-study-history');
    assert.deepEqual([migrated.migration.events, migrated.migration.restored], [3, 3]);

    // 2. The window is emptied (cards and analyses evicted); only the long-term history remains.
    await page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('papanda-storage'));
      stored.state.sentenceAnalyses = [];
      localStorage.setItem('papanda-storage', JSON.stringify(stored));
    });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('[role="tab"]', { timeout: 30000 });
    const original = await stored('papanda-storage');
    assert.deepEqual(original.state.sentenceAnalyses, []);
    assert.deepEqual(await stored('papanda-study-history'), migrated, 'history kept as stored');

    // 3. The trainer asks the generator for new cards: the plan carries history goals (S11, T33).
    await page.click('[role="tab"][aria-label="Sentence Trainer"]');
    await page.waitForFunction(() => document.body.innerText.length > 0);
    for (let i = 0; i < 40 && !composePrompts().length; i++) await pause(250);
    assert.ok(composePrompts().length, 'the trainer requested a batch from the generator');
    const tasks = JSON.parse(/^TASKS: (.+)$/m.exec(composePrompts()[0])[1]);
    const targets = tasks.filter(task => task.grammarTarget).map(task => task.grammarTarget);
    console.log('generator targets from the long-term history:', JSON.stringify(targets));
    assert.ok(targets.some(target => target.varyContext && ['locative', 'dative'].includes(target.id)),
      'a goal observed only in the long-term history is reviewed on other lexis');
    assert.ok(targets.some(target => !target.varyContext), 'a new phenomenon is kept as well');
    assert.doesNotMatch(composePrompts()[0], /old-[123]|"encounters"|"occurrences"|createdAt/);
    assert.equal(statisticsPrompts().length, 0);
    await shot('e3-01-trainer-request-390');

    // 4. Statistics → Анализ: summary, generator goals, registry (S11, S12, T35); viewing makes no model call.
    await openDetails('sentences');
    const sentences = await text(id('statistics-analyses'));
    await click(id('statistics-all'));
    await openDetails('analysis');
    await page.waitForSelector(id('statistics-report-facts'), { visible: true });
    const facts = await text(id('statistics-report-facts'));
    assert.match(facts, /Казахский|Қазақша/u);
    assert.match(facts, /3 завершённых разбора \(2 разных предложения\)/u);
    assert.match(facts, /явлений реестра kz-2 наблюдалось \d+ из 31/iu);
    assert.match(facts, /«Местный падеж» — 2 встречи/u);
    assert.match(facts, /наблюдений недостаточно/iu);
    console.log('sentences tab:', sentences.replace(/\s+/g, ' ').slice(0, 160));
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('e3-02-analysis-facts-390');
    await scrollTo(id('statistics-generator-goals'));
    const goals = await text(id('statistics-generator-goals'));
    assert.match(await text(id('generator-goal-locative')), /Наблюдалось в функции цели: 2 встреч/u);
    assert.match(await text(id('generator-goal-ablative')), /Ещё не наблюдалось/u);
    assert.match(await text(id('generator-goal-presentFuture')), /Наблюдалось/u);
    assert.match(goals, /Текст модели план не меняет/u);
    await shot('e3-03-generator-goals-390');
    await click(id('generator-goals-other'));
    const registry = await text(id('statistics-generator-goals'));
    assert.match(registry, /Нулевой показатель/u);
    assert.match(registry, /Личное окончание согласуется/u);
    await shot('e3-04-registry-other-390');
    assert.equal(statisticsPrompts().length, 0, 'opening the tab and the charts sends nothing to the model');

    // 5. Local report without network; then the model request fails and the reason is shown.
    const requestsBefore = outside.length;
    await click(id('ai-statistics-local-btn'));
    await page.waitForSelector(id('ai-statistics-source'), { visible: true });
    assert.match(await text(id('ai-statistics-source')), /Локальный отчёт/u);
    assert.match(await text(id('ai-statistics-section')), /3 завершённых разбора/u);
    assert.equal(outside.length, requestsBefore, 'the local report sends nothing');
    await scrollTo(id('ai-statistics-section'));
    await shot('e3-05-local-report-390');
    await click(id('statistics-tab-grammar'));
    await click(id('statistics-tab-analysis'));
    await click(id('ai-statistics-generate-btn'));
    await page.waitForSelector(id('ai-statistics-notice'), { visible: true, timeout: 30000 });
    assert.match(await text(id('ai-statistics-notice')), /Модель недоступна/u);
    assert.match(await text(id('ai-statistics-source')), /Локальный отчёт/u);
    assert.ok(statisticsPrompts().length >= 1, 'one model request for the explicit button');
    assert.ok(statisticsPrompts()[0].includes('Факты долговременной истории'));
    assert.ok(statisticsPrompts()[0].includes('3 завершённых разбора (2 разных предложения)'));
    await scrollTo(id('ai-statistics-section'));
    await shot('e3-06-model-unavailable-390');

    // 6. Narrow screen and enlarged type (T39).
    await page.setViewport({ width: 320, height: 740, isMobile: true, hasTouch: true });
    await click(id('statistics-tab-grammar'));
    await click(id('statistics-tab-analysis'));
    await pause(300);
    const overflow = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="statistics-report"], [data-testid^="generator-"], [data-testid^="ai-statistics"], [data-testid="statistics-generator-goals"]')]
      .filter(el => el.checkVisibility()).some(el => el.getBoundingClientRect().right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1));
    assert.equal(await overflow(), false, 'no horizontal overflow at 320 px');
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('div,span')) {
        if (![...el.childNodes].some(child => child.nodeType === 3)) continue;
        const style = getComputedStyle(el);
        const line = parseFloat(style.lineHeight);
        el.style.fontSize = 1.5 * parseFloat(style.fontSize) + 'px';
        if (line) el.style.lineHeight = 1.5 * line + 'px';
      }
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    await scrollTo(id('statistics-report-facts'));
    await shot('e3-07-analysis-320-150');
    await scrollTo(id('statistics-generator-goals'));
    await shot('e3-08-goals-320-150');
    const small = await page.$$eval('[data-testid="ai-statistics-local-btn"], [data-testid="ai-statistics-generate-btn"], [data-testid="generator-goals-other"]',
      elements => elements.filter(el => el.checkVisibility()).map(el => el.getBoundingClientRect().height).filter(h => h < 44));
    assert.deepEqual(small, [], 'touch targets at least 44 px');

    // 7. Reload: the history is unchanged by viewing and by the failed requests.
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('[role="tab"]', { timeout: 30000 });
    const after = await stored('papanda-study-history');
    assert.deepEqual(after.bins, migrated.bins, 'viewing and failed generation record nothing');
    assert.deepEqual(errors, []);
    assert.deepEqual([...new Set(outside)].filter(host => host !== 'smoke.invalid'), []);
    console.log('aborted requests to the fake proxy:', outside.length, '· statistics prompts:', statisticsPrompts().length,
      '· generator drafts:', composePrompts().length);
    console.log('PASS UI-01E3');
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
