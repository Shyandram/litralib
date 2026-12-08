import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-inbox-browser-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'inbox-browser-password' });
let browser;
try {
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const paper = await app.store.create({ title: 'Cooling field study', abstract: 'Cooling was lower at one dry site.' });
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } }),
      errors = [];
    try {
      const api = async (url, { method = 'GET', data, bearer } = {}) => {
        const response = await context.request.fetch(origin + url, { method, headers: { Origin: origin, ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, ...(data ? { data } : {}) });
        return (await response.json()).data;
      };
      await api('/api/session', { method: 'POST', data: { username: 'admin', password: 'inbox-browser-password' } });
      const question = crypto.randomUUID();
      const record = await api('/api/research/workspaces', { method: 'POST', data: { question: 'Inbox ' + width, subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: question, type: 'question', label: 'Why is cooling lower at dry sites?', details: '', interpretation: '', origin: 'user' }], edges: [] } } });
      const { token } = await api('/api/settings/agent-tokens', { method: 'POST', data: { name: 'Claude Code ' + width, scopes: ['library:read', 'research:read', 'propose'] } });
      const passage = (await api('/api/agent/v1/retrieve', { method: 'POST', bearer: token, data: { question: 'Why is cooling lower at dry sites?' } })).evidence.find((e) => e.evidence.paperId === paper.id).evidence;
      const propose = (items, summary) => api(`/api/agent/v1/maps/${record.id}/proposals`, { method: 'POST', bearer: token, data: { summary, items } });
      const first = await propose([
        { type: 'add_node', reason: 'Name the claim to test.', proposal: { type: 'claim', key: 'c', label: 'Water availability limits cooling', details: '', connectTo: question, direction: 'from', relation: 'hypothesis' } },
        { type: 'add_evidence', reason: 'Direct observation.', proposal: { paperId: passage.paperId, field: passage.field, index: passage.index, version: passage.version, position: 'supports', note: 'One dry site only.', connectTo: 'new:c', relation: 'supports' } },
      ], 'Test the water claim');

      // The library sidebar shows waiting proposals and opens a set straight in the research tab.
      const library = await context.newPage();
      library.on('pageerror', (e) => errors.push(e.message));
      library.setDefaultTimeout(15000);
      await library.goto(origin);
      await library.locator('#app').waitFor({ state: 'visible' });
      if (width < 760) await library.locator('#mobile-library-toggle').click();
      const libraryInbox = library.locator('#research-inbox-button');
      await libraryInbox.filter({ hasText: '2' }).waitFor();
      await libraryInbox.click();
      const opened = context.waitForEvent('page');
      await library.locator('.research-inbox-list').getByRole('button', { name: new RegExp(`Claude Code ${width}`) }).click();
      const fromLibrary = await opened;
      fromLibrary.on('pageerror', (e) => errors.push(e.message));
      assert.match(fromLibrary.url(), new RegExp(`id=${record.id}.*proposal=${first.proposalSetId}`));
      await fromLibrary.getByRole('dialog', { name: 'Agent proposals' }).getByRole('heading', { name: `Proposal from Claude Code ${width}` }).waitFor();
      await fromLibrary.close();
      await library.close();

      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.goto(origin + '/research.html?id=' + record.id);
      await showMap(page);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      const inbox = page.locator('#map-inbox');
      await inbox.filter({ hasText: 'Inbox (2)' }).waitFor();
      await inbox.click();
      await page.locator('.map-inbox-list').getByRole('button', { name: new RegExp(`Claude Code ${width}`) }).click();
      const dialog = page.getByRole('dialog', { name: 'Agent proposals' });
      await dialog.getByRole('heading', { name: `Proposal from Claude Code ${width}` }).waitFor();
      const items = dialog.locator('.map-analysis-recommendation');
      assert.equal(await items.count(), 2);
      await items.nth(1).getByRole('heading', { name: 'Keep a passage as evidence' }).waitFor();
      const evidenceText = await items.nth(1).textContent();
      assert.match(evidenceText, /Cooling was lower at one dry site\./, 'the passage itself is shown for review');
      assert.match(evidenceText, /Cooling field study/);
      assert.match(evidenceText, /Supports/);
      assert.doesNotMatch(evidenceText, /undefined/);
      assert.equal(await dialog.getByRole('heading', { name: 'Scope and uncertainty' }).count(), 0, 'agent sets have no empty sections');
      const accept = (i) => items.nth(i).getByRole('button', { name: 'Accept into draft', exact: true });
      assert.equal(await accept(1).isDisabled(), true, 'evidence waits for the claim it supports');
      await accept(0).click();
      await items.nth(0).getByText('Accepted into draft', { exact: false }).waitFor();
      await accept(1).click();
      await items.nth(1).getByText('Accepted into draft', { exact: false }).waitFor();
      if (process.env.RESEARCH_INBOX_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_INBOX_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RESEARCH_INBOX_SCREENSHOTS, `inbox-${width}.png`) });
      }
      assert.deepEqual(Object.values((await api('/api/research/proposals/' + first.proposalSetId)).items), ['pending', 'pending'], 'acceptance is recorded only once the map is saved');
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await page.locator('#map-save').click();
      await page.locator('#map-status').filter({ hasText: 'saved privately' }).waitFor();
      const saved = await api('/api/research/workspaces/' + record.id);
      const claim = saved.canvas.nodes.find((n) => n.type === 'claim');
      assert.equal(claim.origin, 'agent');
      assert.equal(claim.agentName, 'Claude Code ' + width);
      const [finding] = saved.findings;
      assert.equal(finding.proposedBy, 'Claude Code ' + width);
      assert.equal(finding.evidence.quote, 'Cooling was lower at one dry site.');
      assert.ok(saved.canvas.edges.some((e) => e.source === claim.id && e.target === finding.id));
      assert.equal(finding.note, `Agent note (Claude Code ${width}): One dry site only.`);
      await inbox.waitFor({ state: 'hidden' });
      await page.waitForFunction(async (url) => Object.values((await (await fetch(url)).json()).data.items).every((s) => s === 'accepted'), origin + '/api/research/proposals/' + first.proposalSetId);
      if (width === 1440) {
        // Agent authorship is visible where the researcher works, not only in exports.
        const list = page.locator('.research-graph-node-list');
        if ((await list.getAttribute('open')) === null) await list.locator('summary').click();
        await list.getByRole('button', { name: 'claim: Water availability limits cooling' }).click();
        await page.locator('#map-editor').getByText(`Suggested by Claude Code ${width}`, { exact: false }).waitFor();
        await list.getByRole('button', { name: /^evidence: / }).first().click();
        await page.locator('#map-editor').getByText(`Proposed by Claude Code ${width}`, { exact: false }).waitFor();
      }

      await page.reload();
      await showMap(page);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      assert.equal(await inbox.isVisible(), false, 'resolved proposals leave the inbox after reload');
      const statuses = Object.values((await api('/api/research/proposals/' + first.proposalSetId)).items);
      assert.deepEqual(statuses, ['accepted', 'accepted']);

      const second = await propose([{ type: 'add_node', reason: 'Plan a check.', proposal: { type: 'next', label: 'Measure sap flow', details: '' } }], 'One more step');
      const changed = await api('/api/research/workspaces/' + record.id);
      changed.canvas.nodes.find((n) => n.id === question).label = 'Why does cooling drop during drought?';
      await api('/api/research/workspaces/' + record.id, { method: 'PATCH', data: changed });
      await page.goto(origin + `/research.html?id=${record.id}&proposal=${second.proposalSetId}`);
      await dialog.getByText('out of date', { exact: false }).first().waitFor();
      assert.equal(await accept(0).isDisabled(), true, 'out-of-date proposals cannot be accepted');
      await items.nth(0).getByRole('button', { name: 'Dismiss', exact: true }).click();
      await items.nth(0).getByText('Dismissed', { exact: false }).waitFor();
      assert.deepEqual(Object.values((await api('/api/research/proposals/' + second.proposalSetId)).items), ['dismissed']);
      if (width === 1440) {
        // A discarded draft leaves the proposal waiting.
        const third = await propose([{ type: 'add_node', reason: 'A check.', proposal: { type: 'next', label: 'Check shade', details: '' } }, { type: 'add_node', reason: 'Another.', proposal: { type: 'note', label: 'Site notes', details: '' } }], 'Discard test');
        await page.goto(origin + `/research.html?id=${record.id}&proposal=${third.proposalSetId}`);
        await accept(0).click();
        await items.nth(0).getByText('Accepted into draft', { exact: false }).waitFor();
        page.once('dialog', (d) => d.accept());
        await page.goto(origin + `/research.html?id=${record.id}&proposal=${third.proposalSetId}`);
        await dialog.getByRole('heading', { name: `Proposal from Claude Code ${width}` }).waitFor();
        assert.equal(await accept(0).isDisabled(), false, 'the item is acceptable again after the draft was discarded');
        assert.deepEqual(Object.values((await api('/api/research/proposals/' + third.proposalSetId)).items), ['pending', 'pending']);

        // A second tab that still shows the set cannot accept items the first tab saved.
        const other = await context.newPage();
        other.on('pageerror', (e) => errors.push(e.message));
        await other.goto(origin + `/research.html?id=${record.id}&proposal=${third.proposalSetId}`);
        const otherDialog = other.getByRole('dialog', { name: 'Agent proposals' });
        await otherDialog.getByRole('heading', { name: `Proposal from Claude Code ${width}` }).waitFor();

        // Accept some, save, and the rest become out of date with one-click dismissal.
        await accept(0).click();
        await items.nth(0).getByText('Accepted into draft', { exact: false }).waitFor();
        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await page.locator('#map-save').click();
        await page.locator('#map-status').filter({ hasText: 'saved privately' }).waitFor();
        await page.waitForFunction(async (url) => (await (await fetch(url)).json()).data.items && Object.values((await (await fetch(url)).json()).data.items)[0] === 'accepted', origin + '/api/research/proposals/' + third.proposalSetId);
        await otherDialog.locator('.map-analysis-recommendation').nth(0).getByRole('button', { name: 'Accept into draft', exact: true }).click();
        await otherDialog.getByText(/out of date|already resolved/).first().waitFor();
        await other.close();

        await inbox.filter({ hasText: 'Inbox (0)' }).waitFor();
        await inbox.click();
        await page.locator('.map-inbox-list').getByRole('button', { name: /out of date/ }).click();
        await dialog.getByText('out of date', { exact: false }).first().waitFor();
        assert.equal(await accept(1).isDisabled(), true, 'remaining items are out of date after the save');
        await dialog.getByRole('button', { name: 'Dismiss all', exact: true }).click();
        await page.waitForFunction(async (url) => Object.values((await (await fetch(url)).json()).data.items).join() === 'accepted,dismissed', origin + '/api/research/proposals/' + third.proposalSetId);
        await inbox.waitFor({ state: 'hidden' });
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `no horizontal overflow at ${width}px`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log('research inbox browser checks passed');
} finally {
  await browser?.close();
  await new Promise((r) => app.server.close(r));
}
