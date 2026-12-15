// Export with the smoke.invalid proxy URL. Every remote request is intercepted.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { openTrainer, openSettings, configureSmokeAiHub, smokeAiHubReply } = require('./smoke-navigation.cjs');
const uiB = process.argv.includes('--ui-01b');
const uiC1 = process.argv.includes('--ui-01c1');
const uiC2 = process.argv.includes('--ui-01c2');
const uiD1 = process.argv.includes('--ui-01d1');
const uiD2 = process.argv.includes('--ui-01d2');
const uiD3 = process.argv.includes('--ui-01d3');
const baseline = process.argv.includes('--baseline');
const tableLayout = process.argv.includes('--table-layout');
const predicateOnly = process.argv.includes('--predicate');
const wordFormOnly = process.argv.includes('--word-form');
const kazakhGrammar = process.argv.includes('--kazakh-grammar');
const generationOnly = process.argv.includes('--generation');
const newCard = {
  taskId: 'task-1', sentence: 'Robin repairs clocks.', literalTranslation: 'Робин чинит часы.',
  review: { natural: true, taskFit: true, analysisReliable: true },
  words: [
    ['Robin', 'Subject', 'Noun', 'Робин', 'robin'],
    ['repairs', 'Predicate', 'Verb', 'чинит', 'repair'],
    ['clocks', 'Object', 'Noun', 'часы', 'clock'],
  ].map(([text, role, label, translation, dictionary_form]) => ({
    text, role, label, translation, dictionary_form, parts: [text], clauseIndex: 0,
  })),
};
const kazakhRain = {
  id: 'kazakh-rain-word-form', language: 'Қазақша', source: 'generated', createdAt: Date.now() + 60000,
  sentence: 'Жаңбыр қатты жауды, бірақ балалар далада ойнады.',
  literalTranslation: 'Шёл сильный дождь, но дети играли на улице.',
  syntaxLinks: [
    { head: [2], dependent: [0], kind: 'subject', question: 'Что шло?', evidence: 'Жаңбыр называет явление.', status: 'authored' },
    { head: [2], dependent: [6], kind: 'coordination', question: 'Как связаны действия?', evidence: 'Бірақ сопоставляет две основы.', status: 'authored' },
  ],
  words: [
    ['Жаңбыр', 'Subject', 'Noun', 'дождь', 'жаңбыр', 0],
    ['қатты', 'Circumstance', 'Adverb', 'сильно', 'қатты', 0],
    ['жауды,', 'Predicate', 'Verb', 'шёл', 'жауды', 0],
    ['бірақ', 'Conjunction', 'Conjunction', 'но', 'бірақ', 1],
    ['балалар', 'Subject', 'Noun', 'дети', 'бала', 1],
    ['далада', 'Circumstance', 'Noun', 'на улице', 'дала', 1],
    ['ойнады.', 'Predicate', 'Verb', 'играли', 'ойнау', 1],
  ].map(([text, role, label, translation, dictionary_form, clauseIndex]) => ({
    text, role, label, translation, dictionary_form, clauseIndex, parts: [text], is_in_my_dict: false,
  })),
};
const kazakhNegative = {
  id: 'layout-kazakh-negative', language: 'Қазақша', source: 'generated', createdAt: Date.now() + 60000,
  sentence: 'Мен бұл ауыр жұмысты істеген жоқпын.', literalTranslation: 'Я не сделал эту тяжёлую работу.',
  words: [
    ['Мен', 'Subject', 'я'], ['бұл', 'Attribute_Object', 'эту'], ['ауыр', 'Attribute_Object', 'тяжёлую'],
    ['жұмысты', 'Object', 'работу'], ['істеген', 'Predicate', 'сделавший'], ['жоқпын', 'Predicate', 'нет'],
  ].map(([text, role, translation]) => ({ text, role, label: role, translation, parts: [text],
    dictionary_form: text, is_in_my_dict: false, clauseIndex: 0 })),
};

