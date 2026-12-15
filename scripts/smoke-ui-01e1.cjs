// UI-01E1: reading, the real trainer on a chosen line, exact return, bookmarks (T23, T24, T25, T37, T39).
// Delivery export with the smoke.invalid proxy. The corpus and the model are fixtures; nothing leaves the machine.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');

// Source sentences: UD Kazakh KTB r2.19, akorda-random 1:0 and 3:31, CC BY-SA 4.0 (as in smoke-reading-audit).
const known = [
  ['Қазақстан осы өңірдегі бейбітшілікті қолдайды.', 'Казахстан поддерживает мир в этом регионе.', [
    ['Қазақстан', 'Subject', 'Қазақстан', ['Қазақстан'], 'Казахстан'],
    ['осы', 'Attribute', 'осы', ['осы'], 'этот'],
    ['өңірдегі', 'Attribute', 'өңір', ['өңір', 'де', 'гі'], 'в регионе'],
    ['бейбітшілікті', 'Object', 'бейбітшілік', ['бейбітшілік', 'ті'], 'мир'],
    ['қолдайды', 'Predicate', 'қолдау', ['қолда', 'й', 'ды'], 'поддерживает'],
  ]],
  ['Біздің елде сізге ерекше құрметпен қарайды.', 'В нашей стране к вам относятся с особым уважением.'],
  ['Кешкі жел даланы баяу тербетіп, алыстан күй әуені естілді.', 'Вечерний ветер тихо колыхал степь, и издалека послышалась мелодия кюя.'],
  ['Жолаушылар от басына жиналып, өткен күндердің әңгімесін бастады.', 'Путники собрались у огня и начали разговор о минувших днях.'],
];
const row = index => index < known.length ? known[index]
  : [`Ауыл шетінде ${index}-үй тұрды, онда қарт адам өмір сүрді.`, `На краю аула стоял дом номер ${index}, в нём жил старик.`];
const card = ([sentence, literalTranslation, words], taskId) => ({
  taskId, sentence, literalTranslation, review: { natural: true, taskFit: true, analysisReliable: true },
  words: words.map(([text, role, dictionary_form, parts, translation]) => ({
    text, role, dictionary_form, parts, translation, clauseIndex: 0, label: role === 'Predicate' ? 'Verb' : 'Noun',
  })),
});

