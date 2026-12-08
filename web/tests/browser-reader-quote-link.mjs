// Writer quote links: #read=<paper>&page=<n>&source=<source>&annotation=<id> opens the paper view (PDF beside Ask,
// Notes and Discussion) on that source at the page and briefly marks the annotation, but only for its owner. Another
// account gets the page, no mark and no message. A signed-out visit keeps the place across signing in.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-quote-link-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'quote-link-admin-password' });
const paper = await app.store.create({ title: 'Quote link workflow', authors: 'Ada; Lin' });
await fs.mkdir(dir + '/pdfs', { recursive: true });
await fs.writeFile(dir + '/pdfs/original.pdf', readerTestPdf());
paper.pdf = { storedName: 'original.pdf', name: 'original.pdf', size: readerTestPdf().length, uploadedAt: '2026-11-08' }; await app.store.persist();
await app.settingsStore.createAccount({ username: 'quote-editor', role: 'editor', password: 'quote-editor-password' });
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 950 }, hasTouch: width < 768 });
    try {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const login = async (username, password) => { await page.goto(origin + "/?signin=1"); await page.locator('#username').fill(username); await page.locator('#password').fill(password); await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' }); };
      const logout = async () => { await page.evaluate(() => document.querySelector('#logout-button').click()); await page.locator('#login-screen').waitFor({ state: 'visible' }); };
      await login('admin', 'quote-link-admin-password');
      if (!await page.getByRole('button', { name: 'Read PDF', exact: true }).isVisible()) await page.locator('.paper-title').first().click();
      await page.getByRole('button', { name: 'Read PDF', exact: true }).click(); await page.locator('.reader-message').waitFor({ state: 'hidden' });
      await page.locator('.page[data-page-number="1"] .textLayer').waitFor(); await page.waitForFunction(() => !document.querySelector('.reader-notes-toggle')?.disabled);
      await page.waitForFunction(() => [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].some(node => node.textContent.includes('Research reading')));
      await page.evaluate(() => {
        const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find(node => node.textContent.includes('Research reading'));
        const range = document.createRange(); range.selectNodeContents(span); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      });
      await page.locator('.reader-selection-tools').waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Highlight selected text', exact: true }).click();
      await page.locator('.reader-highlight').first().waitFor();
      const annotation = app.store.get(paper.id).readerAnnotationsByOwner.admin.at(-1);
      const link = `${origin}/#read=${paper.id}&page=1&source=pdf&annotation=${annotation.id}`;

      await page.getByRole('button', { name: 'Close reader and return to library' }).click();
      await page.goto(origin + '/'); await page.locator('#app').waitFor({ state: 'visible' });
      await page.goto(link);
      await page.waitForURL(url => url.pathname === `/paper/${paper.id}` && url.searchParams.get('view') === 'paper' && url.searchParams.get('annotation') === annotation.id);
      await page.locator(`#paper-reader-host .reader-highlight-focus[data-annotation-id="${annotation.id}"]`).first().waitFor({ timeout: 10000 });
      assert.equal(new URL(page.url()).searchParams.get('source'), 'pdf');
      await page.screenshot({ path: `/tmp/litralib-quote-link-${width}.png` });
      await page.waitForFunction(() => !document.querySelector('.reader-highlight-focus'), null, { timeout: 6000 });
      // The library's own read links (no source) still open the library's reader.
      await page.goto(`${origin}/#read=${paper.id}&page=1`);
      await page.locator('#reader-host .page[data-page-number="1"] .textLayer').waitFor({ timeout: 10000 });
      assert.equal(new URL(page.url()).pathname, '/');
      await page.getByRole('button', { name: 'Close reader and return to library' }).click();

      // Signed out: the link survives signing in and lands on the same passage.
      await logout();
      await page.goto(link);
      await page.locator('#login-screen').waitFor({ state: 'visible' });
      await page.locator('#username').fill('admin'); await page.locator('#password').fill('quote-link-admin-password'); await page.locator('#login-form button[type=submit]').click();
      await page.locator(`#paper-reader-host .reader-highlight-focus[data-annotation-id="${annotation.id}"]`).first().waitFor({ timeout: 15000 });
      await page.goto(origin + '/'); await page.locator('#app').waitFor({ state: 'visible' }); await logout();
      await login('quote-editor', 'quote-editor-password');
      await page.goto(origin + '/'); await page.locator('#app').waitFor({ state: 'visible' });
      await page.goto(link);
      await page.locator('#paper-reader-host .page[data-page-number="1"] .textLayer span').first().waitFor({ timeout: 10000 });
      await page.waitForTimeout(800);
      assert.equal(await page.locator('.reader-highlight').count(), 0, "another account sees none of the owner's highlights");
      assert.equal(await page.locator('.reader-highlight-focus').count(), 0);
      const visible = await page.evaluate(() => document.body.innerText);
      assert.doesNotMatch(visible, /annotation (?:not found|unavailable)|not your annotation/i, 'the link never confirms that the annotation exists');
      await page.goto(origin + '/'); await page.locator('#app').waitFor({ state: 'visible' }); await logout();

      // Cleanup for the next viewport.
      await login('admin', 'quote-link-admin-password');
      for (const item of app.store.get(paper.id).readerAnnotationsByOwner?.admin || []) await page.request.delete(`${origin}/api/papers/${paper.id}/annotations/${item.id}?document=${item.source}&fingerprint=${item.fingerprint}`, { headers: { Origin: origin } });
      await logout();
      assert.deepEqual(errors, []); console.log(`${width}px PASS: quote link opens the source page, marks the owner's highlight and stays silent for another account`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); app.piService.invalidate(); app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
