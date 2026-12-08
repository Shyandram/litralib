import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const paper = { title: 'A study of urban cooling and water availability', authors: 'A. Researcher; B. Ecologist', year: '2026', journal: 'Environmental Research', doi: '10.1234/cooling', url: 'https://papers.example/cooling' };
async function scenario(config, run, file = 'popup.html', colorScheme = 'light') {
  const context = await browser.newContext({ viewport: { width: 380, height: 650 }, colorScheme });
  try {
    await context.route('https://capture.test/**', async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png' };
      await route.fulfill({ body: await fs.readFile(new URL('../../browser-extension/' + file, import.meta.url)), contentType: types[path.extname(file)] });
    });
    // The browser renders the shipped popup; only Chrome's privileged API is stubbed.
    await context.addInitScript(config => {
      window.mockConfig = config; window.openedTabs = []; window.savedSettings = null;
      window.close = () => { window.wasClosed = true; };
      window.chrome = {
        storage: { sync: {
          get: async () => { if (config.storageFailure) throw new Error('Storage unavailable'); return { serverUrl: config.server || 'https://library.example' }; },
          set: async value => { window.savedSettings = value; },
        } },
        tabs: {
          query: async () => [{ id: 1, url: config.url || 'https://papers.example/cooling', title: config.title || 'Paper title' }],
          create: async value => { await new Promise(resolve => setTimeout(resolve, 40)); if (config.openFailure) throw new Error('Tab unavailable'); window.openedTabs.push(value); },
        },
        scripting: { executeScript: async () => { if (config.scriptFailure) throw new Error('Cannot inject into PDF'); return [{ result: config.paper || {} }]; } },
        runtime: { openOptionsPage: async () => { window.optionsOpened = true; } },
      };
    }, config);
    const page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto('https://capture.test/' + file);
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
try {
  for (const theme of ['light', 'dark']) await scenario({ paper }, async page => {
    await page.waitForFunction(() => !document.querySelector('#add-button').disabled);
    assert.equal(await page.locator('#server-name').textContent(), 'library.example');
    assert.equal(await page.locator('#paper-title').textContent(), paper.title);
    assert.equal(await page.evaluate(() => openedTabs.length), 0);
    for (const button of await page.locator('button:visible').all()) assert.ok((await button.boundingBox()).height >= 43);
    if (process.env.EXTENSION_SCREENSHOTS) {
      await fs.mkdir(process.env.EXTENSION_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.EXTENSION_SCREENSHOTS, `extension-${theme}.png`) });
    }
    await page.locator('#add-button').focus(); await page.keyboard.press('Enter');
    await page.evaluate(() => document.querySelector('#add-button').click());
    await page.waitForFunction(() => window.wasClosed);
    const tabs = await page.evaluate(() => openedTabs); assert.equal(tabs.length, 1);
    const target = new URL(tabs[0].url); assert.equal(target.origin, 'https://library.example');
    assert.equal(target.searchParams.get('paperlibCapture'), '1'); assert.equal(target.searchParams.get('doi'), paper.doi);
  }, 'popup.html', theme);
  await scenario({ url: 'chrome://settings' }, async page => {
    await page.getByText('Open a paper page to begin').waitFor();
    assert.equal(await page.locator('#add-button').isDisabled(), true);
    await page.locator('#open-button').click(); await page.waitForFunction(() => openedTabs.length === 1);
    assert.equal(await page.evaluate(() => openedTabs[0].url), 'https://library.example/');
  });
  await scenario({ url: 'https://arxiv.org/pdf/2501.01234v2', title: '2501.01234.pdf', scriptFailure: true }, async page => {
    await page.getByText('arXiv PDF recognized.', { exact: false }).waitFor();
    await page.locator('#add-button').click(); await page.waitForFunction(() => openedTabs.length === 1);
    const target = new URL(await page.evaluate(() => openedTabs[0].url));
    assert.equal(target.searchParams.get('arxiv'), '2501.01234');
  });
  await scenario({ paper, openFailure: true }, async page => {
    await page.locator('#add-button').click(); await page.getByText('Could not open the library.', { exact: false }).waitFor();
    assert.equal(await page.locator('#add-button').isEnabled(), true);
    await page.evaluate(() => { mockConfig.openFailure = false; });
    await page.locator('#add-button').click(); await page.waitForFunction(() => openedTabs.length === 1);
  });
  await scenario({ paper, storageFailure: true }, async page => {
    await page.getByText('Capture is unavailable').waitFor();
    await page.evaluate(() => { mockConfig.storageFailure = false; });
    await page.locator('#retry-button').click(); await page.waitForFunction(() => !document.querySelector('#add-button').disabled);
  });
  await scenario({ server: 'ftp://localhost' }, async page => {
    await page.getByText('Capture is unavailable').waitFor();
    assert.equal(await page.locator('#add-button').isDisabled(), true);
    assert.equal(await page.evaluate(() => openedTabs.length), 0);
  });
  await scenario({}, async page => {
    await page.waitForFunction(() => document.querySelector('#server-url').value === 'https://library.example');
    await page.locator('#server-url').fill('ftp://localhost'); await page.getByRole('button', { name: 'Save server' }).click();
    await page.getByText('Use HTTPS, or HTTP', { exact: false }).waitFor();
    assert.equal(await page.evaluate(() => savedSettings), null);
    await page.locator('#server-url').fill('https://custom.example/path'); await page.getByRole('button', { name: 'Save server' }).click();
    await page.getByText('Saved. Papers will open at https://custom.example.').waitFor();
    assert.deepEqual(await page.evaluate(() => savedSettings), { serverUrl: 'https://custom.example' });
  }, 'options.html');
  console.log('PASS: extension light/dark, keyboard capture, one handoff per click, restricted tabs, PDF fallback, retry, destination validation and settings');
} finally { await browser.close(); }
