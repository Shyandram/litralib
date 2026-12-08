import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-ux-'));
const app = await createPaperlibServer({ dataDir: dir, password: 'research-ux-password' });
let browser;
try {
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const [width, height, theme] of [[1440,900,'light'], [1024,768,'dark'], [768,900,'light'], [390,844,'dark'], [320,568,'light']]) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
    try {
      const page = await context.newPage(), errors = [];
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + "/?signin=1");
      await page.locator('#login-form').waitFor();
      const loginBounds = await page.evaluate(() => ({ page: document.documentElement.scrollHeight, viewport: innerHeight, width: document.documentElement.scrollWidth, card: document.querySelector('#login-form').getBoundingClientRect().bottom }));
      assert.ok(loginBounds.width <= width, 'Login background never adds horizontal scrolling');
      if (loginBounds.card <= height) assert.ok(loginBounds.page <= height + 1, `Background must not enlarge the page: ${JSON.stringify(loginBounds)}`);
      if (process.env.RESEARCH_UX_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_UX_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RESEARCH_UX_SCREENSHOTS, `login-${width}-${theme}.png`), fullPage: true });
      }
      // Errors may grow the form; short screens must still be able to scroll to Sign in.
      await page.locator('#username').fill('admin');
      await page.locator('#password').fill('wrong-password');
      await page.locator('#login-form button[type=submit]').click();
      await page.locator('#login-error').filter({hasText:/./}).waitFor();
      await page.locator('#password').fill('research-ux-password');
      await page.locator('#login-form button[type=submit]').click();
      await page.locator('#app').waitFor();
      await page.goto(origin + '/research.html');
      await showMap(page);
      await page.locator('[data-graph-ready=true]').waitFor();
      const welcome = page.getByRole('region', { name: 'Start a research map' });
      assert.equal(await welcome.isVisible(), true);
      const start = welcome.getByRole('button', { name: 'Ask a question', exact: true });
      const startBox = await start.boundingBox();
      assert.ok(startBox.y >= 0 && startBox.y + startBox.height <= height, 'Quick start is in view');
      if (process.env.RESEARCH_UX_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.RESEARCH_UX_SCREENSHOTS, `research-empty-${width}-${theme}.png`) });
      await start.click();
      await page.getByRole('textbox', { name: 'Node label', exact: true }).fill('How does drought affect urban cooling?');
      await page.getByRole('button', { name: 'Add node', exact: true }).click();
      assert.equal(await page.locator('#map-save-state').innerText(), 'Unsaved changes');
      assert.equal(await page.locator('.map-welcome').count(), 0);
      await page.getByRole('textbox', { name: 'Node details', exact: true }).fill('Compare cooling benefits under different water conditions.');
      await page.keyboard.press('Control+s');
      await page.locator('#map-save-state').filter({ hasText: 'Saved privately' }).waitFor();
      const savedId = new URL(page.url()).searchParams.get('id');
      assert.ok(savedId);
      const saved = (await (await context.request.get(origin + '/api/research/workspaces/' + savedId)).json()).data;
      assert.equal(saved.canvas.nodes[0].details, 'Compare cooling benefits under different water conditions.');
      // A populated search still closes with one Escape; menus close without changing the map.
      // Ctrl+Enter opens Add node (the header ＋ Node button is gone; Add to map is on the board).
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Control+Enter');
      await page.locator('#map-command-search').fill('no-such-type');
      await page.getByText('No matching node types.', { exact: false }).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.map-menu > summary').click();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.map-menu').getAttribute('open'), null);
      await page.locator('.map-menu > summary').click();
      await page.locator('.map-header').click({ position: { x: 2, y: 2 } });
      assert.equal(await page.locator('.map-menu').getAttribute('open'), null);
      // Tab on the document follows browser focus navigation instead of opening Add node.
      await page.evaluate(() => { document.activeElement.blur(); document.body.tabIndex = -1; document.body.focus(); });
      await page.keyboard.press('Tab');
      assert.equal(await page.locator('#map-command').isVisible(), false);
      if (width <= 700) await page.locator('#map-view-map').click();
      await page.getByRole('button', { name: 'Fit graph', exact: true }).click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Research layout fits viewport');
      assert.ok(await page.locator('.research-graph-canvas').evaluate(el => el._cyreg.cy.zoom() <= 1), 'Fit keeps a small map at natural scale');
      if (process.env.RESEARCH_UX_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.RESEARCH_UX_SCREENSHOTS, `research-${width}-${theme}.png`) });
      await page.reload();
      await showMap(page);
      await page.locator('[data-graph-ready=true]').waitFor();
      assert.equal(await page.locator('#map-save-state').innerText(), 'Saved privately');
      assert.deepEqual(errors, []);
      console.log(`${width}px ${theme} PASS: login bounds/errors, quick start, edit/save shortcut, reload, empty search, menus and keyboard navigation`);
    } finally { await context.close(); }
  }
  assert.equal(app.piService.usage.records().length, 0);
} finally { await browser?.close(); await app.close(); await fs.rm(dir, {recursive:true, force:true}); }
