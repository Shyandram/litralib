import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'navigation-'));
const app = await createPaperlibServer({ dataDir: dir, password: 'navigation-test-password' });
let browser;
try {
  const papers = [];
  for (let i = 0; i < 35; i++) papers.push(await app.store.create({ title: `Navigation paper ${i}`, year: '2026', authors: 'A. Researcher', flagged: i % 2 === 0 }));
  const pdf = readerTestPdf(); await fs.writeFile(path.join(app.config.pdfDir, 'test.pdf'), pdf);
  await app.store.setAttachment(papers[0].id, 'pdf', { name: 'test.pdf', storedName: 'test.pdf', size: pdf.length });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  for (const width of [1440, 768, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: width <= 390 ? 568 : 1000 } });
    try {
      await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'navigation-test-password' } });
      const page = await context.newPage(); const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin); await page.locator('.paper-title').first().waitFor();
      await page.keyboard.press('Tab');
      assert.equal(await page.locator('#app .workspace-skip:focus').count(), 1);
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#library-main:focus').count(), 1);
      assert.equal(new URL(page.url()).hash, '');
      await page.evaluate(() => window.scrollTo(0, 900));
      await page.waitForFunction(() => scrollY > 800);
      const bar = await page.locator('.topbar').boundingBox();
      assert.ok(bar.y >= 0 && bar.y + bar.height < (width <= 390 ? 568 : 1000), JSON.stringify(bar));
      if (width <= 760) {
        const nav = await page.locator('.sidebar').boundingBox();
        assert.ok(bar.y >= nav.y + nav.height - 1, 'Topbar must not overlap mobile navigation');
      }
      // Observe real module transitions, including their reduced-motion alternative.
      await page.evaluate(() => {
        window.arrivalCount = 0;
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (...args) { if (['reader-host', 'graph-host', 'library-list-view'].includes(this.id)) window.arrivalCount++; return animate.apply(this, args); };
      });
      for (const reducedMotion of ['no-preference', 'reduce']) {
        await page.emulateMedia({ reducedMotion });
        await page.evaluate(() => { window.arrivalCount = 0; });
        const row = page.locator(`tr[data-paper-id="${papers[0].id}"]`);
        await row.getByRole('button', { name: /^Read PDF:/ }).click();
        await page.locator('.reader-page-input').waitFor();
        assert.ok(await page.locator('.topbar').isVisible());
        await page.getByRole('button', { name: 'Close reader and return to library' }).click();
        if (width <= 760) await page.locator('#mobile-library-toggle').click();
        await page.locator('#paper-graph-button').click();
        await page.locator('#graph-root').waitFor();
        assert.ok(await page.locator('.topbar').isVisible());
        await page.getByRole('button', { name: 'Close paper connections' }).click();
        assert.equal(await page.locator('#library-list-view').isVisible(), true);
        assert.equal(await page.evaluate(() => window.arrivalCount), reducedMotion === 'reduce' ? 0 : 4);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      if (process.env.NAVIGATION_SCREENSHOTS) {
        await fs.mkdir(process.env.NAVIGATION_SCREENSHOTS, { recursive: true });
        await page.evaluate(() => window.scrollTo(0, 900));
        await page.screenshot({ path: path.join(process.env.NAVIGATION_SCREENSHOTS, `navigation-${width}.png`) });
      }
      console.log(`${width}px PASS: pinned header, reader/connections transitions, reduced motion, no overflow`);
    } finally { await context.close(); }
  }
} finally { await browser?.close(); await app.close(); await fs.rm(dir, { recursive: true, force: true }); }
