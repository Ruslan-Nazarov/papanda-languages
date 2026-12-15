const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openTrainer } = require('./smoke-navigation.cjs');

const id = name => `[data-testid="${name}"]`;

module.exports = async (page, { baseline, click, openMenu, hidden, kazakhNegative, kazakhRain }) => {
  const folder = path.resolve(__dirname, '..', process.env.UI01_SCREENSHOTS || 'dist-audit');
  fs.mkdirSync(folder, { recursive: true });
  const cases = [
    { name: 'en', sentence: 'Birds can fly.', index: 1, word: 'can', role: 'Сказуемое', frame: 'trainer-predicate-1' },
    { name: 'kz-predicate', card: kazakhNegative, index: 4, word: 'істеген', role: 'Сказуемое', frame: 'trainer-predicate-4' },
    { name: 'kz-clause', card: kazakhRain, index: 5, word: 'далада', role: 'Обстоятельство → 1' },
  ];

  for (const { name, sentence, card, index, word, role, frame } of cases) {
    if (card) {
      const setup = await page.evaluateOnNewDocument(card => {
        localStorage.setItem('papanda-storage', JSON.stringify({
          version: 0, state: { userWordProgress: {}, activeLanguages: ['kz'], generatedSentences: [card] },
        }));
      }, card);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.removeScriptToEvaluateOnNewDocument(setup.identifier);
    }
    await openTrainer(page);
    await page.waitForSelector(id('trainer-sentence-text'));
    assert.equal(await page.$eval(id('trainer-sentence-text'), el => el.textContent), sentence ?? card.sentence);
    await openMenu();
    await click('Режим: Таблица');
    await page.waitForSelector('[aria-modal="true"]', { hidden: true });
    const block = id(`trainer-block-${index}`);
    const roleSelector = id(`trainer-role-${index}`);
    const measure = () => page.$eval(block, (block, { frame, roleSelector }) => {
      const group = frame ? document.querySelector(`[data-testid="${frame}"]`) : null;
      const wordBox = block.lastElementChild.firstElementChild;
      const label = document.querySelector(roleSelector).firstElementChild;
      const roleCell = label.parentElement.parentElement;
      const row = roleCell.parentElement;
      const table = (group ?? row).parentElement;
      const width = element => Math.round(element.getBoundingClientRect().width);
      const lines = (element, firstWord = false) => {
        const range = document.createRange();
        if (firstWord) {
          // Term links can split a role label into nested text nodes.
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          let node = walker.nextNode();
          range.setStart(node, 0);
          let remaining = element.textContent.split(' ')[0].length;
          while (remaining > node.length) {
            remaining -= node.length;
            node = walker.nextNode();
          }
          range.setEnd(node, remaining);
        } else {
          range.selectNodeContents(element);
        }
        return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
      };
      return {
        viewport: innerWidth,
        table: width(table),
        group: group ? width(group) : null,
        row: width(row),
        wordColumn: width(row.firstElementChild),
        roleColumn: width(roleCell),
        word: wordBox.textContent,
        role: label.textContent,
        wordLines: lines(wordBox),
        roleLines: lines(label),
        roleWordLines: lines(label, true),
      };
    }, { frame, roleSelector });
    const count = await hidden();
    await page.tap(block);
    await page.waitForSelector(roleSelector);
    assert.equal(await hidden(), count - 1);

    for (const width of [320, 390, 430]) {
      await page.setViewport({ width, height: 740, hasTouch: true, isMobile: true });
      const metrics = await measure();
      console.log(name, JSON.stringify(metrics));
      assert.equal(metrics.viewport, width);
      assert.equal(metrics.word, word);
      assert.equal(metrics.role, role);

      await page.$eval(id('trainer-step-surface'), surface => {
        surface.parentElement.parentElement.scrollTop = 0;
      });
      await page.$eval(block, el => el.scrollIntoView({ block: 'nearest' }));
      await page.screenshot({ path: path.join(folder, `trainer-table-${name}-${width}.png`) });

      if (!baseline) {
        assert.ok(metrics.table - metrics.row <= 26, 'Rows must use the table width, allowing for frame insets');
        assert.equal(metrics.wordLines, 1, `${word} must fit on one line at ${width}px`);
        assert.equal(metrics.roleWordLines, 1, `${role} must not break inside its name at ${width}px`);
      }
    }
  }
  console.log(baseline ? 'Captured baseline table layout.' : 'PASS: table layout at 320, 390 and 430px.');
};
