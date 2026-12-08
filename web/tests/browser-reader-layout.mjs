// Optional browser regression: npm run test:reader-layout (requires Playwright + Chromium).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { OnlinePdfReader } from '../src/online-pdf.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';

import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-reader-layout-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'layout-test-password', onlinePdfReader: new OnlinePdfReader({ fetchPdf: async () => readerTestPdf() }) });
let browser;
try {
  const paper = await app.store.create({ title: 'DNF-SR: Dual-Input and Negative-Aware Feature Fine-Tuning for Real-World Image Super-Resolution', authors: 'Ada; Lin', arxiv: '1706.03762' });
  await fs.mkdir(dir + '/pdfs', { recursive: true });
  for (const kind of ['pdf', 'slides']) {
    await fs.writeFile(dir + '/pdfs/' + kind + '.pdf', readerTestPdf());
    paper[kind] = { storedName: kind + '.pdf', name: kind + '.pdf', size: readerTestPdf().length, uploadedAt: '2026-01-01' };
  }
  await app.store.persist();
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [1600, 1440, 1200, 1024, 768, 760, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + "/?signin=1");
      await page.locator('#username').fill('admin');
      await page.locator('#password').fill('layout-test-password');
      await page.locator('#login-form button[type=submit]').click();
      await page.locator('#app').waitFor({ state: 'visible' });
      const navigationAppearance = () => page.evaluate(() => {
        const style = getComputedStyle(document.querySelector('aside[aria-label="Library navigation"], #app > aside:first-child'));
        return { ...Object.fromEntries(['width', 'height', 'position', 'paddingTop', 'paddingBottom', 'borderTopWidth', 'borderRightWidth', 'borderRadius', 'boxShadow', 'backgroundColor'].map(key => [key, style[key]])), colorScheme: getComputedStyle(document.documentElement).colorScheme };
      });
      const checkLayout = async () => {
        const result = await page.evaluate(() => {
          const host = document.querySelector('#reader-host').getBoundingClientRect();
          // Outer document width alone misses clipped grid children: check the actual reader tracks.
          const problems = [];
          for (const selector of ['.reader-shell', '.reader-header', '.reader-toolbar', '.reader-body', '.reader-viewer-container']) {
            const element = document.querySelector(selector), rect = element.getBoundingClientRect();
            if (rect.left < host.left - 1 || rect.right > host.right + 1) problems.push(selector + ' escapes middle column');
            if (selector !== '.reader-viewer-container' && element.scrollWidth > rect.width + 1) problems.push(selector + ' clips controls');
          }
          for (const element of document.querySelectorAll('.reader-header .button, .reader-toolbar .button, .reader-toolbar input, .reader-toolbar select')) {
            if (!element.getClientRects().length) continue;
            const rect = element.getBoundingClientRect();
            if (rect.left < host.left - 1 || rect.right > host.right + 1) problems.push('reader control is outside workspace');
          }
          if (host.bottom > innerHeight + 1) problems.push('reader extends below viewport');
          if (document.querySelector('.reader-viewer-container').clientHeight < 100) problems.push('PDF has no reading space');
          return problems;
        });
        assert.deepEqual(result, [], `${width}px layout`);
      };
      const waitForReader = async label => {
        const source = { 'Read online':'Online PDF', 'Read PDF':'Paper PDF', 'Read slides':'Uploaded slides' }[label];
        // Wait for the selected document, rather than the previous reader's hidden loader.
        await page.locator('.reader-heading p').filter({hasText:source}).waitFor();
        await page.locator('.reader-message').waitFor({state:'hidden',timeout:20000});
        await page.locator('.reader-viewer-container canvas').first().waitFor();
      };
      // The details have one Read (the paper PDF here); the reader's Document list opens the online copy and the slides.
      const openSource = async label => {
        if (label === 'Read PDF') { await page.getByRole('button', { name: 'Read PDF', exact: true }).click(); return; }
        if (!await page.locator('#reader-host').isVisible()) { await page.getByRole('button', { name: 'Read PDF', exact: true }).click(); await waitForReader('Read PDF'); }
        await page.locator('.reader-more > summary').click();
        const value = await page.locator('.reader-source option').evaluateAll((options, prefix) => options.find(option => option.value.startsWith(prefix))?.value, label === 'Read online' ? 'online:' : 'slides');
        await page.locator('.reader-source').selectOption(value);
      };
      for (const label of ['Read online', 'Read PDF', 'Read slides']) {
        if (!await page.locator('#detail-panel').isVisible()) await page.locator('.paper-title').first().click();
        const beforeReader = await navigationAppearance();
        await openSource(label);
        await waitForReader(label);
        assert.equal(await page.getByRole('button', { name: 'Close reader and return to library' }).innerText(), '×');
        if (width >= 1600 && label === 'Read PDF') {
          await page.getByRole('button', { name: label, exact: true }).click();
          // Source availability is checked before the asynchronous same-document toggle.
          await page.locator('#reader-host').waitFor({ state: 'hidden' });
          assert.equal(await page.locator('#library-list-view').isVisible(), true);
          await page.getByRole('button', { name: label, exact: true }).click();
          await waitForReader(label);
        }
        assert.deepEqual(await navigationAppearance(), beforeReader, 'Loading PDF styles must not change library navigation');
        // Reopening details must never tear down or reload the middle PDF workspace.
        await page.locator('.reader-page-input').fill('2');
        await page.locator('.reader-page-input').dispatchEvent('change');
        await page.locator('.reader-zoom').selectOption('1.5');
        await page.evaluate(() => { window.readerBeforeDetails = document.querySelector('.reader-dialog'); });
        for (let attempt = 0; attempt < 2; attempt++) {
          if (await page.locator('#detail-panel').isVisible()) await page.locator('#close-detail').click();
          assert.equal(await page.locator('#detail-panel').isVisible(), false);
          await page.getByRole('button', { name: 'Show paper details', exact: true }).click();
          assert.equal(await page.locator('#detail-panel').isVisible(), true, `${width}px details reopening`);
          assert.equal(await page.locator('#reader-host').isVisible(), true);
          assert.equal(await page.locator('#library-list-view').isVisible(), false);
          assert.equal(await page.evaluate(() => window.readerBeforeDetails === document.querySelector('.reader-dialog')), true);
          assert.equal(await page.locator('.reader-page-input').inputValue(), '2');
          assert.equal(await page.locator('.reader-zoom').inputValue(), '1.5');
        }
        await page.locator('#close-detail').focus();
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#detail-panel').isVisible(), false);
        assert.equal(await page.locator('#reader-host').isVisible(), true);
        await page.locator('.reader-zoom').selectOption('page-width');
        await checkLayout();
        await page.getByRole('button', { name: 'Toggle document outline' }).click();
        await checkLayout();
        await page.getByRole('button', { name: 'Toggle document outline' }).click();
        await page.locator('.reader-zoom').selectOption('2');
        await checkLayout(); // Intentional zoom overflow must stay inside the PDF viewport.
        await page.locator('.reader-zoom').selectOption('page-width');
        if (label === 'Read online' && width === 1440) {
          // Sidebar width changes and viewport resizing must not clip controls or the document.
          await page.evaluate(() => document.documentElement.style.setProperty('--left-panel-width', '480px'));
          await checkLayout();
          await page.setViewportSize({ width: 390, height: 900 });
          await page.waitForFunction(() => document.querySelector('#reader-host').getBoundingClientRect().bottom <= innerHeight + 1);
          await checkLayout();
          await page.setViewportSize({ width, height: 900 });
          await page.waitForFunction(() => document.querySelector('#reader-host').getBoundingClientRect().bottom <= innerHeight + 1);
          await checkLayout();
          await page.evaluate(() => document.documentElement.dataset.layout = 'vertical');
          await page.waitForFunction(() => document.querySelector('#reader-host').getBoundingClientRect().bottom <= innerHeight + 1);
          await checkLayout();
          await page.evaluate(() => delete document.documentElement.dataset.layout);
        }
        await page.getByRole('button', { name: 'Close reader and return to library' }).click();
        assert.equal(await page.locator('#library-list-view').isVisible(), true);
        assert.equal(await page.locator('#reader-host').isVisible(), false);
        for (const filter of ['flagged', 'recent', 'all']) {
          if (width <= 760) await page.locator('#mobile-library-toggle').click();
          await page.locator(`[data-filter="${filter}"]`).click();
        }
        assert.deepEqual(await navigationAppearance(), beforeReader, 'Navigation must stay stable after closing reader and selecting a library view');
      }
      assert.deepEqual(errors, []);
      console.log(`${width}px PASS: online/PDF/slides layout, close/reopen details without losing page or zoom, outline and return to list`);
    } finally { await context.close(); }
  }
} finally {
  await browser?.close();
  app.piService.invalidate();
  app.server.closeAllConnections();
  if (app.server.listening) await new Promise(resolve => app.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}
