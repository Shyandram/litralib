// The research flow from the library: a paper's details offer "Add to map" (an existing map, optionally under a
// point), like the paper page; a Viewer has no such button.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-flow-library-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'flow-admin-password' });
const paper = await app.store.create({ title: 'Kernel estimation in the wild', authors: 'Ada; Lin' });
await app.settingsStore.createAccount({ username: 'flow-viewer', role: 'visitor', password: 'flow-viewer-password' });
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 768 });
    try {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const login = async (username, password) => { await page.goto(origin + "/?signin=1"); await page.locator('#username').fill(username); await page.locator('#password').fill(password); await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' }); };
      await login('admin', 'flow-admin-password');
      const challenge = crypto.randomUUID();
      const map = (await (await page.request.post(`${origin}/api/research/workspaces`, { headers: { Origin: origin }, data: { question: `Where do kernels fail (${width})?`, subquestions: [], paperIds: [], answer: '', nextSteps: '', findings: [], canvas: { version: 1, includeLegacy: false, nodes: [{ id: challenge, type: 'challenge', label: 'Real kernels vary', details: '' }], edges: [] } } })).json()).data;
      await page.goto(`${origin}/#paper=${paper.id}`);
      const details = page.locator('#detail-panel');
      // Add to map is in the details' small Use menu, beside Read.
      const use = details.locator('.detail-use .slide-menu-trigger');
      await use.click();
      assert.deepEqual(await details.getByRole('menuitem').allInnerTexts(), ['Add to map', 'Use in research', 'Related papers']);
      await details.getByRole('menuitem', { name: 'Add to map', exact: true }).click();
      const chooser = page.getByRole('region', { name: 'Add to map' });
      await chooser.getByLabel('Research map').selectOption(map.id);
      await chooser.getByLabel('Under which point').selectOption(challenge);
      await chooser.getByRole('button', { name: 'Add', exact: true }).click();
      await chooser.getByText(/Added to “Where do kernels fail/).waitFor();
      assert.equal(await chooser.getByRole('link', { name: 'Open map' }).getAttribute('href'), `/research.html?id=${map.id}&node=${challenge}`);
      const filed = (await (await page.request.get(`${origin}/api/research/workspaces/${map.id}`)).json()).data;
      assert.deepEqual(filed.paperIds, [paper.id]);
      await chooser.getByRole('button', { name: 'Done' }).click();
      assert.equal(await chooser.count(), 0);
      assert.equal(await use.evaluate((node) => node === document.activeElement), true, 'Done returns focus to Use');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
      await page.evaluate(() => document.querySelector('#logout-button').click()); await page.locator('#login-screen').waitFor({ state: 'visible' });
      await login('flow-viewer', 'flow-viewer-password');
      await page.goto(`${origin}/#paper=${paper.id}`);
      await page.locator('#detail-panel .detail-view-actions').waitFor();
      assert.equal(await page.locator('#detail-panel').getByRole('menuitem', { name: 'Add to map', exact: true }).count(), 0, 'a Viewer has no maps');
      // A Viewer's Use menu would hold only Related papers, so it is a plain button.
      assert.equal(await page.locator('#detail-panel .detail-use').getByRole('button', { name: 'Related papers', exact: true }).count(), 1);
      await page.evaluate(() => document.querySelector('#logout-button').click()); await page.locator('#login-screen').waitFor({ state: 'visible' });
      assert.deepEqual(errors, []); console.log(`${width}px PASS: library details Add to map files the paper under a point; none for a Viewer`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); app.piService.invalidate(); app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
