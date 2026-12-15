// Run after: npx expo export --platform web --output-dir dist-audit
// Uses an isolated browser profile and blocks external requests.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { configureSmokeAiHub, smokeAiHubReply } = require('./smoke-navigation.cjs');

async function main() {
  const root = process.env.SMOKE_BUNDLE_DIR
    ? path.resolve(__dirname, '..', process.env.SMOKE_BUNDLE_DIR)
    : path.resolve(__dirname, process.argv[2] || '../dist-audit');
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
    page.on('dialog', dialog => dialog.accept());
    let auditMode = 'offline';
    let pendingAudit;
    let auditStarted;
    const auditReply = { status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: smokeAiHubReply({ isValid: true, issues: [] }) };
    await page.setRequestInterception(true);
    page.on('request', req => {
      if (req.url().startsWith('http://127.0.0.1:') || req.url().startsWith('data:')) return void req.continue();
      if (auditMode !== 'offline' && req.method() === 'OPTIONS') return void req.respond({ status: 200, headers: {
        'access-control-allow-origin': '*', 'access-control-allow-headers': 'Content-Type, Authorization, Idempotency-Key, X-Install-Id',
        'access-control-allow-methods': 'POST, OPTIONS' } });
      if (auditMode !== 'offline' && req.postData()?.includes('эксперт-лингвист')) {
        if (auditMode === 'success') return void req.respond(auditReply);
        pendingAudit = req;
        auditStarted();
        return;
      }
      return void req.respond({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":"Offline test","retryable":false}' });
    });
    await page.evaluateOnNewDocument(() => localStorage.setItem('papanda-onboarded', '1'));
    await page.setViewport({ width: 360, height: 780 });
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'networkidle0' });
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('papanda-storage')).state);
    const click = async text => {
      await page.waitForFunction(text => [...document.querySelectorAll('div')].some(el => el.textContent === text && el.getBoundingClientRect().height > 0), {}, text);
      await page.evaluate(text => [...document.querySelectorAll('div')].filter(el => el.textContent === text && el.getBoundingClientRect().height > 0).at(-1).click(), text);
      await new Promise(resolve => setTimeout(resolve, 200));
    };
    const openDictionary = async () => {
      await page.waitForSelector('[role="tab"][aria-label="Word Triples"]').catch(async error => {
        console.error(await page.$eval('body', el => el.innerText));
        console.error(errors);
        throw error;
      });
      await page.click('[role="tab"][aria-label="Word Triples"]');
      await page.waitForSelector('[aria-label="Открыть словарь"]');
      await page.click('[aria-label="Открыть словарь"]');
      await page.waitForSelector('input[placeholder^="Поиск по слову"]');
    };
    const seed = async data => {
      const setup = await page.evaluateOnNewDocument(data =>
        localStorage.setItem('papanda-storage', JSON.stringify({ state: { userWordProgress: {}, ...data }, version: 0 })), data);
      try { await page.reload({ waitUntil: 'networkidle0' }); }
      finally { await page.removeScriptToEvaluateOnNewDocument(setup.identifier); }
      await openDictionary();
    };
    const input = label => `input[aria-label="${label}"]`;
    const visibleField = async selector => {
      for (const element of await page.$$(selector)) if (await element.isVisible()) return element;
      throw new Error(`No visible field: ${selector}`);
    };
    const fill = async (selector, value) => {
      await page.click(selector);
      await page.keyboard.down('Control');
      await page.keyboard.press('A');
      await page.keyboard.up('Control');
      await page.keyboard.press('Backspace');
      await page.type(selector, value);
    };
    const search = async value => {
      await fill('input[placeholder^="Поиск по слову"]', value);
      await new Promise(resolve => setTimeout(resolve, 200));
    };
    const saved = () => page.waitForFunction(() => !document.body.innerText.includes('Новое слово') && !document.body.innerText.includes('Редактировать слово'));

    await seed({ activeLanguages: ['en'] });
    await search('towel');
    await (await visibleField('[aria-label="Редактировать слово"]')).click();
    await fill(input('Русский перевод'), 'махровое полотенце');
    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'papanda-storage') throw new Error('Test storage write failure');
        return setItem.call(this, key, value);
      };
      window.restoreStorageWrite = () => { Storage.prototype.setItem = setItem; };
    });
    await click('Сохранить');
    await page.waitForFunction(() => document.body.innerText.includes('Не удалось сохранить изменения на устройстве.'));
    assert.equal(await page.$eval(input('Русский перевод'), el => el.value), 'махровое полотенце');
    assert.equal((await state()).userWordProgress.towel?.custom_ru, undefined);
    await page.evaluate(() => window.restoreStorageWrite());
    await click('Повторить');
    await saved();
    await page.reload({ waitUntil: 'networkidle0' });
    await openDictionary();
    await search('towel');
    await (await visibleField('[aria-label="Редактировать слово"]')).click();
    await page.waitForFunction(selector => document.querySelector(selector)?.value === 'махровое полотенце', {}, input('Русский перевод'));
    await click('Отмена');

    await seed({ activeLanguages: ['kz'] });
    await click('+ Добавить');
    assert.ok(!(await page.$eval('body', el => el.innerText)).includes('Удалить слово'));
    assert.equal(await page.$$('input').then(elements => elements.length), 3); // search, Kazakh, Russian
    assert.equal(await page.$(input('Слово (English)')), null);
    assert.ok(!(await page.$eval('body', el => el.innerText)).includes('Слово/Ключ'));
    await click('Сохранить');
    assert.equal((await state()).customWords.length, 0, 'An empty form must not create a word');
    await page.type(input('Слово (Қазақша)'), '  алма бағы  ');
    await page.type(input('Русский перевод'), '  яблоневый сад  ');
    await page.screenshot({ path: path.join(root, 'word-entry-kz.png') });
    await click('Сохранить');
    await saved();
    let entry = (await state()).customWords[0];
    const key = entry.eng;
    assert.equal(entry.word, 'алма бағы');
    assert.equal(entry.ru, 'яблоневый сад');
    assert.deepEqual(entry.translations, { kz: 'алма бағы' });
    assert.equal(entry.source_language, 'kz');
    assert.ok(key.startsWith('user:kz:'));
    await search('алма бағы');
    await (await visibleField('[aria-label="Изменить отметку избранного"]')).click();
    await (await visibleField('[aria-label="Редактировать слово"]')).click();
    await page.waitForFunction(selector => document.querySelector(selector)?.value === 'алма бағы', {}, input('Слово (Қазақша)'));
    assert.equal(await page.$eval(input('Слово (Қазақша)'), el => el.value), 'алма бағы');
    await fill(input('Слово (Қазақша)'), 'жеміс бағы');
    await click('Сохранить');
    await saved();
    await page.reload({ waitUntil: 'networkidle0' });
    await openDictionary();
    await search('жеміс бағы');
    assert.ok((await page.$eval('body', el => el.innerText)).includes('🇰🇿 жеміс бағы'));
    assert.ok(!(await page.$eval('body', el => el.innerText)).includes(key));
    assert.equal((await state()).userWordProgress[key].is_favorite, true);

    // Adding the same form again must retain its translation and key.
    await click('+ Добавить');
    await page.type(input('Слово (Қазақша)'), 'ЖЕМІС БАҒЫ');
    await click('Сохранить');
    await saved();
    assert.equal((await state()).customWords.length, 1);
    await (await visibleField('[aria-label="Редактировать слово"]')).click();
    await page.waitForFunction(selector => document.querySelector(selector)?.value === 'яблоневый сад', {}, input('Русский перевод'));
    assert.equal(await page.$eval(input('Русский перевод'), el => el.value), 'яблоневый сад');
    const displayWord = await page.$eval(input('Слово (Қазақша)'), el => el.value);
    await fill(input('Русский перевод'), 'черновик');
    await click('Удалить слово');
    await page.waitForFunction(label => document.body.innerText.includes(`Удалить «${label}» из словаря?`), {}, displayWord);
    await click('Отмена');
    assert.equal(await page.$eval(input('Русский перевод'), el => el.value), 'черновик');
    assert.equal((await state()).customWords.length, 1);
    await click('Удалить слово');
    await click('Удалить');
    await saved();
    assert.equal((await state()).customWords.length, 0);
    assert.equal((await state()).userWordProgress[key], undefined);
    await page.waitForFunction(() => document.body.innerText.includes('Ничего не найдено'));

    await seed({ activeLanguages: ['en'] });
    await search('полотенце');
    await (await visibleField('[aria-label="Редактировать слово"]')).click();
    await click('Удалить слово');
    await page.waitForFunction(() => document.body.innerText.includes('Удалить «towel» из словаря?'));
    await click('Удалить');
    await saved();
    assert.deepEqual((await state()).deletedWordKeys, ['towel']);
    await page.reload({ waitUntil: 'networkidle0' });
    await openDictionary();
    await search('полотенце');
    await page.waitForFunction(() => document.body.innerText.includes('Ничего не найдено'));

    // English may be selected but left empty. Only the entered language is required.
    await seed({ activeLanguages: ['en', 'kz'] });
    await click('+ Добавить');
    await page.type(input('Слово (Қазақша)'), 'алма бағы');
    await click('Сохранить');
    await saved();
    entry = (await state()).customWords[0];
    assert.equal(entry.source_language, 'kz');
    assert.equal(entry.translations.en, '');
    assert.ok((await page.$eval('body', el => el.innerText)).includes('алма бағы'));
    assert.ok(!(await page.$eval('body', el => el.innerText)).includes(entry.eng));

    // Existing English keys keep progress when their displayed translation changes.
    await seed({ activeLanguages: ['en'], customWords: [{ eng: 'legacy-key', word: 'orchard', ru: 'сад', translations: { en: 'orchard' }, count: 7, is_learned: 0, knowledge_stats: {}, show_stats: { en: 7 } }] });
    const legacyShows = (await state()).userWordProgress['legacy-key']?.count ?? 7;
    await search('orchard');
    await (await visibleField('[aria-label="Редактировать слово"]')).click();
    await fill(input('Слово (English)'), 'fruit orchard');
    await click('Сохранить');
    await saved();
    assert.equal((await state()).customWords[0].eng, 'legacy-key');
    assert.equal((await state()).userWordProgress['legacy-key'].custom_translations.en, 'fruit orchard');
    await page.reload({ waitUntil: 'networkidle0' });
    await openDictionary();
    await search('fruit orchard');
    assert.ok((await page.$eval('body', el => el.innerText)).includes(`${legacyShows} пок.`));

    // A disabled English language stays out of the form even for an English source.
    await seed({ activeLanguages: ['kz'], customWords: [{ eng: 'user:en:fixture', word: 'orchard', source_language: 'en', ru: 'сад', translations: { en: 'orchard', kz: 'алма бағы' }, count: 0, is_learned: 0 }] });
    await search('алма бағы');
    await (await visibleField('[aria-label="Редактировать слово"]')).click();
    await page.waitForFunction(selector => document.querySelector(selector)?.value === 'алма бағы', {}, input('Слово (Қазақша)'));
    assert.equal(await page.$(input('Слово (English)')), null);
    assert.equal(await page.$eval(input('Слово (Қазақша)'), el => el.value), 'алма бағы');
    await click('Сохранить');
    await saved();
    assert.equal((await state()).customWords[0].translations.en, 'orchard');

    // A verdict belongs to the exact draft: neither edits nor reopening can reuse a late result.
    const auditKey = 'user:en:fixture';
    await click('←');
    await configureSmokeAiHub(page);
    await openDictionary();
    await search('алма бағы');
    await (await visibleField('[aria-label="Редактировать слово"]')).click();
    auditMode = 'success';
    await page.click('[data-testid="modal-request-audit"]');
    await page.waitForFunction(() => document.body.innerText.includes('✓ Проверено ИИ:'));
    await fill(input('Русский перевод'), 'новый сад');
    assert.ok(!(await page.$eval('body', el => el.innerText)).includes('✓ Проверено ИИ:'));
    await click('Сохранить'); await saved();
    assert.equal((await state()).userWordProgress[auditKey].ai_verification, undefined);

    for (const action of ['edit', 'reopen']) {
      await (await visibleField('[aria-label="Редактировать слово"]')).click();
      auditMode = 'delayed';
      const started = new Promise(resolve => { auditStarted = resolve; });
      await page.click('[data-testid="modal-request-audit"]');
      await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(new Error('Audit did not start')), 10000))]);
      if (action === 'edit') await fill(input('Русский перевод'), 'изменено во время запроса');
      else {
        await click('Отмена');
        await (await visibleField('[aria-label="Редактировать слово"]')).click();
      }
      await pendingAudit.respond(auditReply).catch(() => {}); // A canceled request may already be gone.
      await new Promise(resolve => setTimeout(resolve, 200));
      assert.ok(!(await page.$eval('body', el => el.innerText)).includes('✓ Проверено ИИ:'), action);
      await click('Сохранить'); await saved();
      assert.equal((await state()).userWordProgress[auditKey].ai_verification, undefined, action);
    }
    await (await visibleField('[aria-label="Редактировать слово"]')).click();
    auditMode = 'success';
    await page.click('[data-testid="modal-request-audit"]');
    await page.waitForFunction(() => document.body.innerText.includes('✓ Проверено ИИ:'));
    await click('Сохранить'); await saved();
    assert.equal((await state()).userWordProgress[auditKey].ai_verification.status, 'verified');
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log('PASS: add/edit/reload, delete/cancel, built-in and custom deletion, favourite retention, duplicates, languages, legacy progress, and draft audits.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