async function main() {
  const root = path.resolve(__dirname, '..', process.env.SMOKE_BUNDLE_DIR || '.tmp-export/e1-delivery');
  const shots = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || '.tmp-export/e1-screens');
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
    await page.setViewport({ width: 390, height: 640, isMobile: true, hasTouch: true });
    const errors = [], stages = [], corpusRequests = [];
    let offline = false, revised = false, annotate = 'ok', audit = 'accept';
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    const origin = 'http://127.0.0.1:' + server.address().port;
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.origin === origin || url.protocol === 'data:') return void request.continue();
      const json = (value, status = 200) => void request.respond({ status, contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Content-Type, X-Install-Id',
          'access-control-allow-methods': 'GET, POST, OPTIONS' }, body: JSON.stringify(value) });
      if (url.hostname === 'datasets-server.huggingface.co') {
        if (offline) return void request.abort();
        const offset = Number(url.searchParams.get('offset')), length = Number(url.searchParams.get('length'));
        corpusRequests.push([offset, length]);
        return json({ num_rows_total: 400, rows: Array.from({ length }, (_, i) => {
          const [X, y] = row(offset + i);
          return { row_idx: offset + i, row: { X, y: revised && offset + i < known.length ? y + ' Новая версия.' : y,
            X_lang: 'kaz_Cyrl', y_lang: 'rus_Cyrl', Language_pair: 'kk-ru', Similarity: 0.99 } };
        }) });
      }
      if (url.hostname !== 'smoke.invalid') return void request.abort();
      if (request.method() === 'OPTIONS') return json({});
      const { prompt } = JSON.parse(request.postData());
      if (prompt.startsWith('REVIEW_AND_ANNOTATE')) {
        stages.push('annotation');
        if (annotate === 'fail') return json({ error: 'Provider unavailable', retryable: false }, 503);
        // Only the first known sentence has a card; others are left out like a partial answer.
        const asked = known.filter(([sentence]) => prompt.includes(sentence))
          .sort((a, b) => prompt.indexOf(a[0]) - prompt.indexOf(b[0]));
        return json({ text: JSON.stringify(asked.map((item, i) => item[2] && card(item, 'corpus-' + (i + 1))).filter(Boolean)) });
      }
      if (prompt.startsWith('AUDIT_SENTENCE_CARDS')) {
        stages.push('audit');
        const ids = [...new Set(prompt.match(/corpus-\d+/gu) ?? [])];
        return json({ text: JSON.stringify(ids.map(taskId => ({ taskId, natural: audit === 'accept', translation: true,
          roles: true, morphology: true, chain: true, reason: audit === 'accept' ? '' : 'Роли не подтверждены.' }))) });
      }
      return json({ error: 'Only reading annotation and audit are mocked', retryable: false }, 503);
    });
    // A card whose AUDIT status is unknown (made before audited caching) must stay unknown.
    await page.evaluateOnNewDocument(staleSentence => {
      if (localStorage.getItem('papanda-onboarded')) return;
      localStorage.setItem('papanda-onboarded', '1');
      localStorage.setItem('papanda-kazakh-corpus-analysis-v1', JSON.stringify({ [staleSentence]: { sentence: staleSentence, words: [] } }));
    }, known[1][0]);

    const id = name => `[data-testid="${name}"]`;
    const reader = id('kazakh-reading-screen');
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const click = async selector => {
      await page.waitForSelector(selector, { visible: true });
      await page.$eval(selector, element => element.scrollIntoView({ block: 'center' }));
      await page.click(selector);
    };
    const body = () => page.$eval('body', element => element.innerText);
    const readerText = () => page.$eval(reader, element => element.innerText);
    const waitText = text => page.waitForFunction((selector, text) =>
      [...document.querySelectorAll(selector)].some(element => element.checkVisibility() && element.innerText.includes(text)), {}, reader, text);
    const selected = index => page.$eval(id(`reading-line-${index}`), element => element.getAttribute('aria-selected'));
    const scrollTop = () => page.$eval(id('reading-scroll'), element => element.scrollTop);
    const setScroll = async y => {
      await page.$eval(id('reading-scroll'), (element, y) => { element.scrollTop = y; element.dispatchEvent(new Event('scroll')); }, y);
      await pause(700);
    };
    const shot = async name => {
      await pause(200);
      await page.screenshot({ path: path.join(shots, name + '.png') });
      console.log('Captured', name);
    };
    const openReading = async () => {
      const tab = '[role="tab"][aria-label="Reading"]';
      await page.waitForSelector(tab, { visible: true, timeout: 30000 });
      await page.click(tab);
      await page.waitForSelector(reader, { visible: true });
    };
    const storage = key => page.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), key);
    const progress = async () => (await storage('papanda-storage'))?.state;

    await page.goto(origin, { waitUntil: 'networkidle0' });
    await openReading();

    // T23: text first, translation hidden, switch on and off, original source, the stale cache stays unknown.
    await waitText(known[0][0]);
    assert.match(await page.$eval('[role="tab"][aria-label="Reading"]', element => element.innerText), /Читать/u);
    assert.doesNotMatch(await readerText(), /Литературный перевод из корпуса/u);
    assert.doesNotMatch(await readerText(), new RegExp(known[0][1]));
    await waitText('Старый разбор · проверка неизвестна');
    assert.match(await readerText(), /SagiAbd \/ KazLit-Parallel \(CC BY 4\.0\) · строки 1–4/u);
    assert.equal(await selected(0), 'true');
    await shot('e1-01-reading');
    await click(id('reading-translation-toggle'));
    await waitText('Литературный перевод из корпуса');
    await waitText(known[2][1]);
    await shot('e1-02-translation');
    await click(id('reading-translation-toggle'));
    await page.waitForFunction(selector => !document.querySelector(selector).innerText.includes('Литературный перевод из корпуса'), {}, reader);
    console.log('PASS T23: «Читать» tab, text first, translation hidden by default and switchable, real source label.');

    // T24/T37: a failing provider, then a negative AUDIT: the text stays readable, nothing is cached or opened.
    await click(id('reading-line-2'));
    annotate = 'fail';
    await click(id('reading-analyse'));
    await waitText('Не удалось разметить');
    await waitText(known[2][0]);
    assert.equal(await page.$(id('reading-study-back')), null);
    await shot('e1-03-analysis-error');
    annotate = 'ok';
    audit = 'reject';
    await click(id('reading-line-0'));
    await click(id('reading-analyse'));
    await waitText('Не удалось разметить');
    assert.doesNotMatch(await readerText(), /Размечено \(в кэше\)/u);
    assert.equal(await page.$(id('reading-study-back')), null);
    // The pipeline's own repair round may ask again; no rejected card is ever used.
    assert.deepEqual(stages.slice(0, 3), ['annotation', 'annotation', 'audit']);
    audit = 'accept';
    console.log('PASS T37: provider failure and negative AUDIT leave the source readable, no unaudited card, no hidden switch.');

    // T24: the same real trainer, then Back to the exact line, translation switch and scroll.
    await click(id('reading-translation-toggle'));
    await waitText('Литературный перевод из корпуса');
    await setScroll(180);
    const before = { scroll: await scrollTop(), analyses: (await progress())?.sentenceAnalyses?.length ?? 0,
      queue: ((await progress())?.generatedSentences ?? []).length };
    assert.ok(before.scroll > 100, 'the reading screen scrolls at 390×640');
    await page.$eval(id('reading-analyse'), element => element.click());
    await page.waitForSelector(id('reading-study-back'), { visible: true });
    assert.equal(await page.$eval(id('trainer-sentence-text'), element => element.textContent), known[0][0]);
    assert.match(await body(), /Из чтения/u);
    assert.match(await body(), /Строка корпуса · SagiAbd \/ KazLit-Parallel/u);
    assert.equal(await page.$('[role="tab"][aria-label="Sentence Trainer"][aria-selected="true"]'), null);
    for (let step = 0; step < 20 && (await page.$eval(id('trainer-reveal'), element => element.innerText)) === 'Разбор'; step++) {
      await click(id('trainer-reveal'));
      await pause(120);
    }
    await page.waitForFunction(count => (JSON.parse(localStorage.getItem('papanda-storage'))?.state?.sentenceAnalyses?.length ?? 0) === count + 1,
      {}, before.analyses);
    await shot('e1-04-study');
    const after = await progress();
    assert.equal((after.generatedSentences ?? []).length, before.queue, 'opening a line does not add it to the trainer queue');
    assert.equal(after.sentenceAnalyses.at(-1).sentence, known[0][0]);
    await click(id('reading-study-back'));
    await page.waitForSelector(reader, { visible: true });
    assert.equal(await selected(0), 'true');
    assert.match(await readerText(), /Литературный перевод из корпуса/u);
    assert.ok(Math.abs(await scrollTop() - before.scroll) <= 2, `scroll ${await scrollTop()} vs ${before.scroll}`);
    await waitText('Разбор пройден');
    // Completing the same analysis again is a new presentation; reading alone counts nothing.
    assert.equal((await progress()).sentenceAnalyses.length, before.analyses + 1);
    console.log('PASS T24: chosen line opens the same real trainer (completion uses the existing event once), Back restores line, translation and scroll.');

    // E103: a tab switch keeps the state.
    await page.click('[role="tab"][aria-label="Word Triples"]');
    await pause(300);
    await openReading();
    assert.equal(await selected(0), 'true');
    assert.ok(Math.abs(await scrollTop() - before.scroll) <= 2);

    // T25: bookmark a line, move on, continue from the bookmark.
    await click(id('reading-line-1'));
    await click(id('reading-bookmark-toggle'));
    await page.waitForFunction(selector => document.querySelector(selector)?.getAttribute('aria-pressed') === 'true', {}, id('reading-bookmark-toggle'));
    await click(id('reading-bookmarks-open'));
    await page.waitForSelector(id('reading-bookmark-0'), { visible: true });
    assert.match(await page.$eval(id('reading-bookmark-0'), element => element.innerText), new RegExp(known[1][0]));
    await page.$eval(id('reading-scroll'), element => { element.scrollTop = 0; });
    await shot('e1-05-bookmarks');
    await click(id('reading-bookmarks-open'));
    await click(id('reading-next'));
    await waitText(row(4)[0]);
    assert.equal(await selected(0), 'true');
    await click(id('reading-bookmarks-open'));
    await click(id('reading-bookmark-open-0'));
    await waitText(known[1][0]);
    assert.equal(await selected(1), 'true');
    assert.match(await readerText(), /строки 1–4/u);
    await pause(500);
    assert.equal(await page.$(id('reading-source-notice')), null, 'the unchanged source is confirmed');
    const studied = (await progress()).sentenceAnalyses.length;
    assert.equal(studied, before.analyses + 1, 'bookmarks never count as study');
    console.log('PASS T25: bookmark, move on, continue at the bookmarked line in the original passage.');

    // T25/E103: restart resumes the exact place (a new passage had hidden the translation; show it again).
    assert.doesNotMatch(await readerText(), /Литературный перевод из корпуса/u);
    await click(id('reading-translation-toggle'));
    await waitText('Литературный перевод из корпуса');
    await setScroll(120);
    const saved = await scrollTop();
    await page.waitForFunction(() => (JSON.parse(localStorage.getItem('papanda-corpus-reading'))?.state?.lastPlace?.showTranslation) === true);
    await page.reload({ waitUntil: 'networkidle0' });
    await openReading();
    await waitText(known[1][0]);
    assert.equal(await selected(1), 'true');
    assert.match(await readerText(), /Литературный перевод из корпуса/u);
    await pause(400);
    assert.ok(Math.abs(await scrollTop() - saved) <= 2, `restart scroll ${await scrollTop()} vs ${saved}`);
    assert.equal((await storage('papanda-corpus-reading')).state.bookmarks.length, 1);
    console.log('PASS T25: restart resumes passage, line, translation and scroll; the bookmark persists.');

    // E103/T25: a revised source is named, the saved text is kept.
    revised = true;
    await page.reload({ waitUntil: 'networkidle0' });
    await openReading();
    await page.waitForSelector(id('reading-source-notice'), { visible: true });
    assert.match(await readerText(), /Текст в источнике изменился/u);
    assert.doesNotMatch(await readerText(), /Новая версия/u);
    await page.$eval(id('reading-source-notice'), element => element.scrollIntoView({ block: 'center' }));
    await shot('e1-06-source-changed');
    revised = false;

    // Offline: the saved place opens without the network; a new passage falls back to the built-in one.
    offline = true;
    await page.reload({ waitUntil: 'networkidle0' });
    await openReading();
    await waitText(known[1][0]);
    await page.waitForSelector(id('reading-source-notice'), { visible: true });
    assert.match(await readerText(), /Источник сейчас недоступен/u);
    await click(id('reading-random'));
    await waitText('Оффлайн-отрывок');
    offline = false;
    console.log('PASS T23/T25: offline resume of the saved place and built-in fallback; changed source is named, not substituted.');

    // Remove the bookmark; it stays removed after a restart.
    await click(id('reading-bookmarks-open'));
    await click(id('reading-bookmark-remove-0'));
    await waitText('Закладок нет');
    await page.reload({ waitUntil: 'networkidle0' });
    await openReading();
    assert.equal((await storage('papanda-corpus-reading')).state.bookmarks.length, 0);
    console.log('PASS T25: removing a bookmark persists.');

    // T39: 320 px and 150% text: nothing cut, targets keep 44 px, no horizontal overflow.
    await page.setViewport({ width: 320, height: 740, isMobile: true, hasTouch: true });
    await click(id('reading-line-0'));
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
    }, reader);
    await click(id('reading-bookmarks-open'));
    await pause(300);
    const clipped = await page.$$eval(`${reader} [role=button]`, elements => elements.flatMap(element => {
      const box = element.getBoundingClientRect();
      if (!box.height) return [];
      const texts = [...element.querySelectorAll('*')].filter(node => [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE));
      const cut = box.left < -1 || box.right > innerWidth + 1 || box.height < 44
        || texts.some(node => node.scrollWidth > node.clientWidth + 1);
      return cut ? [element.innerText.trim().slice(0, 40) + ' ' + JSON.stringify([box.left, box.right, box.height])] : [];
    }));
    assert.deepEqual(clipped, [], 'No reading control is cut off at 320 px and 150% text');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.$eval(id('reading-scroll'), element => { element.scrollTop = 0; });
    await shot('e1-07-320-large');
    console.log('PASS T39: 320 px, 150% text, reading controls wrap with 44 px targets and no overflow.');

    assert.deepEqual(errors, []);
    console.log('UI-01E1 browser checks passed. Corpus requests:', JSON.stringify(corpusRequests));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
