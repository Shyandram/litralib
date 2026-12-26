import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint, parsePiSummary } from '../src/pi-paper.mjs';
import { OnlinePdfReader } from '../src/online-pdf.mjs';
import { readerTestPdf, readerSlidesPlan } from './fixtures/reader-pdf.mjs';
import { fixtureAnalysisDownload } from './fixtures/analysis-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-paper-workspaces-'));
const sandbox = path.join(dir, 'sandbox');
await promisify(execFile)('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', sandbox]);
const fixtureRead = async () => readerTestPdf({ figures: true });
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'workspace-test-password', piSandboxCommand: sandbox, slidesOptions: { runner: async () => { const plan = JSON.parse(readerSlidesPlan()); plan.slides[0].speakerNotes = 'Explain the input, representation and output, then introduce the reconstruction challenge.'; return { answer: JSON.stringify(plan), provider: 'test', model: 'test' }; } }, onlinePdfReader: new OnlinePdfReader({ fetchPdf: fixtureRead, downloadAnalysis: fixtureAnalysisDownload(fixtureRead) }) });
const paper = await app.store.create({ title: 'Original image restoration architecture', authors: 'Ada; Lin', arxiv: '1706.03762', folders: ['Image restoration'] });
await app.store.create({ title: 'Related image restoration research', authors: 'Mia', folders: ['Image restoration'] });
app.paperAssistant.data.sessions[paper.id] = { threadId: '', messages: [], pi: { chats: {}, summary: { ...parsePiSummary(JSON.stringify({ tldr: 'A research architecture for image restoration.', problem: ['Restore image details.'], method: ['Extract input features.', 'Reconstruct output features.'], contributions: ['A restoration pipeline.'], results: ['See original paper for measured evidence.'], limitations: ['Evidence should be checked in the paper.'], takeaways: ['Read the architecture before reusing the method.'], readingGuide: ['Figure 1 explains the processing.'] })), fingerprint: paperFingerprint(paper), createdAt: '2026-10-17', model: 'test' } } };
await app.paperAssistant.persist();
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
try {
  for (const width of [1600, 1440, 1024, 390]) {
    // Each width generates slides once; the product allows three per account per minute, so each width starts fresh.
    app.slidesService.attempts.clear();
    const context = await browser.newContext({ viewport: { width, height: 950 } });
    try {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + "/?signin=1"); await page.locator('#username').fill('admin'); await page.locator('#password').fill('workspace-test-password'); await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' });
      await page.locator('.paper-title').filter({ hasText: paper.title }).click();
      await page.locator('.pi-block > summary').click();
      await page.getByRole('tab', { name: 'Slides', exact: true }).click();
      const create = page.getByRole('button', { name: /^(Generate|Regenerate) PDF$/ });
      await create.waitFor(); await page.waitForFunction(() => !document.querySelector('.generated-slides-controls button').disabled);
      await create.click();
      const read = page.getByRole('button', { name: 'Read generated slides', exact: true });
      await read.waitFor({ state: 'visible', timeout: 20000 });
      await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(el => el.textContent === 'Read generated slides')?.disabled);
      await page.locator('.generated-slides-notes > summary').click();
      await page.locator('.generated-slides-notes details > summary').click();
      assert.match(await page.locator('.generated-slides-notes').textContent(), /Explain the input, representation/);
      const downloading = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download notes', exact: true }).click();
      assert.equal((await downloading).suggestedFilename(), 'presenter-notes.md');
      // Generated slides open from the Pi section's own button (the details no longer repeat it).
      await read.click();
      await page.locator('.reader-message').waitFor({ state: 'hidden', timeout: 20000 });
      await page.locator('.reader-viewer-container canvas').first().waitFor();
      assert.equal(await page.locator('#library-list-view').isVisible(), false);
      assert.equal(await page.locator('dialog.reader-dialog').count(), 0);
      assert.match(await page.locator('.reader-heading p').textContent(), /Generated slides/);
      assert.equal(await page.locator('.reader-source option[value="generated-slides"]').count(), 1);
      await page.locator('.reader-page-input').fill('6'); await page.locator('.reader-page-input').dispatchEvent('change');
      await page.locator('.reader-viewer-container .page[data-page-number="6"] canvas').waitFor();
      await page.waitForFunction(() => {
        const canvas = document.querySelector('.reader-viewer-container .page[data-page-number="6"] canvas');
        if (!canvas?.width) return false;
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let dark = 0;
        for (let i = 0; i < pixels.length; i += 16) if (pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100 && pixels[i + 3] > 0) dark++;
        return dark > 10;
      });
      for (const theme of ['light', 'dark']) {
        await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
        await page.screenshot({ path: `/tmp/litralib-slides-workspace-${width}-${theme}.png` });
      }
      const openGraph = async () => { if (width <= 760) await page.locator('#mobile-library-toggle').click(); await page.locator('#paper-graph-button').click(); await page.locator('.graph-caption').filter({ hasText: /related papers|connections/ }).waitFor(); };
      await openGraph();
      assert.equal(await page.locator('.reader-dialog').count(), 0);
      assert.equal(await page.locator('#graph-host').isVisible(), true);
      assert.equal(await page.locator('#library-list-view').isVisible(), false);
      assert.equal(await page.locator('dialog.graph-dialog').count(), 0);
      assert.equal(await page.locator('#detail-panel').isVisible(), width >= 1600);
      await page.locator('.graph-options > summary').click();
      for (const mode of ['network', 'mindmap']) {
        await page.locator('#graph-mode').selectOption(mode);
        await page.locator('.graph-canvas canvas').first().waitFor();
        await page.screenshot({ path: `/tmp/litralib-graph-workspace-${width}-${mode}.png` });
        assert.ok(await page.locator('.graph-shell').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      }
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#graph-host').isVisible(), false);
      assert.equal(await page.locator('#library-list-view').isVisible(), true);
      await openGraph();
      if (width <= 760) await page.locator('#mobile-library-toggle').click();
      await page.locator('[data-filter="recent"]').click();
      assert.equal(await page.locator('#graph-host').isVisible(), false);
      assert.equal(await page.locator('#library-list-view').isVisible(), true);
      await openGraph(); await page.locator('#search').fill('restoration');
      assert.equal(await page.locator('.graph-dialog').count(), 0);
      await openGraph(); await page.evaluate(() => document.querySelector('#logout-button').click());
      await page.locator('#login-screen').waitFor({ state: 'visible' });
      assert.equal(await page.locator('.graph-dialog').count(), 0);
      assert.deepEqual(errors, []); assert.equal(app.piService.usage.records().length, [1600, 1440, 1024, 390].indexOf(width) + 1);
      console.log(`${width}px PASS: Pi-generated original-figure slides, inline graph network/mind map, sidebar navigation, search, Escape, logout; one logged Pi request per generation`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); app.slidesService.invalidate(); await app.slidesService.queue; app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
