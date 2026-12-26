import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { withTableView } from './fixtures/table-view.mjs';
// The library opens in Cards (9c219633); this suite drives the table's selection column.
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'batch-insights-browser-'));
let holdNext;
function holdGeneration() {
  let entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  const released = new Promise(resolve => { release = resolve; });
  holdNext = async signal => {
    entered();
    await new Promise(resolve => {
      const done = () => { signal.removeEventListener('abort', done); resolve(); };
      signal.addEventListener('abort', done, { once: true });
      void released.then(done);
    });
    signal.throwIfAborted();
  };
  return { started, release };
}
const app = await createPaperlibServer({
  dataDir: dir,
  pdfDir: path.join(dir, 'pdfs'),
  password: 'batch-browser-password',
  aiConnectionOptions: { catalog: async () => [{ id: 'google', name: 'Google', models: [{ id: 'gemini-3.8-flash', name: 'Gemini Flash' }] }] },
  piOptions: {
    sourceReader: async () => ({ text: 'Research source', source: { kind: 'abstract' } }),
    runner: async ({ signal }) => {
      const hold = holdNext;
      holdNext = null;
      await hold?.(signal);
      await new Promise((r) => setTimeout(r, 150));
      return { answer: JSON.stringify({ tldr: 'Summary', method: ['Method'], limitations: ['Limited'] }) };
    },
  },
});
let browser;
try {
  await app.aiConnection.update({ mode: 'credential', provider: 'google', apiKey: 'fixture-batch-google-key' });
  for (const totalTokens of [1800, 2200]) {
    const id = `batch-measurement-${totalTokens}`;
    await app.piService.usage.reserve({ id, action: 'summarize', provider: 'google', model: 'gemini-3.8-flash' }, { id, title: 'Fixture measurement' }, { accountId: 'admin', role: 'admin' });
    await app.piService.usage.recordTokens(id, { totalTokens });
    await app.piService.usage.update(id, 'completed');
  }
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [1440, 390]) {
    const papers = [];
    for (let i = 0; i < 2; i++) papers.push(await app.store.create({ title: `Batch paper ${width}-${i}`, authors: 'A', year: '2025', arxiv: `2401.${width}${i}` }));
    const single = await app.store.create({ title: `Single paper ${width}`, authors: 'A', year: '2025', arxiv: `2401.${width}2` });
    const outdated = await app.store.create({ title: `Outdated paper ${width}`, authors: 'A', year: '2025', arxiv: `2401.${width}3` });
    await app.piService.start(outdated, { accountId: 'admin', role: 'admin' }, { action: 'summarize' });
    await app.piService.queue;
    await app.store.update(outdated.id, { title: `Outdated paper changed ${width}` });
    const tokenMode = width === 390;
    if (tokenMode) {
      const policy = app.piService.usage.allowancePolicy();
      policy.mode = 'tokens';
      policy.roles.admin.grace = 200_000;
      await app.piService.usage.saveAllowancePolicy(policy);
      policy.roles.admin.regular = app.piService.usage.overview('admin', 'admin').used + 40_000;
      await app.piService.usage.saveAllowancePolicy(policy);
    }
    const context = await browser.newContext({ viewport: { width, height: 900 } }),
      errors = [];
    try {
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.goto(origin + "/?signin=1");
      await page.locator('#username').fill('admin');
      await page.locator('#password').fill('batch-browser-password');
      await page.locator('#login-form button[type=submit]').click();
      await page.locator('#app').waitFor({ state: 'visible' });
      if (width === 1440) {
        const selectAll = page.locator('#select-all-papers');
        await selectAll.click();
        assert.equal(await selectAll.isChecked(), true);
        const pointer = await selectAll.evaluate(input => ({
          width: input.getBoundingClientRect().width,
          height: input.getBoundingClientRect().height,
          shadow: getComputedStyle(input).boxShadow,
        }));
        assert.deepEqual(pointer, { width: 20, height: 20, shadow: 'none' });
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        assert.equal(await selectAll.evaluate(input => input.matches(':focus-visible') && getComputedStyle(input).outlineStyle === 'solid'), true);
        await page.keyboard.press('Space');
        assert.equal(await selectAll.isChecked(), false);
      }
      for (const paper of [...papers, outdated]) await page.locator(`tr[data-paper-id="${paper.id}"] .paper-selection-target input`).check();
      // Generate insights is in the selection's small More menu.
      await page.locator('.bulk-more-menu .slide-menu-trigger').click();
      assert.deepEqual(await page.locator('.bulk-more-menu [role=menuitem]').allInnerTexts(), ['Use in research', 'Generate insights', 'Edit selected', 'Delete selected']);
      const button = page.getByRole('menuitem', { name: 'Generate insights', exact: true });
      const batchRun = holdGeneration();
      await button.click();
      const dialog = page.getByRole('dialog', { name: 'Generate Insights' });
      const onlyMissing = dialog.getByRole('checkbox', { name: 'Only papers without Insights' });
      assert.equal(await onlyMissing.isChecked(), true);
      assert.equal(await dialog.evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
      await dialog.getByText(tokenMode ? /2 papers · 64,000 estimated cost units · 24,000 from grace · 1 skipped/ : /2 papers · 2 Pi requests · 1 skipped/).waitFor();
      const estimate = dialog.locator('#bulk-insights-estimate');
      assert.match(await estimate.innerText(), /No measured Insights runs/);
      await dialog.getByRole('combobox', { name: 'Model for this batch' }).selectOption('gemini-flash');
      assert.match(await estimate.innerText(), /~2,000 tokens per paper · ~4,000 tokens for this batch · 2 runs/);
      await onlyMissing.uncheck();
      await dialog.getByText(tokenMode ? /3 papers · 7,260 estimated cost units · 0 from grace · 0 skipped/ : /3 papers · 3 Pi requests · 0 skipped/).waitFor();
      assert.match(await estimate.innerText(), /~6,000 tokens for this batch/);
      await onlyMissing.check();
      await dialog.getByRole('button', { name: 'Generate insights' }).click();
      await page.locator('#bulk-insights-status').filter({ hasText: 'In progress' }).waitFor();
      await batchRun.started;
      const batchBefore = (await (await context.request.get(`${origin}/api/pi/batches`)).json()).data.batch;
      await page.locator('#clear-selection-button').click();
      await page.locator('#bulk-insights-cancel').waitFor();
      await page.reload();
      await page.locator('#bulk-insights-status').filter({ hasText: 'In progress' }).waitFor();
      const batchAfter = (await (await context.request.get(`${origin}/api/pi/batches`)).json()).data.batch;
      assert.equal(batchAfter.id, batchBefore.id);
      assert.equal(batchAfter.model, 'gemini-3.8-flash');
      assert.match(await page.locator('#bulk-insights-status').innerText(), /gemini-3\.8-flash/);
      assert.equal(batchAfter.requestsUsed, 1, 'Reload does not reserve the first item twice');
      batchRun.release();
      await page.locator('#bulk-insights-status').filter({ hasText: 'Insights: 2 of 2 done' }).waitFor({ timeout: 20000 });
      await page.reload();
      await page.locator('#bulk-insights-status').filter({ hasText: 'Insights: 2 of 2 done' }).waitFor();
      await page.locator('#bulk-insights-dismiss').click();
      await page.locator('#bulk-insights-status').waitFor({ state: 'hidden' });
      for (const paper of papers) {
        const pi = await (await context.request.get(`${origin}/api/papers/${paper.id}/pi`)).json();
        assert.equal(pi.data.summary?.tldr, 'Summary');
        assert.equal(pi.data.stale, false);
      }
      const singleRun = holdGeneration();
      const section = page.locator('.pi-block');
      const openPaper = paper => page.goto(`${origin}/#paper=${paper.id}`);
      const history = async paper => (await (await context.request.get(`${origin}/api/papers/${paper.id}/pi`)).json()).data;
      await openPaper(single);
      await section.locator(':scope > summary').click();
      await section.getByRole('button', { name: 'Generate essentials' }).click();
      await section.getByText('Pi is reading and analyzing the paper…', { exact: true }).waitFor();
      await singleRun.started;
      const job = (await history(single)).insightsJob;
      await openPaper(papers[0]);
      await openPaper(single);
      await section.getByRole('button', { name: 'Cancel summary' }).waitFor();
      assert.equal((await history(single)).insightsJob.id, job.id);
      await page.reload();
      await section.getByRole('button', { name: 'Cancel summary' }).waitFor();
      assert.equal(await section.getByRole('button', { name: 'Generate essentials' }).isDisabled(), true);
      assert.equal((await history(single)).insightsJob.id, job.id);
      await section.getByRole('button', { name: 'Cancel summary' }).click();
      await section.getByText('Summary cancelled.', { exact: true }).waitFor();
      assert.equal((await history(single)).insightsJob.status, 'cancelled');
      // Signing out clears batch progress, so the next account on this tab does not see it.
      await page.evaluate(() => document.querySelector('#logout-button').click());
      await page.locator('#login-screen').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#bulk-insights-status').isVisible(), false, 'batch progress is cleared on sign-out');
      assert.equal(await page.evaluate(() => document.querySelector('#bulk-insights-status').hidden), true);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `no horizontal overflow at ${width}px`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log('batch insights browser checks passed');
} finally {
  await browser?.close();
  await new Promise((r) => app.server.close(r));
}
