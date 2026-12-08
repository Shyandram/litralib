// "Draft from my papers": the Storyline's button opens the Pi panel in draft mode without asking Pi; one request
// proposes lines from the map's papers; each is accepted one at a time and only Save keeps them.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-draft-browser-'));
let calls = 0, lastPrompt = '';
const add = (key, type, label, extra = {}) => ({ type: 'add_node', reason: 'Belongs in the story.', caveat: '', nodeIds: [], evidenceIds: [], proposal: { type, key, label, details: '', ...extra } });
const answer = { summary: 'Drought limits how much street trees cool.', strengths: [{ text: 'The field study supports the motivation.', nodeIds: [], evidenceIds: [] }], concerns: [], limitations: [],
  recommendations: [add('why', 'motivation', 'Cities overheat in dry summers'), add('hard', 'challenge', 'Cooling is hard to measure across sites', { connectTo: 'new:why', direction: 'from', relation: 'leads to' })] };
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'draft-browser-password',
  piOptions: { runner: async ({ prompt }) => { calls++; lastPrompt = prompt; return { answer: JSON.stringify(answer) }; } } });
let browser;
try {
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const paper = await app.store.create({ title: 'Cooling field study', abstract: 'Cooling was lower at one dry site because water was scarce.' });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } }), errors = [];
    try {
      await context.request.post(origin + '/api/session', { data: { username: 'admin', password: 'draft-browser-password' } });
      const question = crypto.randomUUID();
      const record = (await (await context.request.post(origin + '/api/research/workspaces', { headers: { Origin: origin }, data: {
        question: 'Tree cooling', subquestions: [], paperIds: [paper.id], findings: [], answer: '', nextSteps: '',
        canvas: { version: 1, includeLegacy: false, nodes: [{ id: question, type: 'question', label: 'Why does tree cooling decline during drought?', details: '', interpretation: '', origin: 'user' }], edges: [] } } })).json()).data;
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.goto(origin + '/research.html?id=' + record.id);
      await page.locator('.research-visual-graph[data-graph-ready=true]').first().waitFor({ state: 'attached' });
      const board = page.locator('#map-view-map');
      if (await board.isVisible() && await board.getAttribute('aria-pressed') !== 'true') await board.click();
      // "Draft from my papers" is a mode of Pi review (one AI entry on the map).
      assert.equal(await page.locator('#map-mode-storyline').getAttribute('aria-pressed'), 'true', 'the map opens on the Storyline');
      assert.equal(await page.locator('#map-draft').count(), 0, 'no separate Draft button');
      const before = calls;
      await page.locator('#map-analysis').click();
      await page.locator('.map-analysis-dialog').getByRole('button', { name: 'Draft from my papers', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Draft from my papers' });
      const run = dialog.getByRole('button', { name: 'Draft from my papers · 1 request', exact: true });
      await run.waitFor();
      assert.equal(calls, before, 'opening the panel never asks Pi');
      assert.equal(await dialog.getByRole('button', { name: 'Draft from my papers', exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await dialog.getByRole('combobox', { name: 'Design from' }).isHidden(), true, 'a draft has no anchor');
      await dialog.getByRole('textbox', { name: 'Anything to steer the draft? (optional)', exact: true }).fill('A short workshop paper.');
      await run.click();
      await dialog.getByRole('heading', { name: 'Storyline overview', exact: true }).waitFor();
      assert.equal(calls, before + 1);
      assert.match(lastPrompt, /FIRST STORYLINE/);
      assert.match(lastPrompt, /Cooling field study/);
      assert.match(lastPrompt, /workshop paper/);
      const steps = dialog.locator('.map-analysis-recommendation');
      assert.equal(await steps.count(), 2);
      const accept = (i) => steps.nth(i).getByRole('button', { name: 'Accept into draft', exact: true });
      assert.equal(await accept(1).isDisabled(), true, 'a line that builds on another waits for it');
      await accept(0).click();
      await steps.nth(0).getByText('Accepted into draft', { exact: false }).waitFor();
      await accept(1).click();
      await steps.nth(1).getByText('Accepted into draft', { exact: false }).waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `no horizontal overflow at ${width}px`);
      if (process.env.RESEARCH_DRAFT_SCREENSHOTS) { await fs.mkdir(process.env.RESEARCH_DRAFT_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.RESEARCH_DRAFT_SCREENSHOTS, `draft-${width}.png`) }); }
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      assert.equal((await (await context.request.get(origin + '/api/research/workspaces/' + record.id)).json()).data.canvas.nodes.length, 1, 'accepting changes only the local draft');
      await page.locator('#map-storyline').getByText('Cities overheat in dry summers', { exact: false }).first().waitFor({ state: 'attached' });
      await page.locator('#map-save').click();
      await page.locator('#map-status').filter({ hasText: 'saved privately' }).waitFor();
      const saved = (await (await context.request.get(origin + '/api/research/workspaces/' + record.id)).json()).data;
      const motivation = saved.canvas.nodes.find((n) => n.type === 'motivation'), challenge = saved.canvas.nodes.find((n) => n.type === 'challenge');
      assert.ok(motivation && challenge && [motivation, challenge].every((n) => n.origin === 'pi'), 'accepted lines keep their Pi mark');
      assert.ok(saved.canvas.edges.some((e) => e.source === motivation.id && e.target === challenge.id));
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log('research draft browser checks passed');
} finally {
  await browser?.close();
  await new Promise((r) => app.server.close(r));
  await fs.rm(dir, { recursive: true, force: true });
}
