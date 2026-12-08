import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-sidebar-collapse-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'sidebar-collapse-password' });
const paper = await app.store.create({ title: 'Sidebar reading layout', authors: 'Ada' });
await fs.mkdir(dir + '/pdfs', { recursive: true }); await fs.writeFile(dir + '/pdfs/paper.pdf', readerTestPdf());
paper.pdf = { storedName: 'paper.pdf', name: 'paper.pdf', size: readerTestPdf().length }; await app.store.persist();
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
try {
  for (const width of [1440, 1024, 768]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + "/?signin=1"); await page.locator('#username').fill('admin'); await page.locator('#password').fill('sidebar-collapse-password'); await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' });
      const sidebar = page.locator('#library-sidebar'), toggle = page.locator('#sidebar-toggle');
      const originalWidth = (await sidebar.boundingBox()).width;
      const mainWidth = (await page.locator('.main-content').boundingBox()).width;
      await page.locator('.paper-title').first().click();
      if (width < 1181) await page.locator('#close-detail').click();
      await toggle.click(); assert.equal(await sidebar.isVisible(), false); assert.equal(await page.locator('#left-panel-resizer').isVisible(), false);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false'); assert.equal(await sidebar.evaluate(node => node.inert), true);
      assert.ok((await page.locator('.main-content').boundingBox()).width > mainWidth - (width >= 1181 ? 410 : 0) + originalWidth - 10);
      if (!await page.getByRole('button', { name: 'Read PDF', exact: true }).isVisible()) await page.locator('.paper-title').first().click();
      await page.getByRole('button', { name: 'Read PDF', exact: true }).click(); await page.locator('.reader-message').waitFor({ state: 'hidden' });
      await page.locator('.reader-page-input').fill('2'); await page.locator('.reader-page-input').dispatchEvent('change');
      const reader = await page.locator('.reader-dialog').evaluate(node => { node.dataset.collapseTest = 'same-reader'; return true; }); assert.ok(reader);
      await toggle.click(); assert.equal(await sidebar.isVisible(), true); assert.ok(Math.abs((await sidebar.boundingBox()).width - originalWidth) < 1);
      await toggle.click(); assert.equal(await page.locator('.reader-page-input').inputValue(), '2'); assert.equal(await page.locator('.reader-dialog').getAttribute('data-collapse-test'), 'same-reader');
      await page.screenshot({ path: `/tmp/litralib-sidebar-collapsed-${width}.png` });
      await page.reload(); await page.locator('#app').waitFor({ state: 'visible' }); assert.equal(await sidebar.isVisible(), false);
      // Desktop preference must not suppress the normal mobile navigation bar.
      await page.setViewportSize({ width: 390, height: 900 }); await page.locator('#mobile-library-toggle').waitFor({ state: 'visible' });
      assert.equal(await toggle.isVisible(), false); assert.equal(await sidebar.isVisible(), true); assert.equal(await sidebar.evaluate(node => node.inert), false);
      if (await page.locator('#detail-panel').isVisible()) await page.locator('#close-detail').click();
      await page.locator('#mobile-library-toggle').click(); assert.equal(await page.locator('#library-navigation').isVisible(), true); await page.keyboard.press('Escape');
      await page.setViewportSize({ width, height: 900 }); await toggle.waitFor({ state: 'visible' }); assert.equal(await sidebar.isVisible(), false);
      await toggle.focus(); await page.keyboard.press('Enter'); assert.equal(await sidebar.isVisible(), true);
      await page.evaluate(() => { document.documentElement.dataset.layout = 'vertical'; });
      await toggle.click(); assert.equal(await sidebar.isVisible(), false); await toggle.click(); assert.equal(await sidebar.isVisible(), true);
      await page.setViewportSize({ width: 390, height: 900 }); await page.evaluate(() => { document.documentElement.dataset.layout = 'horizontal'; });
      await toggle.waitFor({ state: 'visible' }); await toggle.click(); assert.equal(await sidebar.isVisible(), false); await toggle.click(); assert.equal(await sidebar.isVisible(), true);
      assert.deepEqual(errors, []); console.log(`${width}px PASS: collapse/expand, same PDF/page, reload, width preservation, mobile, vertical/horizontal and keyboard`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); app.piService.invalidate(); app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
