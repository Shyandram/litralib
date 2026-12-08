import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-annotations-browser-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'annotation-browser-password' });
const paper = await app.store.create({ title: 'PDF annotation workflow', authors: 'Ada; Lin' });
await fs.mkdir(dir + '/pdfs', { recursive: true });
await fs.writeFile(dir + '/pdfs/original.pdf', readerTestPdf());
paper.pdf = { storedName: 'original.pdf', name: 'original.pdf', size: readerTestPdf().length, uploadedAt: '2026-10-18' }; await app.store.persist();
for (const role of ['user', 'visitor']) await app.settingsStore.createAccount({ username: role, role, password: 'annotation-reader-password' });
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 950 }, hasTouch: width < 768 });
    try {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const login = async (username, password) => { await page.goto(origin + "/?signin=1"); await page.locator('#username').fill(username); await page.locator('#password').fill(password); await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' }); };
      const open = async () => { if (!await page.getByRole('button', { name: 'Read PDF', exact: true }).isVisible()) await page.locator('.paper-title').first().click(); await page.getByRole('button', { name: 'Read PDF', exact: true }).click(); await page.locator('.reader-message').waitFor({ state: 'hidden' }); await page.locator('.page[data-page-number="1"] .textLayer').waitFor(); await page.waitForFunction(() => !document.querySelector('.reader-notes-toggle')?.disabled); };
      await login('admin', 'annotation-browser-password'); await open();
      const notes = page.getByRole('button', { name: /^My highlights and comments/ });
      await notes.click();
      // Each viewport starts with the data left by the preceding run; clear it.
      for (const item of app.store.get(paper.id).readerAnnotationsByOwner?.admin || []) await page.request.delete(`${origin}/api/papers/${paper.id}/annotations/${item.id}?document=${item.source}&fingerprint=${item.fingerprint}`, { headers: { Origin: origin } });
      await page.getByRole('button', { name: 'Refresh my annotations' }).click();
      await page.waitForFunction(() => document.querySelectorAll('.reader-note-card').length === 0);
      await page.getByRole('button', { name: 'Close annotations', exact: true }).click();
      await page.evaluate(() => {
        const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find(node => node.textContent.includes('Research reading'));
        const range = document.createRange(); range.selectNodeContents(span); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      });
      await page.locator('.reader-selection-tools').waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Highlight selected text', exact: true }).click();
      await page.locator('.reader-highlight').first().waitFor();
      await notes.click(); await page.getByRole('button', { name: 'Edit annotation', exact: true }).click();
      const comment = `Viewport ${width}: <img src=x onerror="window.annotationXss=true"> is plain text.`;
      await page.locator('.reader-note-comment').fill(comment); await page.getByLabel('Annotation color', { exact: true }).selectOption('blue');
      await page.getByRole('button', { name: 'Save annotation', exact: true }).click();
      await page.locator('.reader-note-text').filter({ hasText: `Viewport ${width}:` }).waitFor();
      assert.equal(await page.locator('img[src=x]').count(), 0); assert.equal(await page.evaluate(() => window.annotationXss), undefined);
      await page.getByRole('button', { name: 'Edit annotation', exact: true }).click(); await page.locator('.reader-note-comment').fill('Unsaved change'); await page.getByRole('button', { name: 'Cancel annotation editing' }).click();
      assert.equal(await page.locator('.reader-note-text').textContent(), comment);
      await page.getByRole('button', { name: 'Add a note to the current page' }).click(); await page.locator('.reader-note-comment').fill('Saved page-level thought.'); await page.getByRole('button', { name: 'Save annotation', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.reader-note-card').length === 2);
      const downloading = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export annotations as Markdown' }).click();
      const download = await downloading; assert.equal(download.suggestedFilename(), 'paper-annotations.md'); assert.match(await fs.readFile(await download.path(), 'utf8'), /Saved page-level thought/);
      await page.screenshot({ path: `/tmp/litralib-annotations-${width}.png` });
      assert.equal(await page.locator('.reader-notes-panel:not(.motion-ghost *)').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await page.keyboard.press('Escape'); assert.equal(await page.locator('.reader-notes-panel:not(.motion-ghost *)').isVisible(), false); assert.equal(await page.locator('#reader-host').isVisible(), true);
      for (const scale of ['1.5', '2', 'page-fit', 'page-width']) {
        await page.locator('.reader-zoom').selectOption(scale);
        await page.waitForFunction(() => {
          const page = document.querySelector('.page[data-page-number="1"]'), mark = page?.querySelector('.reader-highlight-blue'), text = [...(page?.querySelectorAll('.textLayer span') || [])].find(node => node.textContent.includes('Research reading'));
          if (!mark || !text) return false;
          // The native selection includes glyph ascenders/descenders outside the
          // span's line box; compare against the actual selected text region.
          const range = document.createRange(); range.selectNodeContents(text);
          const a = mark.getBoundingClientRect(), b = range.getBoundingClientRect(); return a.width > 5 && Math.abs(a.left - b.left) < 3 && Math.abs(a.top - b.top) < 3 && Math.abs(a.width - b.width) < 3;
        }, null, { timeout: 7000 }).catch(async error => {
          console.log('ALIGNMENT', scale, await page.evaluate(() => {
            const page = document.querySelector('.page[data-page-number="1"]'), mark = page?.querySelector('.reader-highlight-blue'), text = [...(page?.querySelectorAll('.textLayer span') || [])].find(node => node.textContent.includes('Research reading'));
            const range = document.createRange(); if (text) range.selectNodeContents(text);
            return { mark: mark?.getBoundingClientRect().toJSON(), text: text?.getBoundingClientRect().toJSON(), range: text ? range.getBoundingClientRect().toJSON() : null, canvas: page?.querySelector('.canvasWrapper')?.getBoundingClientRect().toJSON(), layer: page?.querySelector('.reader-highlight-layer')?.getBoundingClientRect().toJSON() };
          }));
          await page.screenshot({ path: `/tmp/litralib-annotations-alignment-${width}.png` }); throw error;
        });
      }
      await page.getByRole('button', { name: 'Close reader and return to library' }).click(); await open();
      await page.locator('.reader-highlight-blue').first().waitFor(); await notes.click(); assert.equal(await page.locator('.reader-note-card').count(), 2);
      const highlightCard = page.locator('.reader-note-card').filter({ has: page.locator('blockquote') });
      page.once('dialog', dialog => dialog.accept()); await highlightCard.getByRole('button', { name: 'Delete annotation', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.reader-note-card').length === 1); assert.equal(await page.locator('.reader-highlight').count(), 0);
      // Even a replacement with unchanged PDF identifiers must not inherit
      // annotations from the earlier attachment revision.
      paper.pdf.uploadedAt = `2026-10-18T00:00:00.${width}Z`; await app.store.persist();
      await page.reload(); await page.locator('#app').waitFor({ state: 'visible' }); await open(); await notes.click();
      assert.equal(await page.locator('.reader-note-card').count(), 0);
      await page.evaluate(() => document.querySelector('#logout-button').click()); await page.locator('#login-screen').waitFor({ state: 'visible' });
      await login('user', 'annotation-reader-password'); await open(); await notes.click(); assert.equal(await page.locator('.reader-note-card').count(), 0);
      await page.evaluate(() => document.querySelector('#logout-button').click()); await page.locator('#login-screen').waitFor({ state: 'visible' });
      let annotationReads = 0; page.on('request', request => { if (request.url().includes('/annotations?')) annotationReads++; });
      await login('visitor', 'annotation-reader-password'); await page.locator('.paper-title').first().click(); await page.getByRole('button', { name: 'Read PDF', exact: true }).click(); await page.locator('.reader-message').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('.reader-notes-toggle').count(), 0); assert.equal(annotationReads, 0);
      assert.deepEqual(errors, []); console.log(`${width}px PASS: highlights, comments/colors, cancel, page notes, export, zoom alignment, persistence, deletion, privacy and read-only Visitors`);
    } finally { await context.close(); }
  }
  assert.equal(app.piService.usage.records().length, 0);
} finally { await browser.close(); app.piService.invalidate(); app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
