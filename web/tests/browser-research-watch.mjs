import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-watch-browser-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'watch-browser-password' });
let browser;
try {
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } }),
      errors = [];
    try {
      const api = async (url, { method = 'GET', data } = {}) => (await (await context.request.fetch(origin + url, { method, headers: { Origin: origin }, ...(data ? { data } : {}) })).json()).data;
      await api('/api/session', { method: 'POST', data: { username: 'admin', password: 'watch-browser-password' } });
      const record = await api('/api/research/workspaces', { method: 'POST', data: { question: 'Watch ' + width, subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Why does urban tree cooling decline during drought?', details: '', interpretation: '', origin: 'user' }], edges: [] } } });
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.goto(origin + '/research.html?id=' + record.id);
      await showMap(page);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      await page.locator('.map-menu > summary').click();
      const toggle = page.getByRole('checkbox', { name: 'Watch for new papers' });
      assert.equal(await toggle.isChecked(), false);
      await toggle.check();
      await page.locator('#map-status').filter({ hasText: 'Watching for new papers' }).waitFor();
      assert.equal((await api(`/api/research/workspaces/${record.id}/watch`)).watching, true);
      const added = await api('/api/papers', { method: 'POST', data: { title: 'Street trees under drought ' + width, authors: 'A', year: '2026', abstract: 'Water availability limits the cooling of urban street trees during drought.' } });
      await page.reload();
      await showMap(page);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      await page.locator('#map-inbox').filter({ hasText: 'Inbox (1)' }).waitFor();
      await page.locator('#map-inbox').click();
      await page.locator('.map-inbox-list').getByRole('button', { name: /New paper match/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Agent proposals' });
      await dialog.getByRole('heading', { name: 'New paper for this map' }).waitFor();
      assert.match(await dialog.textContent(), /Water availability limits the cooling of urban street trees during drought\./);
      await dialog.getByRole('button', { name: 'Accept into draft', exact: true }).click();
      await dialog.getByText('Accepted into draft', { exact: false }).waitFor();
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await page.locator('#map-save').click();
      await page.locator('#map-status').filter({ hasText: 'saved privately' }).waitFor();
      const [finding] = (await api('/api/research/workspaces/' + record.id)).findings;
      assert.equal(finding.evidence.paperId, added.id);
      assert.equal(finding.position, 'unresolved');
      assert.equal(finding.proposedBy, 'Map watch');

      await page.locator('.map-menu > summary').click();
      assert.equal(await toggle.isChecked(), true, 'the toggle reflects the saved watch after reload');
      await toggle.uncheck();
      await page.locator('#map-status').filter({ hasText: 'Stopped watching' }).waitFor();
      await api('/api/papers', { method: 'POST', data: { title: 'Another drought cooling paper ' + width, authors: 'B', year: '2026', abstract: 'Urban tree cooling depends on water availability during drought.' } });
      await new Promise((r) => setTimeout(r, 300));
      assert.equal((await api('/api/research/proposals?workspaceId=' + record.id)).sets.filter((s) => s.source.kind === 'watch' && s.counts.pending).length, 0, 'no notices after unwatching');
      // A new, unsaved map cannot be watched yet.
      page.once('dialog', (d) => d.accept());
      await page.locator('#map-saved').selectOption('__new');
      await page.locator('#map-status').filter({ hasText: 'Start with a question' }).waitFor();
      assert.equal(await page.locator('#map-watch').isDisabled(), true, 'the watch toggle is disabled for an unsaved map');
      assert.equal(await page.locator('#map-watch').isChecked(), false);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `no horizontal overflow at ${width}px`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log('research watch browser checks passed');
} finally {
  await browser?.close();
  await new Promise((r) => app.server.close(r));
}
