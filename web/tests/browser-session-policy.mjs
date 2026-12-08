import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-session-browser-'));
const password = 'session-browser-password';
const app = await createPaperlibServer({ dataDir: directory, pdfDir: path.join(directory, 'pdfs'), password });
let browser;
try {
  for (const role of ['user', 'visitor']) await app.settingsStore.createAccount({ username: role, role, password });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const role of ['admin', 'user', 'visitor']) {
    const context = await browser.newContext({ viewport: { width: role === 'admin' ? 1440 : 390, height: 900 } });
    try {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + "/?signin=1");
      await page.locator('#username').fill(role); await page.locator('#password').fill(password);
      await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' });
      await page.clock.install(); await page.clock.fastForward(31 * 60_000);
      assert.equal(await page.locator('#app').isVisible(), true, 'New browsers must not lock at the old 30-minute default');
      if (role !== 'admin') await page.locator('#mobile-library-toggle').click();
      await page.locator('#settings-button').click(); await page.locator('#settings-dialog[open]').waitFor();
      await page.locator('[data-settings-category="account"]').click();
      const duration = page.locator('#auto-logout-select');
      assert.equal(await duration.inputValue(), '7200');
      for (const minutes of ['30', '7200']) {
        const sync = page.waitForResponse(response => response.url().endsWith('/api/session/activity') && response.request().postDataJSON()?.idleMinutes === Number(minutes));
        await duration.selectOption(minutes); assert.equal((await sync).status(), 200);
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => localStorage.getItem('paperlib-auto-logout-minutes')), minutes);
      }
      assert.deepEqual(errors, []);
      console.log(`${role}: five-day default, old timeout avoided, shorter preference and five-day server synchronization PASS`);
      if (role === 'admin') {
        const research = await context.newPage();
        research.on('pageerror', error => errors.push(error.message));
        await research.goto(origin + '/research.html');
        await showMap(research);
        // An empty map shows the start panel instead of the node inspector.
        const start = research.getByRole('region', { name: 'Start a research map' });
        await start.waitFor({ state: 'visible' });
        await research.evaluate(() => { localStorage.removeItem('paperlib-auto-logout-minutes'); localStorage.setItem('paperlib-last-session-activity', String(Date.now())); });
        await research.clock.install(); await research.clock.fastForward(31 * 60_000);
        assert.equal(await start.isVisible(), true);
        assert.equal(await research.locator('#map-access').isVisible(), false);
        assert.deepEqual(errors, []);
        console.log('Research: five-day default remains valid after the old idle deadline PASS');
      }
    } finally { await context.close(); }
  }
} finally { await browser?.close(); app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(directory, { recursive: true, force: true }); }
