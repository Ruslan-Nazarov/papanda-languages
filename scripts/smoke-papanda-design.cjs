// Offline pilot regression check. Run against a fresh dist-audit export.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { configureSmokeAiHub, smokeAiHubReply } = require('./smoke-navigation.cjs');

async function main() {
  const project = path.resolve(__dirname, '..');
  const bundle = path.join(project, process.env.SMOKE_BUNDLE_DIR || 'dist-audit');
  const output = path.join(project, process.env.DESIGN_PILOT_OUTPUT_DIR || 'dist/design-pilot');
  fs.mkdirSync(output, { recursive: true });
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const base = pathname.startsWith('/kit/') ? path.join(project, 'design-system/papanda-design-system-0.7.167') : bundle;
    const relative = pathname.startsWith('/kit/') ? pathname.slice(4) : pathname;
    const file = path.resolve(base, '.' + (relative === '/' ? '/index.html' : relative));
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.ttf': 'font/ttf', '.png': 'image/png' })[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ headless: true });
    const page = await browser.newPage();
    const errors = [];
    let explanationRequest;
    let explanationMode = 'hold';
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (request.url().startsWith('http://127.0.0.1:') || /^(data|blob):/.test(request.url())) return void request.continue();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Content-Type, Authorization, Idempotency-Key, X-Install-Id', 'access-control-allow-methods': 'POST, OPTIONS' };
      if (request.method() === 'OPTIONS') return void request.respond({ status: 200, headers });
      if (request.postData()?.includes('почему выделенное слово')) {
        if (explanationMode === 'hold') { explanationRequest = request; return; }
        return void request.respond({ status: 200, headers, contentType: 'application/json', body: smokeAiHubReply('Glance → glanced: действие завершилось в прошлом.') });
      }
      return void request.respond({ status: 503, headers, contentType: 'application/json', body: '{"error":{"message":"Offline check"}}' });
    });
    const url = `http://127.0.0.1:${server.address().port}`;
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(url + '/kit/index.html');
    await page.click('#saveExample');
    assert.equal(await page.$eval('#entryError', el => el.hidden), false);
    assert.equal(await page.$eval('#entryTitle', el => el === document.activeElement), true);
    await page.type('#entryTitle', 'Проверка каталога');
    await page.click('#saveExample');
    await page.waitForFunction(() => document.querySelector('#saveStatus').textContent.includes('сохранена'));
    await page.screenshot({ path: path.join(output, 'catalogue-1440.png') });
    await page.setViewport({ width: 390, height: 844 });
    await page.click('[data-section="states"]');
    await page.screenshot({ path: path.join(output, 'catalogue-states-390.png') });

    const baseWords = require('../src/data/words.json');
    const progress = Object.fromEntries(baseWords.map(word => [word.eng || word.word, { knowledge_stats: { kz: true, it: true }, is_learned: 1, is_favorite: false }]));
    const fixture = {
      userWordProgress: progress, activeLanguages: ['kz', 'it'], workoutFavoritesOnly: true,
      customWords: [{ eng: 'pilot-fixture', ru: 'организатор', it: 'organizzatrice',
        translations: { kz: 'ұйымдастырушы', it: 'organizzatrice' }, count: 2, is_learned: 0, is_favorite: true,
        knowledge_stats: { kz: false, it: false }, show_stats: { kz: 1, it: 1 } }],
      generatedSentences: [{ id: 'pilot-sentence', language: 'Қазақша', sentence: 'Бала танысты.',
        literalTranslation: 'Ребёнок познакомился.', source: 'generated', createdAt: Date.now() + 60000,
        words: [
          { text: 'Бала', role: 'Subject', translation: 'ребёнок', dictionary_form: 'бала' },
          { text: 'танысты', role: 'Predicate', translation: 'познакомился', dictionary_form: 'танысу', dictionary_word: 'pilot-fixture' },
        ].map(token => ({ ...token, label: '', parts: [token.text], is_in_my_dict: true, clauseIndex: 0 })) }],
    };
    await page.evaluateOnNewDocument(fixture => {
      if (!localStorage.getItem('pilot-seeded')) {
        localStorage.setItem('papanda-onboarded', '1');
        localStorage.setItem('papanda-storage', JSON.stringify({ version: 0, state: fixture }));
        localStorage.setItem('pilot-seeded', '1');
      }
    }, fixture);
    const select = id => `[data-testid="${id}"]`;
    const tab = name => page.click(`[role="tab"][aria-label="${name}"]`);
    const screenshot = name => page.screenshot({ path: path.join(output, `${name}.png`) });
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    await page.goto(url, { waitUntil: 'networkidle0' });
    await tab('Word Triples');
    await page.waitForSelector(select('word-compose-kz'));
    assert.ok(await page.$eval('[data-testid="word-sentence-kz"]', el => !/Inter|Outfit/.test(getComputedStyle(el).fontFamily)), 'Reading text uses the system font from first paint');
    assert.equal(await page.$eval(select('word-sentence-it'), el => el.textContent), 'organizzatrice');
    for (const width of [320, 390, 1440]) {
      await page.setViewport({ width, height: 844 });
      if (!await fits()) await screenshot(`overflow-${width}`);
      assert.equal(await fits(), true, `${width}px: no horizontal overflow`);
      assert.ok(await page.$$eval('[role="tab"]', tabs => {
        const boxes = tabs.map(tab => tab.getBoundingClientRect());
        return boxes.length === 5 && boxes.every(box => box.height >= 44 && Math.abs(box.width - boxes[0].width) <= 1);
      }), `${width}px: five equally sized navigation targets`);
      assert.ok(await page.$eval(select('word-compose-kz'), el => {
        const r = el.getBoundingClientRect(); const s = el.firstElementChild.getBoundingClientRect();
        return r.height >= 44 && r.width >= 44 && s.height <= 36 && r.width < 280;
      }));
      const kazakh = await page.$eval(select('word-sentence-kz'), el => {
        const text = document.createRange();
        text.selectNodeContents(el.firstElementChild);
        const word = text.getBoundingClientRect();
        const action = document.querySelector('[data-testid="word-compose-kz"]').getBoundingClientRect();
        return { lines: text.getClientRects().length, actionsBelow: action.top >= word.bottom };
      });
      assert.equal(kazakh.lines, 1, `${width}px: ұйымдастырушы fits on one line`);
      if (width !== 390) {
        assert.equal(kazakh.actionsBelow, width === 320, `${width}px: actions wrap only when needed`);
      }
      await screenshot(`words-${width}`);
    }
    await page.setViewport({ width: 390, height: 844 });
    await page.focus('[aria-label="Открыть словарь"]');
    assert.equal(await page.$eval('[aria-label="Открыть словарь"]', el => getComputedStyle(el).outlineWidth), '2px');
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.activeElement !== document.body));
    const reloadFixture = async update => {
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('papanda-storage')));
      update(saved.state);
      const setup = await page.evaluateOnNewDocument(saved =>
        localStorage.setItem('papanda-storage', JSON.stringify(saved)), saved);
      try { await page.reload({ waitUntil: 'networkidle0' }); }
      finally { await page.removeScriptToEvaluateOnNewDocument(setup.identifier); }
    };
    // Long Cyrillic/Kazakh names and large text.
    await reloadFixture(state => {
      state.customWords[0].ru = 'знакомиться с новым собеседником и представляться';
      state.customWords[0].translations.kz = 'жаңа әңгімелесушімен танысу';
      state.customWords[0].translations.it = 'presentarsi a una nuova conoscenza';
    });
    await tab('Word Triples');
    await page.waitForSelector(select('word-compose-kz'));
    await page.setViewport({ width: 320, height: 740 });
    assert.equal(await fits(), true);
    await screenshot('words-long-320');
    await page.evaluate(() => {
      document.querySelectorAll('[data-testid="words-scroll"] [dir="auto"]').forEach(el => {
        const size = parseFloat(getComputedStyle(el).fontSize); el.style.fontSize = size * 1.5 + 'px';
      });
    });
    assert.equal(await fits(), true);
    assert.ok(await page.$$eval('[data-testid^="word-sentence-"] > div', els => els.every(el => el.scrollWidth <= el.clientWidth + 1)), 'Large words must wrap inside their language row');
    await screenshot('words-large-text-320');
    await tab('Brain Workout');
    await page.waitForSelector(select('workout-previous-answer'));
    assert.ok(await page.evaluate(() => {
      const previous = document.querySelector('[data-testid="workout-previous-answer"]');
      const card = document.querySelector('[data-testid="workout-card"]');
      return !card.contains(previous) && previous.getBoundingClientRect().bottom <= card.getBoundingClientRect().top;
    }), 'Previous answer sits above the flashcard');
    assert.match(await page.$eval(select('workout-show-count'), el => el.textContent), /👁/);
    assert.equal(await fits(), true);
    await screenshot('workout-320');

    // Known favorites leave the ordinary Words queue and remain available in Wink.
    await reloadFixture(state => {
      const previous = state.userWordProgress['pilot-fixture'];
      state.userWordProgress['pilot-fixture'] = { ...previous, knowledge_stats: { kz: true, it: true } };
    });
    await tab('Word Triples');
    await page.waitForFunction(() => document.body.innerText.includes('Нет доступных слов'));
    await screenshot('words-empty-320');
    await tab('Brain Workout');
    await page.waitForSelector(select('workout-card'), { visible: true });

    // Local Kazakh form, then an English form that requires an AI explanation.
    await page.setViewport({ width: 390, height: 844 });
    await tab('Sentence Trainer');
    await page.waitForSelector(select('trainer-reveal'));
    await page.click(select('trainer-reveal'));
    await page.click('[aria-label="Объяснить форму слова: танысты"]');
    await page.waitForSelector(select('word-form-diagram'));
    assert.equal(explanationRequest, undefined);
    await reloadFixture(state => {
      state.activeLanguages = ['en'];
      state.generatedSentences = [{ id: 'pilot-english-sentence', language: 'English', sentence: 'She glanced.',
        source: 'generated', createdAt: Date.now() + 60000,
        words: [{ text: 'She', role: 'Subject', label: 'Pronoun', translation: 'она', is_in_my_dict: false },
          { text: 'glanced', role: 'Predicate', label: 'Verb', dictionary_form: 'glance', translation: 'взглянула', is_in_my_dict: false }] }];
    });
    await configureSmokeAiHub(page);
    await tab('Sentence Trainer');
    await page.waitForSelector(select('trainer-reveal'));
    await page.click(select('trainer-reveal'));
    await page.click('[aria-label="Объяснить форму слова: glanced"]');
    await page.waitForFunction(() => document.body.innerText.includes('Разбираем форму'));
    await screenshot('word-form-loading');
    assert.ok(explanationRequest);
    await explanationRequest.respond({ status: 503, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"error":{"code":"RECONCILIATION_STALE","message":"Upstream error 402."}}' });
    await page.waitForFunction(() => document.body.innerText.includes('ИИ временно недоступен'));
    assert.ok(!(await page.$eval('body', el => el.innerText)).includes('Upstream error'));
    assert.ok(await page.$$eval('[data-testid="word-form-modal"] [role="button"]', els => els.every(el => el.getBoundingClientRect().height >= 44)), 'Compact modal actions retain full touch targets');
    await screenshot('word-form-error');
    explanationMode = 'success';
    await page.evaluate(() => [...document.querySelectorAll('[role="button"]')].find(el => el.textContent === 'Повторить объяснение').click());
    await page.waitForFunction(() => document.body.innerText.includes('действие завершилось'));
    await page.evaluate(() => [...document.querySelectorAll('[role="button"]')].find(el => el.textContent === 'Закрыть').click());
    await page.waitForSelector(select('word-form-modal'), { hidden: true });
    assert.deepEqual(errors, []);
    console.log('Papanda pilot passed: catalogue, 320/390/1440px, system reading font, bundled outline icons, compact touch targets, keyboard focus, long/large text, empty state, loading, 402 and retry.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