async function main() {
  const root = path.resolve(__dirname, '..', process.env.SMOKE_BUNDLE_DIR || 'dist/trainer-fixes');
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, '.' + (new URL(req.url, 'http://localhost').pathname === '/' ? '/index.html' : decodeURIComponent(new URL(req.url, 'http://localhost').pathname)));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf' })[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser, page;
  try {
    browser = await puppeteer.launch({ headless: true });
    page = await browser.newPage();
    await page.setViewport({ width: 320, height: 740, hasTouch: true, isMobile: true });
    const errors = [], held = [], wordFormRequests = [], discussions = [];
    let generationMode = 'hold';
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (request.url().startsWith('http://127.0.0.1:') || request.url().startsWith('data:')) return void request.continue();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Content-Type, X-Install-Id, Authorization, Idempotency-Key', 'access-control-allow-methods': 'POST, OPTIONS' };
      if (request.method() === 'OPTIONS') return void request.respond({ status: 200, headers });
      if (uiC1 && request.url().startsWith('https://smoke.invalid/') && request.postData()) {
        const data = JSON.parse(request.postData());
        const prompt = [data.instructions, data.input].filter(Boolean).join('\n\n');
        if (prompt.includes('Обсуди с учеником форму конкретного слова')) {
          discussions.push({ input: JSON.parse(data.input.slice(data.input.indexOf('{'))), respond: text => request.respond({
            status: 200, headers, contentType: 'application/json', body: smokeAiHubReply(text),
          }) });
          return;
        }
      }
      if (generationOnly && request.url().startsWith('https://smoke.invalid/') && request.postData()) {
        const { input } = JSON.parse(request.postData());
        const stage = input?.split('\n')[0];
        if (generationMode === 'hold' && stage === 'COMPOSE_SENTENCES') return void held.push(request);
        if (generationMode === 'quota') {
          return void request.respond({ status: 429, headers, contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'FREE_QUOTA_EXCEEDED' } }) });
        }
        const items = stage === 'AUDIT_SENTENCE_CARDS'
          ? [{ taskId: 'task-1', natural: true, translation: true, roles: true, morphology: true, chain: true, reason: '' }]
          : [newCard];
        if (stage === 'AUDIT_SENTENCE_CARDS') generationMode = 'quota';
        return void request.respond({ status: 200, headers, contentType: 'application/json',
          body: JSON.stringify({ status: 'completed', model: 'test-model', output_text: JSON.stringify({ items }) }) });
      }
      if (wordFormOnly && request.url().startsWith('https://datasets-server.huggingface.co/search?')) {
        return void request.respond({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({
          rows: [{ row_idx: 7, row: { X: 'Кеше кешке қатты жаңбыр жауды.', y: 'Вчера вечером шёл сильный дождь.',
            X_lang: 'kaz_Cyrl', y_lang: 'rus_Cyrl', Similarity: 0.9 } }],
        }) });
      }
      if (wordFormOnly && request.url().startsWith('https://smoke.invalid/') && request.postData()) {
        const body = JSON.parse(request.postData());
        const prompt = [body.instructions, body.input].filter(Boolean).join('\n\n');
        const kind = prompt.includes('Ответь по-русски и только JSON') ? 'structured' :
          prompt.includes('Формат — ровно два коротких пункта') ? 'text' : undefined;
        if (kind) {
          wordFormRequests.push(kind);
          const answer = wordFormRequests.length === 1 ? 'Сломанный JSON' : JSON.stringify({
            translation: 'сильно',
            analyses: [{ lemma: 'қатты', words: [[{ text: 'қатты', label: 'наречие' }]],
              meaning: 'Уточняет, как шёл дождь.' }],
          });
          return void request.respond({ status: 200, headers, contentType: 'application/json', body: smokeAiHubReply(answer) });
        }
      }
      if (request.postData()?.includes('COMPOSE_SENTENCES')) return void held.push(request);
      void request.respond({ status: 503, headers, contentType: 'application/json', body: '{"error":"Offline test","retryable":false}' });
    });
    await page.evaluateOnNewDocument(({ kazakhCard, kazakhGrammar, tableLayout }) => {
      localStorage.setItem('papanda-onboarded', '1');
      if (localStorage.getItem('trainer-fixture')) return;
      const sentence = (id, language, tokens, createdAt) => ({ id, language, source: 'generated', createdAt,
        sentence: tokens.map(t => t[0]).join(' ') + '.', literalTranslation: 'Перевод примера.', learningGoal: 'Найдите сказуемое.',
        words: tokens.map(([text, role]) => ({ text, role, label: role, translation: 'перевод', parts: [text], dictionary_form: text.toLowerCase(), is_in_my_dict: false, clauseIndex: 0 })) });
      const englishCard = sentence('tap-a', 'English', [['Birds', 'Subject'], ['can', 'Predicate'], ['fly', 'Predicate']], Date.now() + 60000);
      localStorage.setItem('papanda-storage', JSON.stringify({ version: 0, state: {
        userWordProgress: {}, activeLanguages: kazakhCard || kazakhGrammar ? ['kz'] : ['en', 'it'],
        generatedSentences: kazakhGrammar ? [] : kazakhCard ? [kazakhCard] : tableLayout ? [englishCard] : [
          englishCard,
          sentence('tap-b', 'English', [['Dogs', 'Subject'], ['run', 'Predicate']], Date.now() + 60000),
          sentence('tap-old', 'English', [['Cats', 'Subject'], ['sleep', 'Predicate']], 1),
          sentence('tap-it', 'Italiano', [['Luca', 'Subject'], ['legge', 'Predicate']], 1),
        ],
      } }));
      localStorage.setItem('trainer-fixture', '1');
    }, { kazakhGrammar, tableLayout, kazakhCard: wordFormOnly || uiB ? kazakhRain : predicateOnly ? kazakhNegative : null });
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'domcontentloaded' });
    await configureSmokeAiHub(page);
    const click = async label => {
      await page.evaluate(label => {
        const node = [...document.querySelectorAll('div')].filter(el => el.textContent === label && el.getBoundingClientRect().height > 0).at(-1);
        if (!node) throw Error('No element: ' + label);
        node.click();
      }, label);
    };
    const body = () => page.$eval('body', el => el.innerText);
    const hidden = () => page.$$eval('[aria-label^="Раскрыть блок"]', els => els.length);
    const revealLabel = () => page.$eval('[data-testid="trainer-reveal"]', el => el.textContent);
    const nextWorkout = '[data-testid="trainer-next-workout"]';
    const waitForPosition = label => page.waitForFunction(label =>
      document.querySelector('[data-testid="trainer-position"]').textContent === label, {}, label);
    const studyDot = () => page.$eval('[data-testid="trainer-study-status"]', el => ({
      label: el.getAttribute('aria-label'), color: getComputedStyle(el).backgroundColor,
    }));
    const swipe = async (selector, dx, dy, steps = 1) => {
      const { x, y } = await page.$eval(selector, (el, dx) => {
        const rect = el.getBoundingClientRect();
        return { x: rect.x + rect.width * (dx < 0 ? 0.8 : 0.2), y: rect.y + rect.height / 2 };
      }, dx);
      await page.touchscreen.touchStart(x, y);
      for (let step = 1; step <= steps; step++) await page.touchscreen.touchMove(x + dx * step / steps, y + dy * step / steps);
      await page.touchscreen.touchEnd();
    };
    const translationVisible = () => page.$$eval('[data-testid^="trainer-block-"]', els =>
      els.length > 0 && els.every(el => [...el.querySelectorAll('*')].some(node =>
        node.textContent === 'перевод' && getComputedStyle(node).opacity === '1')));
    const blockRects = () => page.$$eval('[data-testid^="trainer-block-"]', els => els.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height].map(value => Math.round(value));
    }));
    const tapBackground = async () => {
      const point = await page.$eval('[data-testid="trainer-position"]', el => {
        const row = el.parentElement;
        row.scrollIntoView({ block: 'nearest' });
        const { right, top, height } = row.getBoundingClientRect();
        return { x: right - 8, y: top + height / 2 };
      });
      await page.touchscreen.tap(point.x, point.y);
    };
    const assertClauseFrames = async () => {
      const frames = await page.$$eval('[data-testid^="trainer-block-"]', blocks => blocks.map(block => {
        const frame = getComputedStyle(block.parentElement);
        const card = getComputedStyle(block);
        const dashedUnit = block.parentElement.dataset.testid?.startsWith('trainer-predicate-')
          || block.parentElement.dataset.testid?.startsWith('trainer-article-');
        return { index: Number(block.dataset.testid.split('-').at(-1)),
          framed: !dashedUnit && parseFloat(frame.borderTopWidth) > 0 && parseFloat(card.borderTopWidth) > 0,
          color: frame.borderTopColor, revealed: block.getAttribute('aria-label').startsWith('Объяснить форму слова:') };
      }));
      assert.equal(frames.length, 10);
      for (const frame of frames) {
        assert.equal(frame.framed, frame.index >= 6, `Block ${frame.index}: second-clause double frames must remain visible before and after reveal`);
        if (frame.index >= 6) assert.equal(frame.color, frame.revealed
          ? ({ 6: 'rgb(100, 116, 139)', 7: 'rgb(16, 185, 129)', 8: 'rgb(59, 130, 246)', 9: 'rgb(239, 68, 68)' })[frame.index]
          : 'rgb(148, 163, 184)', 'Hidden frames show the clause boundary; revealed frames show the role color');
      }
    };
    const openMenu = async () => {
      await page.click('[data-testid="sentence-options"]');
      await page.waitForSelector('[data-testid="trainer-cache-stats"]', { visible: true });
      await new Promise(resolve => setTimeout(resolve, 350)); // Let the modal fade finish before screenshots.
    };
    const closeMenu = async () => {
      await page.click('[aria-label="Закрыть меню"]');
      await page.waitForSelector('[aria-modal="true"]', { hidden: true });
    };
    if (uiB) {
      await require('./smoke-ui-01b.cjs')(page, { baseline, click, hidden, tapBackground, swipe, kazakhRain });
      assert.deepEqual(errors, []);
      return;
    }
    if (uiC1) {
      await require('./smoke-ui-01c1.cjs')(page, { discussions });
      assert.deepEqual(errors, []);
      return;
    }
    if (uiD3) {
      await require('./smoke-ui-01d3.cjs')(page);
      assert.deepEqual(errors, []);
      return;
    }
    if (uiD2) {
      await require('./smoke-ui-01d2.cjs')(page);
      assert.deepEqual(errors, []);
      return;
    }
    if (uiD1) {
      await require('./smoke-ui-01d1.cjs')(page);
      assert.deepEqual(errors, []);
      return;
    }
    if (uiC2) {
      await require('./smoke-ui-01c2.cjs')(page, { discussions });
      assert.deepEqual(errors, []);
      return;
    }
    if (tableLayout) {
      await require('./smoke-trainer-table-layout.cjs')(page, {
        baseline, click, openMenu, hidden, kazakhNegative, kazakhRain,
      });
      assert.deepEqual(errors, []);
      return;
    }
    await openTrainer(page);
    if (kazakhGrammar) {
      await page.waitForSelector('[data-testid="trainer-block-0"]');
      await openMenu();
      await closeMenu();
      for (let i = 0; i < 20 && await hidden(); i++) await page.click('[data-testid="trainer-reveal"]');
      assert.equal(await hidden(), 0);
      await page.click('[data-testid="sentence-syntax-links"]');
      await page.waitForSelector('[data-testid="kazakh-syntax-overlay"]', { visible: true });
      await page.click('[data-testid="trainer-block-0"]');
      await page.waitForSelector('[data-testid="kazakh-context-form"]', { visible: true });
      await page.waitForSelector('[data-testid="kazakh-morpheme-matrix"]', { visible: true });
      console.log('PASS: Kazakh syntax and morphology are available from the regular trainer.');
      assert.deepEqual(errors, []);
      return;
    }
    if (generationOnly) {
      await page.waitForSelector('[data-testid="trainer-block-0"]');
      await openMenu();
      await page.waitForSelector('[data-testid="trainer-cancel-generation"]');
      assert.ok(held.length > 0, 'Automatic generation must reach Hub');
      await page.click('[data-testid="trainer-cancel-generation"]');
      await page.waitForFunction(() => document.body.innerText.includes('Генерация отменена'));
      generationMode = 'success';
      await click('Сгенерировать ещё (ИИ)');
      await page.waitForFunction(() => document.body.innerText.includes('Дневной лимит бесплатных токенов исчерпан'));
      await page.waitForFunction(sentence => {
        const state = JSON.parse(localStorage.getItem('papanda-storage')).state;
        return state.generatedSentences.filter(card => card.sentence === sentence && card.generationSource === 'OpenAI · test-model').length === 1;
      }, {}, newCard.sentence);
      await openMenu();
      await click('Сгенерировать ещё (ИИ)');
      await page.waitForFunction(() => document.body.innerText.includes('Не удалось сгенерировать новые предложения.'));
      assert.deepEqual(errors, []);
      console.log('PASS: automatic generation, cancellation, manual retry, partial persistence, model attribution and visible quota failure.');
      return;
    }
    if (wordFormOnly) {
      await checkWordForm(page, root, { click, wordFormRequests });
      assert.deepEqual(errors, []);
      console.log('PASS: syntax links, matrix at 320px, morphemes, formation, variants, contextual rules, corpus reading, and Settings.');
      return;
    }
    if (predicateOnly) {
      await checkPredicateFrame(page, root, { click, openMenu, blockRects, hidden });
      assert.deepEqual(errors, []);
      console.log('PASS: shared predicate frame without captions in card and table layouts at 320px.');
      return;
    }
    await page.waitForSelector('[data-testid="trainer-block-0"]');
    const first = await page.$eval('[data-testid="trainer-sentence-text"]', el => el.textContent);
    const count = await hidden();
    const beforeReveal = await blockRects();
    const newDot = { label: 'Новое предложение', color: 'rgb(194, 65, 12)' };
    const studiedDot = { label: 'Предложение изучено', color: 'rgb(21, 128, 61)' };
    assert.deepEqual(await studyDot(), newDot);
    assert.ok(count >= 2);
    assert.ok(!(await body()).includes('Найдите'));
    assert.ok(!(await body()).includes('свайп для смены'));
    await page.tap('[data-testid="trainer-block-1"]');
    await page.waitForFunction(() => !document.querySelector('[data-testid="trainer-block-1"]').getAttribute('aria-label').startsWith('Раскрыть'));
    assert.equal(await hidden(), count - 1, 'Tap must reveal only that block, even if two words share a role');
    assert.deepEqual(await blockRects(), beforeReveal, 'Revealing a block must preserve every block position and size');
    assert.ok(await page.$('[data-testid="trainer-block-0"][aria-label="Раскрыть блок 1"]'));
    assert.ok(!(await body()).includes('Перевод примера.'));
    assert.equal(await translationVisible(), false, 'A partial reveal must not show the final translation');
    assert.deepEqual(await studyDot(), newDot);
    await swipe('[data-testid="trainer-block-0"]', -54, 16);
    await waitForPosition('2 / 5');
    await page.waitForFunction(first => document.querySelector('[data-testid="trainer-sentence-text"]').textContent !== first, {}, first);
    assert.equal(await translationVisible(), false);
    assert.equal(await page.$eval('[data-testid="trainer-position"]', el => el.textContent), '2 / 5');
    await swipe('[data-testid="trainer-sentence-text"]', 74, -18, 6);
    await waitForPosition('1 / 5');
    await page.waitForFunction(first => document.querySelector('[data-testid="trainer-sentence-text"]').textContent === first, {}, first);
    assert.equal(await hidden(), count);
    for (let i = 0; i < count && await hidden() > 0; i++) await page.click('[data-testid="trainer-reveal"]');
    assert.equal(await hidden(), 0);
    assert.deepEqual(await studyDot(), studiedDot);
    assert.equal(await revealLabel(), 'Перевод');
    assert.equal(await translationVisible(), false);
    await page.click('[data-testid="trainer-reveal"]');
    assert.equal(await hidden(), 0, 'Final translation step must keep all blocks revealed');
    assert.equal(await translationVisible(), true);
    const translatedRects = await blockRects();
    assert.deepEqual(translatedRects.map(rect => rect.slice(2)), beforeReveal.map(rect => rect.slice(2)), 'Translation must preserve block dimensions');
    assert.equal(await page.$eval('[data-testid="trainer-translation"]', el => el.textContent), 'Перевод примера.');
    assert.equal(await revealLabel(), 'Повторить с 1 шага');
    assert.equal(await page.$(nextWorkout), null, 'Completing a card does not offer a new tour');
    assert.ok(await page.$eval('[data-testid="trainer-reveal"]', el => {
      const { width, height } = el.getBoundingClientRect();
      return width < innerWidth * 0.6 && height >= 44 && height <= 48;
    }), 'Even the longest reveal label fits the compact footer');
    await page.click('[data-testid="trainer-reveal"]');
    assert.equal(await hidden(), count);
    assert.deepEqual(await studyDot(), studiedDot);
    assert.equal(await translationVisible(), false, 'Restart must also hide translation');
    await page.click('[data-testid="trainer-next"]');
    await waitForPosition('2 / 5');
    assert.deepEqual(await studyDot(), newDot);
    await page.click('[data-testid="trainer-previous"]');
    await waitForPosition('1 / 5');
    assert.deepEqual(await studyDot(), studiedDot);
    await tapBackground();
    assert.ok(await hidden() < count, 'Blank-space tap must advance a role-group');
    for (let i = 0; i < count && await hidden() > 0; i++) await tapBackground();
    assert.equal(await hidden(), 0);
    assert.equal(await revealLabel(), 'Перевод');
    await tapBackground();
    assert.equal(await hidden(), 0);
    assert.equal(await translationVisible(), true, 'Blank-space tap must show the final translation');
    await tapBackground();
    assert.equal(await hidden(), count, 'Blank-space tap must restart after translation');
    assert.equal(await translationVisible(), false);
    await page.waitForFunction(() => document.body.innerText.includes('Объяснить структуру'));
    for (const width of [320, 430]) {
      await page.setViewport({ width, height: 740, hasTouch: true, isMobile: true });
      for (const selector of ['[data-testid="trainer-next"]', '[data-testid="trainer-previous"]', '[data-testid="trainer-reveal"]', '[data-testid="trainer-block-0"]']) {
        assert.ok(await page.$eval(selector, el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 44; }));
      }
      assert.ok(!(await body()).includes('Отменить генерацию'), 'Background generation controls belong in the menu');
      await page.screenshot({ path: path.join(root, `trainer-${width}.png`) });
      await openMenu();
      assert.ok(!(await body()).includes('Новая тренировка предложений'));
      const stats = await page.$eval('[data-testid="trainer-cache-stats"]', el => el.innerText);
      for (const text of ['В кеше: 3', 'Создано за сеанс: 2', 'В очереди разбора: 3', 'Кеш всех языков: 4']) assert.ok(stats.includes(text), stats);
      await page.screenshot({ path: path.join(root, `trainer-menu-${width}.png`) });
      await closeMenu();
    }
    await openMenu();
    await click('Режим: Таблица');
    await page.waitForSelector('[aria-modal="true"]', { hidden: true });
    await page.tap('[data-testid="trainer-block-1"]');
    assert.equal(await hidden(), count - 1);
    await page.screenshot({ path: path.join(root, 'trainer-table.png') });
    await openMenu();
    await click('Режим: Карточки');
    await page.waitForSelector('[aria-modal="true"]', { hidden: true });
    assert.equal(await hidden(), count - 1);
    for (let position = 2; position <= 5; position++) {
      await page.click('[data-testid="trainer-next"]');
      await waitForPosition(`${position} / 5`);
    }
    assert.equal(await page.$(nextWorkout), null, 'The last card still belongs to the current tour');
    await page.click('[data-testid="trainer-next"]');
    await page.waitForSelector(nextWorkout, { visible: true });
    assert.equal(await page.$eval(nextWorkout, el => el.textContent), 'Следующий тур');
    await click('Закрыть');
    await page.waitForSelector(nextWorkout, { hidden: true });
    await waitForPosition('5 / 5');
    await page.click('[data-testid="trainer-next"]');
    await page.waitForSelector(nextWorkout, { visible: true });
    await page.click(nextWorkout);
    await page.waitForSelector(nextWorkout, { hidden: true });
    await waitForPosition('1 / 5');
    await click('Italiano');
    await page.waitForFunction(() => document.querySelector('[data-testid="trainer-sentence-text"]').textContent === 'Luca legge.');
    await waitForPosition('1 / 5');
    assert.equal(await hidden(), 2);
    assert.equal(await page.$eval('[data-testid="trainer-previous"]', el => el.getAttribute('aria-disabled')), 'true');
    const italianTour = [];
    for (let position = 1; position <= 5; position++) {
      await waitForPosition(`${position} / 5`);
      italianTour.push(await page.evaluate(() => ({
        text: document.querySelector('[data-testid="trainer-sentence-text"]').textContent,
        complex: [...document.querySelectorAll('[data-testid^="trainer-block-"]')].some(block => {
          const parent = block.parentElement;
          const dashedUnit = parent.dataset.testid?.startsWith('trainer-predicate-')
            || parent.dataset.testid?.startsWith('trainer-article-');
          return !dashedUnit && parseFloat(getComputedStyle(parent).borderTopWidth) > 0;
        }),
      })));
      if (position < 5) await page.click('[data-testid="trainer-next"]');
    }
    assert.equal(new Set(italianTour.map(card => card.text)).size, 5);
    assert.ok(italianTour.some(card => card.complex), 'Italian tour includes a complex sentence even with only a short AI card cached');
    assert.ok(italianTour.some(card => !card.complex && card.text.trim().split(/\s+/).length > 5));
    assert.equal(await page.$eval('[data-testid="trainer-next"]', el => el.getAttribute('aria-label')), 'Завершить тренировку');
    await openMenu();
    assert.ok((await page.$eval('[data-testid="trainer-cache-stats"]', el => el.innerText)).includes('В кеше: 1'));
    await page.waitForSelector('[data-testid="trainer-cancel-generation"]');
    await page.click('[data-testid="trainer-cancel-generation"]');
    await page.waitForFunction(() => document.body.innerText.includes('Генерация отменена'));
    assert.deepEqual(errors, []);
    assert.ok(held.length > 0, 'Generation must actually be in flight during card interaction');
    await closeMenu();
    // The saved annotation incorrectly places “because” in the first clause.
    const longFixture = await page.evaluateOnNewDocument(kazakhCard => {
      const saved = JSON.parse(localStorage.getItem('papanda-storage'));
      saved.state.activeLanguages = ['en', 'it', 'kz'];
      saved.state.generatedSentences = [{
        id: 'layout-long', language: 'English', source: 'generated', createdAt: Date.now() + 60000,
        sentence: 'The thirsty man drinks cold water because the sun shines.',
        literalTranslation: 'Мужчина, испытывающий жажду, пьёт холодную воду, потому что светит солнце.',
        words: [
          ['The', 'Attribute', 'этот'], ['thirsty', 'Attribute', 'испытывающий жажду'],
          ['man', 'Subject', 'мужчина'], ['drinks', 'Predicate', 'пьёт'],
          ['cold', 'Attribute', 'холодную'], ['water', 'Object', 'воду'],
          ['because', 'Conjunction', 'потому что'], ['the', 'Attribute', 'это'],
          ['sun', 'Subject', 'солнце'], ['shines', 'Predicate', 'светит'],
        ].map(([text, role, translation], index) => ({ text, role, label: role, translation, parts: [text],
          dictionary_form: text, is_in_my_dict: false, clauseIndex: index >= 7 ? 1 : 0 })),
      }, kazakhCard];
      localStorage.setItem('papanda-storage', JSON.stringify(saved));
    }, kazakhNegative);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.removeScriptToEvaluateOnNewDocument(longFixture.identifier);
    await openTrainer(page);
    await page.waitForSelector('[data-testid="trainer-block-9"]');
    await assertClauseFrames();
    for (const [width, height] of [[320, 640], [390, 740]]) {
      await page.setViewport({ width, height, hasTouch: true, isMobile: true });
      await page.$eval('[data-testid="trainer-block-9"]', el => el.scrollIntoView({ block: 'center' }));
      assert.ok(await page.$eval('[data-testid="trainer-block-9"]', el => {
        const r = el.getBoundingClientRect();
        const footer = document.querySelector('[data-testid="trainer-reveal"]').getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.bottom < footer.top;
      }), 'Long exercises must scroll to the last block above the fixed actions');
      await page.screenshot({ path: path.join(root, `trainer-long-${width}.png`) });
    }
    await page.$eval('[data-testid="trainer-block-0"]', el => el.scrollIntoView({ block: 'start' }));
    await page.click('[data-testid="trainer-reveal"]');
    assert.equal(await page.$$eval('[data-testid^="trainer-block-"]', els => els.length), 10, 'All cards remain present throughout the exercise');
    assert.ok(await page.$('[data-testid="trainer-block-3"][aria-label="Объяснить форму слова: drinks"]'), 'First step reveals the predicate, not the first word');
    assert.ok(await page.$('[data-testid="trainer-block-0"][aria-label="Раскрыть блок 1"]'), 'Other cards remain closed');
    await assertClauseFrames();
    assert.equal(await page.$$eval('[data-testid="trainer-sentence-text"] [role="button"]', els => els.length), 0, 'The original sentence is plain text');
    await page.screenshot({ path: path.join(root, 'trainer-long-first-step.png') });
    while (await hidden() > 0) await page.click('[data-testid="trainer-reveal"]');
    await page.click('[data-testid="trainer-reveal"]');
    await assertClauseFrames();
    await page.waitForFunction(() => {
      const translation = document.querySelector('[data-testid="trainer-translation"]')?.getBoundingClientRect();
      const footer = document.querySelector('[data-testid="trainer-reveal"]').getBoundingClientRect();
      return translation && translation.bottom <= footer.top - 6;
    });
    await page.screenshot({ path: path.join(root, 'trainer-long-revealed.png') });
    await openMenu();
    await click('Режим: Таблица');
    await page.waitForSelector('[aria-modal="true"]', { hidden: true });
    await assertClauseFrames();
    for (const width of [320, 390]) {
      await page.setViewport({ width, height: 740, hasTouch: true, isMobile: true });
      const rows = await page.$$eval('[data-testid^="trainer-role-"]', rows => rows.map(row => {
        const label = row.firstElementChild.getBoundingClientRect();
        const button = row.querySelector('[role="button"]').getBoundingClientRect();
        return { separated: button.top >= label.bottom + 4, withinScreen: label.left >= 0 && label.right <= innerWidth && button.right <= innerWidth };
      }));
      assert.equal(rows.length, 10);
      assert.ok(rows.every(row => row.separated && row.withinScreen), 'Dictionary actions must not overlap role labels or leave the screen');
    }
    await page.click('[data-testid="trainer-reveal"]');
    assert.equal(await hidden(), 10);
    await assertClauseFrames();
    await page.tap('[data-testid="trainer-block-9"]');
    assert.equal(await hidden(), 9);
    await assertClauseFrames();
    await page.screenshot({ path: path.join(root, 'trainer-table-clause-frames.png') });
    await page.evaluate(() => document.querySelector('[data-testid="trainer-sentence-text"]').scrollIntoView({ block: 'start' }));
    await swipe('[data-testid="trainer-block-0"]', 14, -120, 10);
    await page.waitForFunction(() => {
      let node = document.querySelector('[data-testid="trainer-step-surface"]');
      while (node && getComputedStyle(node).overflowY !== 'auto') node = node.parentElement;
      return node?.scrollTop > 100;
    });
    await waitForPosition('1 / 5');
    assert.equal(await hidden(), 9, 'Scrolling must not reveal a block');
    await openMenu();
    await click('Режим: Карточки');
    await page.waitForSelector('[aria-modal="true"]', { hidden: true });
    assert.equal(await hidden(), 9);
    await assertClauseFrames();
    await click('Қазақша');
    await checkPredicateFrame(page, root, { click, openMenu, blockRects, hidden });
    const question = {
      id: 'trainer-separated-predicate', language: 'English', sentence: 'Did you buy it?',
      source: 'generated', createdAt: Date.now() + 60000,
      words: [['Did', 'Predicate', 'вспомогательный глагол'], ['you', 'Subject', 'ты'],
        ['buy', 'Predicate', 'купить'], ['it', 'Object', 'это']].map(([text, role, translation]) => ({
        text, role, translation, label: role, parts: [text], dictionary_form: text.toLowerCase(),
        is_in_my_dict: false, clauseIndex: 0,
      })),
    };
    const questionFixture = await page.evaluateOnNewDocument(card => {
      localStorage.setItem('papanda-storage', JSON.stringify({
        version: 0, state: { userWordProgress: {}, activeLanguages: ['en'], generatedSentences: [card] },
      }));
    }, question);
    try { await page.reload({ waitUntil: 'domcontentloaded' }); }
    finally { await page.removeScriptToEvaluateOnNewDocument(questionFixture.identifier); }
    await openTrainer(page);
    await page.waitForSelector('[data-testid="trainer-predicate-0"]');
    assert.equal(await page.$('[data-testid^="trainer-predicate-meaning-"]'), null,
      'Dashed frames must not contain captions');
    const assertQuestionOrder = async () => {
      const indices = await page.$$eval('[data-testid^="trainer-block-"]', nodes =>
        nodes.map(node => Number(node.dataset.testid.split('-').at(-1))));
      assert.deepEqual(indices, [0, 1, 2, 3], 'Parts of a split predicate must keep the sentence word order');
      assert.equal(await page.$('[data-testid="trainer-predicate-0"] [data-testid="trainer-block-1"]'), null);
      assert.equal(await page.$('[data-testid="trainer-predicate-2"] [data-testid="trainer-block-1"]'), null);
    };
    await assertQuestionOrder();
    await page.click('[data-testid="trainer-reveal"]');
    await page.waitForFunction(() => {
      const frame = document.querySelector('[data-testid="trainer-predicate-0"]');
      return frame && getComputedStyle(frame).borderTopColor === 'rgb(239, 68, 68)';
    });
    await assertQuestionOrder();
    await openMenu();
    await click('Режим: Таблица');
    await page.waitForSelector('[aria-modal="true"]', { hidden: true });
    await assertQuestionOrder();
    assert.deepEqual(errors, []);
    console.log('PASS: horizontal swipes, vertical scrolling, study status, per-block and blank-space taps, grouped reveal → translation → restart, previous/next reset, card/table modes, shared predicate and double clause frames, language/cache stats, quiet background generation and menu cancellation; 320/430px.');
  } catch (error) {
    if (page) { console.error((await bodyText(page)).slice(-3500)); await page.screenshot({ path: path.join(root, 'trainer-failure.png') }); }
    throw error;
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function checkWordForm(page, root, { click, wordFormRequests }) {
  const modal = '[data-testid="word-form-modal"]';
  const openForm = async index => {
    const block = `[data-testid="trainer-block-${index}"]`;
    const revealed = `${block}[aria-label^="Объяснить форму слова:"]`;
    if (!await page.$(revealed)) {
      await page.click(block);
      await page.waitForSelector(revealed);
    }
    await page.click(block);
    await page.waitForSelector(modal, { visible: true });
    await page.waitForFunction(selector => {
      let node = document.querySelector(selector);
      if (!node) return false;
      while (node) {
        if (Number(getComputedStyle(node).opacity) < 1) return false;
        node = node.parentElement;
      }
      return true;
    }, {}, modal);
  };
  const closeForm = async () => {
    await click('Закрыть');
    await page.waitForSelector(modal, { hidden: true });
  };
  await page.waitForFunction(sentence => document.querySelector('[data-testid="trainer-sentence-text"]')?.textContent === sentence,
    {}, kazakhRain.sentence);
  assert.doesNotMatch(await page.$eval('body', node => node.innerText), /Синтаксические связи/u);
  await openForm(2);
  const partTexts = () => page.$$eval('[data-testid^="grammar-morpheme-text-"]', nodes =>
    nodes.map(node => node.textContent).filter(part => part !== '—'));
  assert.deepEqual(await partTexts(), ['жау', 'ды', '∅']);
  const formText = () => page.$eval(modal, node => node.innerText);
  assert.match(await formText(), /Словарная форма · жауу/u);
  assert.deepEqual(wordFormRequests, []);
  assert.equal(await page.$eval('[data-testid="grammar-word"]', node => node.textContent), 'жауды,');
  await page.screenshot({ path: path.join(root, 'trainer-word-form-verb.png') });
  await page.click('[data-testid="grammar-morpheme-0-3"]');
  await page.waitForSelector('[data-testid="grammar-detail"]', { visible: true });
  await page.click('[data-testid="grammar-detail-close"]');
  await page.click('[data-testid="word-study-section-formation"]');
  const formation = '[data-testid="word-form-formation"]';
  await page.waitForSelector(formation);
  assert.match(await page.$eval(formation, node => node.innerText), /жау/u);
  await click('Далее');
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText.includes('жауды'), {}, formation);
  await page.click('[data-testid="word-study-section-rules"]');
  await page.evaluate(selector => [...document.querySelector(selector).querySelectorAll('[role="button"]')]
    .find(node => node.textContent === 'Все варианты').click(), modal);
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText.includes('-ті'), {}, modal);
  assert.match(await formText(), /Казахская форма не сообщает род/u);
  await page.click('[data-testid="word-study-section-discussion"]');
  assert.ok((await formText()).includes(kazakhRain.sentence));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

  await closeForm();
  await openForm(1);
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText.includes('Повторить объяснение'), {}, modal);
  assert.match(await formText(), /ИИ вернул ответ, который не удалось прочитать/u);
  assert.deepEqual(wordFormRequests, ['structured'], 'A malformed structured response must not start a prose request');
  await click('Повторить объяснение');
  const waitForSuggestion = () => page.waitForFunction(selector =>
    document.querySelector(selector)?.innerText.includes('Границы и значения предложены ИИ'), {}, modal);
  await waitForSuggestion();
  assert.deepEqual(wordFormRequests, ['structured', 'structured']);
  await closeForm();
  await openForm(1);
  await waitForSuggestion();
  assert.deepEqual(wordFormRequests, ['structured', 'structured'], 'Reopening must reuse the compatible reply');
  await closeForm();

  await openForm(0);
  assert.deepEqual(await partTexts(), ['жаңбыр', '∅']);
  assert.match(await formText(), /Подлежащее/u);
  const rootFits = await page.$eval('[data-testid="grammar-morpheme-text-0-0"]', node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return Array.from(range.getClientRects()).filter(rect => rect.width > 0).length === 1;
  });
  assert.ok(rootFits, 'The complete root must fit on one line at the standard font size');
  await page.screenshot({ path: path.join(root, 'trainer-word-form-subject.png') });
  await closeForm();

  for (let i = 0; i < 12 && !(await page.$('[data-testid="sentence-syntax-links"]')); i++) {
    await page.click('[data-testid="trainer-reveal"]');
  }
  await click('Синтаксические связи');
  assert.match(await page.$eval('body', node => node.innerText), /Бірақ сопоставляет две основы/u);
  await click('Скрыть связи');
  assert.doesNotMatch(await page.$eval('body', node => node.innerText), /Бірақ сопоставляет две основы/u);
  await page.click('[data-testid="trainer-block-2"]');
  await page.waitForSelector(modal, { visible: true });
  await page.click('[data-testid="word-study-section-examples"]');
  await click('Та же словоформа');
  await page.waitForFunction(selector => document.querySelector(selector)?.innerText.includes('Дословная строка корпуса'), {}, modal);
  await click('Открыть в чтении и разборе');
  await page.waitForFunction(() => document.body.innerText.includes('Кеше кешке қатты жаңбыр жауды.') &&
    document.body.innerText.includes('SagiAbd/KazLit-Parallel'));
  await click('Назад');
  await page.waitForSelector('[data-testid="sentence-options"]', { visible: true });
  // UI-01E1: the return chain leads back into the word card, and a word-context visit leaves the reader's place alone.
  await page.waitForSelector(modal, { visible: true });
  assert.match(await formText(), /Та же словоформа/u);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('papanda-corpus-reading') || '{}')?.state?.lastPlace), undefined);
  await closeForm();
  await openSettings(page);
  await page.waitForFunction(() => document.body.innerText.includes('Изучаемые языки'));
  assert.equal(await page.$('[data-testid="book-entry"]'), null);
}

