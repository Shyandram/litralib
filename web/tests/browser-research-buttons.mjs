// Research map, fewest visible buttons: the header holds the map picker, Pi review, Save and one More (at most five
// items); adding nodes lives in the board's "Add to map"; Connect is a board tool (drag on a mouse, a chooser on touch);
// "Draft from my papers" is a mode inside Pi review; a new map is the picker's first choice.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-buttons-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'research-buttons-password' });
let browser;
try {
  const paper = await app.store.create({ title: 'Drought and cooling', abstract: 'Drought reduces the observed cooling effect.' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true], [320, 700, true]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    try {
      assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'research-buttons-password' } })).status(), 200);
      const challenge = crypto.randomUUID(), idea = crypto.randomUUID();
      const created = await context.request.post(origin + '/api/research/workspaces', { headers: { Origin: origin }, data: {
        question: `Buttons ${width}`, paperIds: [paper.id], subquestions: [], answer: '', nextSteps: '', findings: [],
        canvas: { version: 1, includeLegacy: false, nodes: [
          { id: challenge, type: 'challenge', label: 'Cooling is hard to measure', details: '', position: { x: 0, y: 200 } },
          { id: idea, type: 'idea', label: 'Use street sensors', details: '', position: { x: 300, y: 200 } },
        ], edges: [] },
      } });
      assert.equal(created.status(), 201);
      const workspace = (await created.json()).data;
      const page = await context.newPage(), errors = [];
      page.setDefaultTimeout(10000);
      page.on('pageerror', (error) => errors.push(error.message));
      // Writer is on for this library: Write in Writer belongs in the header (phones too).
      await page.route('**/api/writing', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { enabled: true } }) }));
      await page.goto(origin + '/research.html?id=' + workspace.id);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({ state: 'attached' });

      // The header: picker, Pi review, Save, More. No New, ＋ Node, Connect or phone copies.
      const header = await page.locator('.map-header').evaluate((root) => [...root.querySelectorAll('button, summary, select')]
        .filter((element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && !element.closest('.map-menu > div'); })
        .map((element) => element.id || element.textContent.trim()));
      assert.deepEqual(header, ['map-saved', 'map-analysis', 'map-writing', 'map-save', 'More'], `${width}: header ${header}`);
      for (const gone of ['map-new', 'map-add', 'map-draft', 'map-phone-connect', 'map-phone-analysis', 'map-phone-writing']) assert.equal(await page.locator('#' + gone).count(), 0, `${gone} is gone`);
      assert.equal(await page.locator('#map-saved option').first().textContent(), '＋ New research map');

      // More: at most five items and the privacy note.
      await page.locator('.map-menu > summary').click();
      const items = await page.locator('.map-menu > div').evaluate((menu) => [...menu.querySelectorAll('button, label')].filter((element) => element.getBoundingClientRect().height > 0).map((element) => element.textContent.trim()));
      assert.deepEqual(items, ['Rename map', 'Refresh sources', 'Export brief', 'Watch for new papers', 'Delete map'], `${width}: More ${items}`);
      assert.match(await page.locator('.map-menu > div p').textContent(), /Private to your account/);
      await page.locator('.map-menu > summary').click();

      // Connect is a board tool, shown in the Map view only.
      if (touch && (await page.locator('#map-view-map').getAttribute('aria-pressed')) !== 'true') await page.locator('#map-view-map').click();
      if ((await page.locator('#map-mode-map').getAttribute('aria-pressed')) !== 'true') await page.locator('#map-mode-map').click();
      const connect = page.locator('.map-board-toolbar #map-connect');
      await connect.waitFor({ state: 'visible' });
      // Add to map stays usable beside Connect and Tidy up: its first type is fully in view, nothing scrolls sideways.
      const question = await page.locator('.map-palette [data-node-type="question"]').boundingBox();
      const palette = await page.locator('.map-palette').boundingBox();
      assert.ok(question && question.x >= palette.x - 1 && question.x + question.width <= palette.x + palette.width + 1 && question.x + question.width <= width, `${width}: Question is cut off (${JSON.stringify(question)} in ${JSON.stringify(palette)})`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: Map view scrolls sideways`);
      if (process.env.MAP_BUTTONS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.MAP_BUTTONS_SCREENSHOT_DIR}/map-board-${width}.png` });
      if (touch) {
        await page.locator('#map-node-type').waitFor({ state: 'attached' });
        const box = await connect.boundingBox();
        assert.ok(box.height >= 44, `Connect is ${box.height}px tall`);
        await connect.click();
        if (await page.locator('#map-view-details').isVisible() && (await page.locator('#map-view-details').getAttribute('aria-pressed')) !== 'true') await page.locator('#map-view-details').click();
        await page.locator('select[aria-label="Connection source"]').waitFor({ state: 'visible' });
        assert.equal(await connect.getAttribute('aria-pressed'), 'false', 'touch opens the chooser, not a drag mode');
      } else {
        await connect.click();
        assert.equal(await connect.getAttribute('aria-pressed'), 'true');
        await connect.click();
        assert.equal(await connect.getAttribute('aria-pressed'), 'false');
      }
      if (touch) await page.locator('#map-view-map').click();
      await page.locator('#map-mode-storyline').click();
      await page.locator('.map-board-toolbar #map-connect').waitFor({ state: 'hidden' });

      // Draft from my papers is a mode of Pi review.
      await page.locator('#map-analysis').click();
      const dialog = page.locator('.map-analysis-dialog');
      await dialog.waitFor({ state: 'visible' });
      await dialog.getByRole('button', { name: 'Draft from my papers', exact: true }).waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });

      // A new map is the picker's first choice; the picker then names the unsaved map, so New can be chosen again.
      const picker = page.locator('#map-saved');
      await picker.selectOption({ label: '＋ New research map' });
      await page.locator('#map-status').filter({ hasText: 'Storyline' }).filter({ hasText: 'Add to map' }).waitFor();
      const current = async () => picker.evaluate((select) => select.selectedOptions[0]?.textContent);
      assert.equal(await current(), 'Unsaved map', 'an unsaved map is not shown as the New choice');
      await page.locator('#map-status').evaluate((element) => { element.textContent = ''; });
      await picker.selectOption({ label: '＋ New research map' });
      await page.locator('#map-status').filter({ hasText: 'Start with a question' }).waitFor();
      assert.equal(await current(), 'Unsaved map');
      assert.equal(await page.locator('#map-watch').isDisabled(), true);
      assert.equal(await page.locator('#map-delete').isDisabled(), true);

      if (touch) assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: no sideways scroll`);
      if (process.env.MAP_BUTTONS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.MAP_BUTTONS_SCREENSHOT_DIR}/map-buttons-${width}.png` });
      assert.deepEqual(errors, []);
      console.log(`${width}px PASS: header, More ≤5, Connect tool, Draft in Pi review, New from the picker`);
    } finally { await context.close(); }
  }
} finally {
  await browser?.close(); app.piService?.invalidate?.(); app.server.closeAllConnections();
  await new Promise((resolve) => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true });
}
