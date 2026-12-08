import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { researchGraphDocuments } from './fixtures/research-graph-cases.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-mobile-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'research-mobile-password' });
let browser;
try {
  const ids = new Map();
  for (const item of researchGraphDocuments) {
    const paper = await app.store.create({ title: item.id === 'a' ? 'How urban trees cool streets during drought: evidence from contrasting water conditions' : 'Evidence study ' + item.id, authors: 'Ada Ecologist; Lin Researcher; Grace Scientist; Sam Botanist; Jordan Geographer; Taylor Hydrologist', year: '2025' }); ids.set(item.id, paper.id);
    app.paperAssistant.data.sessions[paper.id] = { pi: { summary: { results: [item.text], keywords: item.keywords, fingerprint: paperFingerprint(paper) } } };
  }
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve)); const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const [width, height] of [[320, 568], [390, 844], [430, 932], [768, 1024], [1440, 1000]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 768 });
    try {
      const page = await context.newPage(), errors = []; let retrievals = 0;
      await page.route('**/api/research/workspaces', async route => { if (route.request().method() === 'GET') await new Promise(resolve => setTimeout(resolve, 400)); await route.continue(); });
      page.on('pageerror', error => errors.push(error.message)); page.on('request', request => { if (request.url().endsWith('/api/research/retrieve')) retrievals++; });
      await page.goto(origin + "/?signin=1"); await page.locator('#username').fill('admin'); await page.locator('#password').fill('research-mobile-password'); await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' });
      if (width < 760) await page.locator('#mobile-library-toggle').click();
      await page.locator('#paper-graph-button').click();await page.locator('.graph-options > summary').click();
      const initialLoad = page.waitForResponse(response => response.url().endsWith('/api/research/workspaces') && response.request().method() === 'GET');
      await page.getByRole('button',{name:'Advanced investigation tools',exact:true}).click(); await page.locator('#research-question').waitFor();
      assert.equal(await page.locator('.research-tabs').isVisible(), false); assert.equal(await page.locator('.research-decomposition').getAttribute('open'), null);
      const cta = await page.getByRole('button', { name: 'Find relevant papers', exact: true }).boundingBox();
      assert.ok(cta.y + cta.height <= height, `${width}px initial action must be visible`);
      if (process.env.RESEARCH_MOBILE_SCREENSHOTS) { await fs.mkdir(process.env.RESEARCH_MOBILE_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.RESEARCH_MOBILE_SCREENSHOTS, `start-${width}.png`) }); }
      await page.locator('#research-question').fill(`Why does tree cooling decline during drought?`);
      await page.getByRole('button', { name: 'Find relevant papers', exact: true }).click();
      await page.locator('.research-result-views').waitFor(); assert.equal(retrievals, 1, 'one action starts retrieval without a second search form');
      assert.equal(await page.locator('.research-tabs > button').count(), 3);
      if (width >= 768) await page.locator('[data-result-view=papers]').click();
      await initialLoad;
      assert.equal(await page.locator('[data-result-view=papers]').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.research-definition').getAttribute('open'), null, 'delayed initialization must not reopen the composer');
      const first = page.locator('.research-result-paper').first();
      if (process.env.RESEARCH_MOBILE_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.RESEARCH_MOBILE_SCREENSHOTS, `papers-${width}.png`) });
      const firstBox = await first.boundingBox(); assert.ok(firstBox.y < height - 70, `${width}px results at ${firstBox.y} must be visible without scrolling through graph controls`);
      const readButton = first.getByRole('button', { name: 'Read evidence', exact: true }); await readButton.scrollIntoViewIfNeeded();
      const scrollBeforeReading = await page.locator('.graph-canvas.graph-research-view').evaluate(node => node.scrollTop);
      await readButton.click();
      const compact = width <= 1050;
      const reader = compact ? page.getByRole('dialog', { name: 'Read paper evidence' }) : page.getByRole('complementary', { name: 'Selected graph evidence' });
      await reader.waitFor(); assert.match(await reader.innerText(), /Tree cooling declines/);
      if (compact) {
        assert.ok(Number.parseFloat(await reader.locator('blockquote').first().evaluate(node => getComputedStyle(node).fontSize)) >= 15);
        await reader.getByRole('button', { name: 'Back to results', exact: true }).click();
        assert.ok(Math.abs((await page.locator('.graph-canvas.graph-research-view').evaluate(node => node.scrollTop)) - scrollBeforeReading) < 2, 'closing evidence retains result position');
        await readButton.click(); await reader.waitFor();
      }
      await reader.getByRole('button', { name: 'Save passage', exact: true }).first().click();
      await reader.getByRole('button', { name: 'Passage saved', exact: true }).waitFor();
      if (process.env.RESEARCH_MOBILE_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.RESEARCH_MOBILE_SCREENSHOTS, `reading-${width}.png`) });
      await reader.getByRole('button', { name: 'Review saved evidence', exact: true }).click();
      assert.equal(await page.locator('.research-evidence-sheet').count(), 0); assert.equal(await page.locator('.research-finding').count(), 1);
      await page.getByRole('button', { name: 'My answer', exact: true }).click(); await page.locator('#research-answer').fill('Cooling is conditional on water transport; check the original evidence.');
      await page.getByRole('button', { name: 'Save investigation', exact: true }).click(); await page.locator('.research-status').filter({ hasText: 'Investigation saved privately' }).waitFor();
      await page.getByRole('button', { name: 'Find papers', exact: true }).click(); await page.locator('[data-result-view=graph]').click(); await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      await page.locator('.research-graph-tools > summary').click(); await page.getByRole('combobox', { name: 'Focus a graph node' }).selectOption(ids.get('c'));
      if (compact) { await page.getByRole('dialog', { name: 'Read paper evidence' }).waitFor(); await page.getByRole('button', { name: 'Back to results', exact: true }).click(); }
      await page.getByRole('button', { name: 'Expand research graph', exact: true }).click(); await page.getByRole('dialog', { name: 'Expanded research graph' }).waitFor();
      await page.keyboard.press('Escape'); assert.equal(await page.locator('.research-graph-dialog').count(), 0); assert.equal(await page.locator('.research-workbench').isVisible(), true);
      const overflow = await page.evaluate(() => [...document.querySelectorAll('.research-workbench,.research-toolbar,.research-tabs,.research-result-paper,.research-visual-graph')].filter(node => node.getClientRects().length && node.scrollWidth > node.clientWidth + 2).map(node => node.className)); assert.deepEqual(overflow, [], `${width}px horizontal overflow`);
      assert.deepEqual(errors, []); console.log(`${width}×${height} PASS: one-action start, visible results, paper reading, saved evidence, answer, graph and fullscreen return.`);
    } finally { await context.close(); }
  }
  assert.equal(app.piService.usage.overview('admin', 'admin').used, 0);
} finally { await browser?.close(); app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