async function checkPredicateFrame(page, root, { click, openMenu, blockRects, hidden }) {
  await page.waitForFunction(sentence => document.querySelector('[data-testid="trainer-sentence-text"]')?.textContent === sentence,
    {}, kazakhNegative.sentence);
  await page.setViewport({ width: 320, height: 740, hasTouch: true, isMobile: true });
  const predicateFrame = '[data-testid="trainer-predicate-4"]';
  const frameColor = () => page.$eval(predicateFrame, node => getComputedStyle(node).borderTopColor);
  const frameCaption = () => page.$eval(predicateFrame, node => node.innerText);
  const relativeBlockRects = async () => {
    const rects = await blockRects();
    return rects.map(([x, y, width, height]) => [x, y - rects[0][1], width, height]);
  };
  const hiddenPredicateRects = await relativeBlockRects();
  assert.equal(await page.$('[data-testid^="trainer-predicate-meaning-"]'), null,
    'Dashed frames must not contain captions');
  assert.doesNotMatch(await frameCaption(), /Сказуемое целиком|называет/u);
  assert.equal(await frameColor(), 'rgba(0, 0, 0, 0)');
  await page.click('[data-testid="trainer-block-4"]');
  assert.equal(await frameColor(), 'rgba(0, 0, 0, 0)', 'A partly open unit keeps the frame invisible');
  await page.click('[data-testid="trainer-block-5"]');
  assert.equal(await frameColor(), 'rgb(239, 68, 68)');
  assert.deepEqual(await relativeBlockRects(), hiddenPredicateRects);
  const assertPredicateFrame = async () => {
    assert.doesNotMatch(await frameCaption(), /Сказуемое целиком|называет/u);
    assert.deepEqual(await page.$$eval(`${predicateFrame} [data-testid^="trainer-block-"]`, nodes => nodes.map(node => node.dataset.testid)),
      ['trainer-block-4', 'trainer-block-5']);
    assert.ok(await page.$eval(predicateFrame, node => {
      const rect = node.getBoundingClientRect();
      const css = getComputedStyle(node);
      return rect.left >= 0 && rect.right <= innerWidth && css.borderTopStyle === 'dashed' && css.borderTopColor === 'rgb(239, 68, 68)';
    }));
  };
  await assertPredicateFrame();
  for (let step = 0; step < kazakhNegative.words.length && await hidden(); step++) {
    await page.click('[data-testid="trainer-reveal"]');
  }
  assert.equal(await hidden(), 0);
  await page.click('[data-testid="trainer-reveal"]');
  await page.$eval(predicateFrame, node => node.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(root, 'trainer-predicate-cards.png') });
  await openMenu();
  await click('Режим: Таблица');
  await page.waitForSelector('[aria-modal="true"]', { hidden: true });
  await assertPredicateFrame();
  assert.ok(await page.$eval('[data-testid="trainer-role-4"]', node => {
    const label = node.firstElementChild;
    return label.getBoundingClientRect().height <= parseFloat(getComputedStyle(label).lineHeight);
  }), 'The predicate role label must fit on one line at the standard font size');
  await page.$eval(predicateFrame, node => node.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(root, 'trainer-predicate-table.png') });
}
const bodyText = page => page.$eval('body', el => el.innerText);
main().catch(error => { console.error(error); process.exitCode = 1; });
