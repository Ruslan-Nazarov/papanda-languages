// Follow the same public entry points as the learner, including after reload.
async function openTrainer(page) {
  const selector = '[role="tab"][aria-label="Sentence Trainer"]';
  await page.waitForSelector(selector, { visible: true });
  await page.click(selector);
  await page.waitForSelector(selector + '[aria-selected="true"]');
}

async function openProgressPage(page, testID, timeout = 30000) {
  const tab = '[role="tab"][aria-label="Statistics"]';
  await page.waitForSelector(tab, { visible: true, timeout });
  if (await page.$(tab + '[aria-selected="true"]') && await page.$('[aria-label="Назад к сводке"]')) {
    await page.click('[aria-label="Назад к сводке"]');
  } else {
    await page.click(tab);
  }
  const button = '[data-testid="' + testID + '"]';
  await page.waitForSelector(button, { visible: true, timeout });
  await page.click(button);
  await page.waitForSelector('[aria-label="Назад к сводке"]', { visible: true, timeout });
}

// UI-01E2: the detailed statistics are split into tabs. Bundles without tabs show everything at once.
async function statisticsTab(page, tab) {
  const button = '[data-testid="statistics-tab-' + tab + '"]';
  if (!await page.$(button)) return;
  await page.click(button);
  await page.waitForSelector(button + '[aria-selected="true"]');
}

async function configureSmokeAiHub(page, url = 'https://smoke.invalid/v1', token = 'fg_cloud_smoke_test_token_00000001') {
  await openProgressPage(page, 'progress-settings');
  await page.waitForSelector('[data-testid="settings-ai-hub-url"]', { visible: true });
  await page.type('[data-testid="settings-ai-hub-url"]', url);
  await page.type('[data-testid="settings-ai-hub-token"]', token);
  const saveButton = await page.waitForFunction(() => {
    const buttons = [...document.querySelectorAll('[role="button"]')];
    return buttons.find(el => el.textContent?.trim() === 'Сохранить') || null;
  });
  await saveButton.asElement().click();
  await page.waitForFunction(() => document.body.innerText.includes('Настройки'));
  if (await page.$('[aria-label="Назад к сводке"]')) {
    await page.click('[aria-label="Назад к сводке"]');
    await page.waitForSelector('[data-testid="progress-settings"]', { visible: true });
  }
}

function smokeAiHubReply(data, model = 'gpt-5.4-mini') {
  const text = typeof data === 'string' ? data : JSON.stringify(data);
  return JSON.stringify({
    id: 'resp_smoke_1',
    object: 'response',
    model,
    status: 'completed',
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
  });
}

module.exports = {
  statisticsTab,
  openTrainer,
  configureSmokeAiHub,
  smokeAiHubReply,
  openSettings: (page, timeout) => openProgressPage(page, 'progress-settings', timeout),
  openDetails: async (page, tab = 'words') => { await openProgressPage(page, 'progress-details'); await statisticsTab(page, tab); },
};
