// Writer section links: research.html?id=<map>&node=<target> opens the map with that node selected, and "Used in
// Writer" lists the owner's linked Writer sections; the Storyline view shows on each linked point where it is written. Another account gets the refusal and nothing about the map.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const SECRET = 'ef'.repeat(32), PROJECT = 'c'.repeat(24), SUB = crypto.randomUUID(), seen = [];
// SUB is written in seven places (the Storyline row lists five and "+2 more"); one has no heading. The answer is
// slow enough that the Storyline can be drawn before it arrives.
const MORE = Array.from({ length: 5 }, (_, n) => ({ projectId: String(n + 1).repeat(24), projectName: 'Draft ' + (n + 1), heading: n === 0 ? '' : 'Part ' + (n + 1), targetId: SUB }));
const writer = http.createServer((req, res) => { let body = ''; req.on('data', c => { body += c; }); req.on('end', () => { seen.push(JSON.parse(body)); res.setHeader('Content-Type', 'application/json'); setTimeout(() => res.end(JSON.stringify({ sections: [{ projectId: PROJECT, projectName: 'ATM-Night draft', heading: 'Method and setup', targetId: SUB }, { projectId: PROJECT, projectName: 'ATM-Night draft', heading: 'Results', targetId: SUB }, ...MORE] })), 300); }); });
await new Promise(resolve => writer.listen(0, '127.0.0.1', resolve));
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-map-node-link-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'map-link-admin-password', writingBase: 'https://lib.test/writer/', writerSsoSecret: SECRET, writerPrivateUrl: `http://127.0.0.1:${writer.address().port}` });
const alice = await app.settingsStore.createAccount({ username: 'map-alice', role: 'user', password: 'map-alice-password' });
await app.settingsStore.createAccount({ username: 'map-bob', role: 'user', password: 'map-bob-password' });
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 950 }, hasTouch: width < 768 });
    try {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const login = async (username, password) => { await page.goto(origin + "/?signin=1"); await page.locator('#username').fill(username); await page.locator('#password').fill(password); await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' }); };
      const logout = () => context.clearCookies();
      await login('map-alice', 'map-alice-password');
      const map = await page.evaluate(async sub => (await (await fetch('/api/research/workspaces', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'When does adaptive tone mapping help?', subquestions: [{ id: sub, text: 'Does it help on very dark scenes?' }], paperIds: [], answer: '', nextSteps: '', findings: [] }) })).json()).data, SUB);
      const link = `${origin}/research.html?id=${map.id}&node=${SUB}`;
      await page.goto(link);
      await page.waitForFunction(() => document.querySelector('#map-node-type')?.textContent === 'Subquestion', null, { timeout: 10000 });
      const used = page.locator('#map-writer-used');
      const details = async () => { if (width < 768 && await page.locator('#map-view-details').isVisible()) await page.locator('#map-view-details').click(); };
      await details(); await used.waitFor({ state: 'visible', timeout: 10000 });
      const open = used.getByRole('link', { name: 'ATM-Night draft › Method and setup ↗' });
      assert.equal(await open.getAttribute('href'), `https://lib.test/writer/project/${PROJECT}`);
      assert.deepEqual(seen.at(-1), { accountId: alice.id, mapId: map.id });
      await page.goto(`${origin}/research.html?id=${map.id}&node=question`);
      await page.waitForFunction(() => document.querySelector('#map-node-type')?.textContent === 'Research question');
      await details(); await used.waitFor({ state: 'visible' });

      // Storyline: the linked point says where it is written; the unlinked question row says nothing.
      await context.route('https://lib.test/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: 'Writer' }));
      if (width < 768) await page.locator('#map-view-map').click();
      await page.locator('#map-mode-storyline').click();
      const row = text => page.locator('#map-storyline .storyline-row').filter({ has: page.locator('.storyline-label', { hasText: text }) });
      const written = row('Does it help on very dark scenes?').locator('.storyline-written');
      await written.waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(await written.locator('xpath=ancestor::button').count(), 0, 'the links are outside the row button');
      assert.match(await written.innerText(), /^Written in: ATM-Night draft › Method and setup; ATM-Night draft › Results; Draft 1; Draft 2 › Part 2; Draft 3 › Part 3; \+2 more$/);
      const links = written.getByRole('link');
      assert.equal(await links.count(), 5, 'at most five links');
      assert.equal(await links.nth(0).textContent(), 'ATM-Night draft › Method and setup');
      assert.equal(await links.nth(0).getAttribute('href'), `https://lib.test/writer/project/${PROJECT}`);
      assert.equal(await links.nth(2).textContent(), 'Draft 1', 'project name alone when there is no heading');
      assert.equal(await links.nth(2).getAttribute('href'), 'https://lib.test/writer/project/' + '1'.repeat(24));
      assert.deepEqual(await links.evaluateAll(all => all.map(a => [a.target, a.rel])), Array(5).fill(['_blank', 'noopener noreferrer']));
      assert.equal(await row('When does adaptive tone mapping help?').locator('.storyline-written').count(), 0, 'a point with no section has no Written in line');
      assert.equal(await page.locator('#map-storyline .storyline-written').count(), 1);
      // Clicking a link opens Writer and does not select the row.
      const selectedBefore = await page.locator('#map-storyline [aria-current=true]').count();
      const [popup] = await Promise.all([context.waitForEvent('page'), links.nth(1).click()]);
      await popup.close();
      assert.equal(await page.locator('#map-storyline [aria-current=true]').count(), selectedBefore, 'the click selected nothing');
      assert.equal(await row('Does it help on very dark scenes?').locator('.storyline-item[aria-current=true]').count(), 0);
      // A redraw keeps the lines (Map and back; selecting a row repaints the outline).
      await page.locator('#map-mode-map').click();
      await page.locator('#map-mode-storyline').click();
      await written.waitFor({ state: 'visible' });
      await row('Does it help on very dark scenes?').locator('.storyline-item').click();
      if (width < 768) await page.locator('#map-view-map').click(); // choosing a point shows its details on a phone
      await page.locator('#map-storyline .storyline-written').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#map-storyline .storyline-written').count(), 1);
      if (width < 768) assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal overflow with the storyline lines');
      await page.screenshot({ path: `/tmp/litralib-map-storyline-written-${width}.png` });
      await details();
      await used.getByRole('button', { name: /^Show Does it help/ }).first().click();
      await page.waitForFunction(() => document.querySelector('#map-node-type')?.textContent === 'Subquestion');
      if (width < 768) {
        const box = await used.getByRole('link').first().boundingBox();
        assert.ok(box.height >= 44, 'phone tap target');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal overflow');
      }
      await page.screenshot({ path: `/tmp/litralib-map-node-link-${width}.png` });

      await logout(); await login('map-bob', 'map-bob-password');
      const calls = seen.length;
      await page.goto(link);
      await page.locator('#map-access').waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(await used.isVisible(), false);
      const visible = await page.evaluate(() => document.body.innerText);
      assert.doesNotMatch(visible, /adaptive tone mapping|very dark scenes|ATM-Night|Method and setup/, "nothing of alice's map reaches bob");
      assert.equal(seen.length, calls, 'Writer is not asked for another account');
      assert.deepEqual(errors, []);
      await logout();
    } finally { await context.close(); }
  }
  console.log('BROWSER RESEARCH WRITER LINK PASSED');
} finally {
  await browser.close(); writer.close();
  await new Promise(resolve => app.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}
