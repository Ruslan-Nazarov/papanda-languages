// Use the smoke.invalid web export. Corpus and model responses are fixtures.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { openSettings } = require('./smoke-navigation.cjs');

// Source sentences: UD Kazakh KTB r2.19, akorda-random 1:0 and 3:31, CC BY-SA 4.0.
// https://github.com/UniversalDependencies/UD_Kazakh-KTB/blob/r2.19/kk_ktb-ud-test.conllu
const exampleRows = [
  ['Қазақстан осы өңірдегі бейбітшілікті қолдайды.', 'Казахстан поддерживает мир в этом регионе.', [
    ['Қазақстан', 'Subject', 'Қазақстан', ['Қазақстан'], 'Казахстан'],
    ['осы', 'Attribute', 'осы', ['осы'], 'этот'],
    ['өңірдегі', 'Attribute', 'өңір', ['өңір', 'де', 'гі'], 'в регионе'],
    ['бейбітшілікті', 'Object', 'бейбітшілік', ['бейбітшілік', 'ті'], 'мир'],
    ['қолдайды', 'Predicate', 'қолдау', ['қолда', 'й', 'ды'], 'поддерживает'],
  ]],
  ['Біздің елде сізге ерекше құрметпен қарайды.', 'В нашей стране к вам относятся с особым уважением.', [
    ['Біздің', 'Attribute', 'біз', ['Біз', 'дің'], 'наш'],
    ['елде', 'Circumstance', 'ел', ['ел', 'де'], 'в стране'],
    ['сізге', 'Object', 'сіз', ['сіз', 'ге'], 'к вам'],
    ['ерекше', 'Attribute', 'ерекше', ['ерекше'], 'особый'],
    ['құрметпен', 'Circumstance', 'құрмет', ['құрмет', 'пен'], 'с уважением'],
    ['қарайды', 'Predicate', 'қарау', ['қара', 'й', 'ды'], 'относятся'],
  ]],
];
const annotation = exampleRows.map(([sentence, literalTranslation, examples], index) => ({
  taskId: 'corpus-' + (index + 1), sentence, literalTranslation,
  review: { natural: true, taskFit: true, analysisReliable: true },
  words: examples.map(([text, role, dictionary_form, parts, translation]) => ({
    text, role, dictionary_form, parts, translation, clauseIndex: 0, label: role === 'Predicate' ? 'Verb' : 'Noun',
  })),
}));

async function main() {
  const root = path.resolve(__dirname, '..', process.env.SMOKE_BUNDLE_DIR || 'dist-audit');
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return response.writeHead(404).end();
    }
    response.setHeader('Content-Type', { '.html': 'text/html', '.js': 'application/javascript',
      '.ttf': 'font/ttf', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ headless: true });
    const page = await browser.newPage();
    await page.setViewport({ width: 430, height: 932, isMobile: true, hasTouch: true });
    const errors = [];
    const stages = [];
    let translationRevision = false;
    let offline = false;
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
        return json({ num_rows_total: 100, rows: exampleRows.map(([X, y], row_idx) => ({
          row_idx, row: { X, y: translationRevision ? y + ' Новая версия.' : y, X_lang: 'kaz_Cyrl', y_lang: 'rus_Cyrl',
            Language_pair: 'kk-ru', Similarity: 0.99 },
        })) });
      }
      if (url.hostname !== 'smoke.invalid') return void request.abort();
      if (request.method() === 'OPTIONS') return json({});
      const { prompt } = JSON.parse(request.postData());
      if (prompt.startsWith('REVIEW_AND_ANNOTATE')) {
        stages.push('annotation');
        return json({ text: JSON.stringify(annotation) });
      }
      if (prompt.startsWith('AUDIT_SENTENCE_CARDS')) {
        stages.push('audit');
        return json({ text: JSON.stringify([{ taskId: 'corpus-1', natural: true, translation: true,
          roles: true, morphology: true, chain: true, reason: '' }]) });
      }
      return json({ error: 'Only reading annotation and audit are mocked', retryable: false }, 503);
    });
    await page.evaluateOnNewDocument((sentence, staleCard) => {
      localStorage.setItem('papanda-onboarded', '1');
      localStorage.setItem('papanda-kazakh-corpus-analysis-v1', JSON.stringify({ [sentence]: staleCard }));
    }, exampleRows[1][0], annotation[1]);
    await page.goto(origin, { waitUntil: 'networkidle0' });
    const clickSelector = async selector => {
      await page.waitForSelector(selector, { visible: true });
      await page.click(selector);
    };
    const clickText = async (selector, title) => {
      const element = await page.waitForFunction((selector, title) => [...document.querySelectorAll(selector)]
        .find(item => item.textContent === title && item.checkVisibility()), {}, selector, title);
      await element.asElement().click();
    };
    const reader = '[data-testid="kazakh-reading-screen"]';
    const open = () => clickSelector('[data-testid="experiment-open-kazakh-reading"]');
    const waitText = title => page.waitForFunction((reader, title) =>
      document.querySelector(reader)?.innerText.includes(title), {}, reader, title);
    const button = title => clickText(reader + ' [role="button"]', title);
    const cached = () => page.$$eval(reader + ' [role="button"]', buttons =>
      buttons.filter(el => el.textContent.includes('Размечено (в кэше)')).length);

    await openSettings(page);
    await clickSelector('[data-testid="settings-experiments"]');
    await clickSelector('[data-testid="experiment-toggle-kazakh-literary-reading"]');
    await open();
    await waitText('Старый разбор · проверка неизвестна');
    assert.equal(await cached(), 0);
    await button('Разметить отрывок (ИИ)');
    await waitText('Размечено 1 из 2');
    assert.deepEqual(stages, ['annotation', 'audit']);
    assert.equal(await cached(), 1);
    // UI-01E1: the step-by-step analysis runs in the real trainer (smoke-ui-01e1); saving stays here.
    await button('Добавить в тренажёр предложений');
    await page.waitForFunction(sentence => JSON.parse(localStorage.getItem('papanda-storage')).state.generatedSentences
      .some(card => card.sentence === sentence && card.corpusSource.kind === 'dataset'), {}, exampleRows[0][0]);
    await button('Назад');
    await open();
    await waitText('Размечено (в кэше)');
    assert.equal(await cached(), 1);
    await button('Назад');
    translationRevision = true;
    await open();
    // UI-01E1: the saved place is shown as saved; the revised source is named, not substituted.
    await waitText('Текст в источнике изменился');
    await button('Случайный отрывок');
    await page.waitForFunction(reader => !document.querySelector(reader).innerText.includes('Загружаем'), {}, reader);
    // UI-01E1: the translation is hidden until asked for, the line translation included.
    await button('Показать перевод');
    await waitText('Новая версия.');
    assert.equal(await cached(), 0);
    await button('Назад');
    offline = true;
    await open();
    await waitText('Источник сейчас недоступен');
    await button('Случайный отрывок');
    await waitText('Оффлайн-отрывок');
    await page.waitForFunction(reader => !document.querySelector(reader).innerText.includes('Загружаем'), {}, reader);
    await button('Показать перевод');
    await waitText('Литературный перевод из корпуса');
    assert.deepEqual(errors, []);
    console.log('Reading: partial AUDIT, legacy unknown status, save, reopen, named source revision, stale translation key and offline reading passed.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
