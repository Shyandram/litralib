import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
import { runFixture } from './fixtures/research-analysis.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-run-browser-'));
let calls = 0, slow = false;
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'run-browser-password', piOptions: { runner: async ({ prompt }) => { calls++; if (slow) await new Promise((r) => setTimeout(r, 700)); return { answer: JSON.stringify(runFixture(prompt)) }; } } });
let browser;
try {
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const paper = await app.store.create({ title: 'Cooling field study', abstract: 'Cooling was lower at one dry site because water was scarce.' });
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } }),
      errors = [];
    try {
      const api = async (url, { method = 'GET', data } = {}) => (await (await context.request.fetch(origin + url, { method, headers: { Origin: origin }, ...(data ? { data } : {}) })).json()).data;
      await api('/api/session', { method: 'POST', data: { username: 'admin', password: 'run-browser-password' } });
      const question = crypto.randomUUID();
      const record = await api('/api/research/workspaces', { method: 'POST', data: { question: 'Run ' + width, subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: question, type: 'question', label: 'Why is cooling lower at dry sites?', details: '', interpretation: '', origin: 'user' }], edges: [] } } });
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.goto(origin + '/research.html?id=' + record.id);
      await showMap(page);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      const list = page.locator('.research-graph-node-list');
      if ((await list.getAttribute('open')) === null) await list.locator('summary').click();
      await list.getByRole('button', { name: 'question: Why is cooling lower at dry sites?' }).click();
      if (await page.locator('#map-view-details').isVisible()) await page.locator('#map-view-details').click();
      const before = calls;
      await page.locator('#map-editor').getByRole('button', { name: 'Investigate with Pi', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Pi research run' });
      const run = dialog.getByRole('button', { name: 'Run research · up to 2 Pi requests', exact: true });
      await run.waitFor();
      assert.equal(calls, before, 'opening the run tab never calls Pi');
      assert.equal(await dialog.getByRole('button', { name: 'Research run', exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await dialog.getByRole('combobox', { name: 'Investigate from' }).inputValue(), question);
      await dialog.getByRole('textbox', { name: 'What should Pi investigate? (optional)', exact: true }).fill('Focus on soil water.');
      await page.waitForFunction(() => ![...document.querySelectorAll('button')].find((b) => b.textContent === 'Run research · up to 2 Pi requests')?.disabled);
      await run.click();
      await dialog.getByRole('heading', { name: 'Run summary', exact: true }).waitFor();
      assert.equal(calls, before + 2);
      const steps = await dialog.locator('.map-run-steps li').allTextContents();
      assert.equal(steps.length, 4);
      for (const label of ['Plan the study', 'Search your library', 'Assess the evidence', 'Prepare proposals']) assert.ok(steps.some((s) => s.startsWith(label) && /done/.test(s)), label);
      const items = dialog.locator('.map-analysis-recommendation');
      const evidence = items.filter({ hasText: 'Keep a passage as evidence' });
      assert.match(await evidence.textContent(), /Cooling was lower at one dry site because water was scarce\./);
      assert.match(await evidence.textContent(), /Pi note: /, "Pi's notes are labelled as Pi's");
      assert.doesNotMatch(await evidence.textContent(), /Agent note/);
      if (process.env.RESEARCH_RUN_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_RUN_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RESEARCH_RUN_SCREENSHOTS, `run-${width}.png`) });
      }
      await items.filter({ hasText: 'Water availability limits cooling' }).first().getByRole('button', { name: 'Accept into draft', exact: true }).click();
      await evidence.getByRole('button', { name: 'Accept into draft', exact: true }).click();
      await evidence.getByText('Accepted into draft', { exact: false }).waitFor();
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await page.locator('#map-save').click();
      await page.locator('#map-status').filter({ hasText: 'saved privately' }).waitFor();
      const saved = await api('/api/research/workspaces/' + record.id);
      const [finding] = saved.findings;
      assert.equal(finding.evidence.paperId, paper.id);
      assert.equal(finding.proposedBy, 'Pi');
      assert.match(finding.note, /^Pi note: /);
      if (width === 1440) {
        // A run finishing in the background does not pop the dialog open over the editor.
        slow = true;
        await page.locator('#map-editor').getByRole('button', { name: 'Investigate with Pi', exact: true }).first().click().catch(() => {});
        if (!(await dialog.isVisible())) await page.locator('#map-analysis').click();
        await dialog.getByRole('button', { name: 'Research run', exact: true }).click();
        await run.click();
        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await page.locator('#map-inbox').filter({ hasText: /Inbox \([1-9]/ }).waitFor({ timeout: 20000 });
        await page.waitForTimeout(300);
        assert.equal(await dialog.isVisible(), false, 'the finished run waits in the inbox instead of reopening the dialog');
        slow = false;
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `no horizontal overflow at ${width}px`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log('research run browser checks passed');
} finally {
  await browser?.close();
  await new Promise((r) => app.server.close(r));
}
