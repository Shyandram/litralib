import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { researchGraphDocuments } from './fixtures/research-graph-cases.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-graphrag-browser-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'graph-browser-password', piOptions: { runner: async () => ({ answer: JSON.stringify({ claims: [{ text: 'Cooling appears conditional on water transport.', evidenceIds: ['E1', 'E2'] }], uncertainties: ['Verify the original source papers.'] }) }) } });
let browser;
try {
  const ids = new Map();
  for (const item of researchGraphDocuments) { const paper = await app.store.create({ title: 'Evidence study ' + item.id }); ids.set(item.id, paper.id); app.paperAssistant.data.sessions[paper.id] = { pi: { summary: { results: [item.text], keywords: item.keywords, fingerprint: paperFingerprint(paper) } } }; }
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [1440, 768, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    try {
      const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + "/?signin=1"); await page.locator('#username').fill('admin'); await page.locator('#password').fill('graph-browser-password'); await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' });
      if (width < 760) await page.locator('#mobile-library-toggle').click();
      await page.locator('#paper-graph-button').click();await page.locator('.graph-options > summary').click();await page.getByRole('button',{name:'Advanced investigation tools',exact:true}).click(); await page.locator('#research-question').fill('Why does tree cooling decline during drought?');
      await page.getByRole('button', { name: 'Find relevant papers', exact: true }).click();
      await page.locator('.research-result-views').waitFor();
      if (width < 768) await page.locator('[data-result-view=graph]').click();
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      await page.locator('.research-retrieval-details > summary').click();
      assert.match(await page.locator('.research-retrieval-details').innerText(), /2 reached through shared concepts/);
      await page.locator('.research-graph-tools > summary').click();
      await page.getByRole('combobox', { name: 'Focus a graph node' }).selectOption(ids.get('c'));
      if (width <= 1050) await page.getByRole('button', { name: 'Back to results', exact: true }).click();
      await page.getByRole('button', { name: 'Expand research graph', exact: true }).click();
      await page.getByRole('dialog', { name: 'Expanded research graph' }).waitFor();
      const inspector = page.getByRole('complementary', { name: 'Selected graph evidence' });
      await inspector.locator('.research-evidence-why > summary').click();
      assert.match(await inspector.innerText(), /Hydraulic conductance controls stomatal closure/);
      assert.match(await inspector.innerText(), /Root resistance → Hydraulic conductance/);
      await inspector.getByRole('button', { name: 'Save passage', exact: true }).click();
      await page.getByRole('button', { name: 'Collapse expanded research graph', exact: true }).click();
      await page.locator('.research-graph-tools > summary').click();
      await page.getByRole('button', { name: 'Zoom research graph in', exact: true }).click(); await page.getByRole('button', { name: 'Fit graph', exact: true }).click();
      await page.locator('.research-ai-options > summary').click();
      await page.getByRole('button', { name: 'Generate cited answer · 1 Pi request', exact: true }).click();
      await page.getByRole('button', { name: 'Use answer and capture its sources', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Use answer and capture its sources', exact: true }).click();
      await page.locator('.research-status').filter({ hasText: 'AI draft added' }).waitFor();
      assert.match(await page.locator('#research-answer').inputValue(), /evidence [a-f0-9-]+/);
      await page.getByRole('button', { name: 'Save investigation', exact: true }).click(); await page.locator('.research-status').filter({ hasText: 'Investigation saved privately' }).waitFor();
      await page.getByRole('button', { name: /^Saved evidence/ }).click();
      await page.getByRole('button', { name: 'View question map', exact: true }).click(); await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      await page.locator('.research-graph-tools > summary').click();
      await page.getByRole('combobox', { name: 'Focus a graph node' }).selectOption('question');
      await page.locator('.research-graph-tools > summary').click();
      await page.getByRole('button', { name: 'Back to question', exact: true }).click();
      const overflow = await page.evaluate(() => [...document.querySelectorAll('.research-workbench,.research-panel,.research-visual-graph,.research-graph-inspector')].filter(node => node.getClientRects().length).map(node => ({ cls: node.className, width: node.clientWidth, scroll: node.scrollWidth })).filter(item => item.scroll > item.width + 2));
      assert.deepEqual(overflow, [], `${width}px overflow`);
      if (process.env.GRAPHRAG_SCREENSHOT_DIR) { await fs.mkdir(process.env.GRAPHRAG_SCREENSHOT_DIR, { recursive: true }); await page.screenshot({ path: path.join(process.env.GRAPHRAG_SCREENSHOT_DIR, `question-graph-${width}.png`) }); }
      if (width < 760) await page.locator('#mobile-library-toggle').click();
      await page.locator('#logout-button').click(); await page.locator('#login-form').waitFor({ state: 'visible' }); assert.equal(await page.locator('.research-visual-graph').count(), 0); assert.deepEqual(errors, []);
      console.log(`GraphRAG ${width}px PASS: graph traversal, node selection, capture, cited synthesis, saved answer, question graph, layout and logout.`);
    } finally { await context.close(); }
  }
  assert.equal(app.piService.usage.overview('admin', 'admin').used, 4);
} finally { await browser?.close(); app.researchGraph.invalidate(); await app.researchGraph.queue; app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
