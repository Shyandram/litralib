// Managing Writer projects on the library's Writing page against a stub Writer: views and counts, the row menu from the
// keyboard, rename in place, copy, archive, trash, restore, delete forever and leave with a confirmation, bulk actions,
// sort remembered on this browser, the paper and map modes, an older Writer without the new fields or route, 320 px and
// the dark theme.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const SECRET = 'ab'.repeat(32), SHOTS = process.env.SHOTS_DIR || os.tmpdir();
const hex = (n) => n.toString(16).padStart(24, '0');
const ago = (hours) => new Date(Date.now() - hours * 3600e3).toISOString();
const XSS = '<img src=x onerror="window.pwned=1">';

// The stub Writer: one account's projects, with Overleaf's rules (owner renames and deletes, delete and leave from Trash).
let legacy = false, next = 100;
const seen = [];
const fresh = () => [
  { id: hex(1), name: 'ATM-Night draft', lastUpdated: ago(26), access: 'owner', owner: { name: 'Ana Lee' }, lastUpdatedBy: { name: 'Bo Chen' }, archived: false, trashed: false, git: { display: 'github.com/lab/e3' } },
  { id: hex(2), name: 'Shared survey', lastUpdated: ago(3), access: 'edit', owner: { name: 'Zoe Park' }, lastUpdatedBy: { name: 'Zoe Park' }, archived: false, trashed: false, git: null },
  { id: hex(3), name: 'Old notes', lastUpdated: ago(24 * 40), access: 'owner', owner: { name: 'Ana Lee' }, lastUpdatedBy: null, archived: true, trashed: false, git: null },
  { id: hex(4), name: 'Gone draft', lastUpdated: ago(50), access: 'owner', owner: { name: 'Ana Lee' }, lastUpdatedBy: null, archived: false, trashed: true, git: null },
  { id: hex(5), name: 'Their old draft', lastUpdated: ago(70), access: 'view', owner: { name: 'Bo Chen' }, lastUpdatedBy: null, archived: false, trashed: true, git: null },
  { id: hex(6), name: 'Locked one', lastUpdated: ago(5), access: 'owner', owner: { name: 'Ana Lee' }, lastUpdatedBy: null, archived: false, trashed: false, git: null },
  { id: hex(7), name: XSS, lastUpdated: ago(1), access: 'review', owner: { name: XSS }, lastUpdatedBy: null, archived: false, trashed: false, git: null },
];
let projects = fresh();
const refuse = (res, status, error) => { res.statusCode = status; res.end(JSON.stringify({ error })); };
const writer = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const input = JSON.parse(body || '{}'); seen.push({ url: req.url, body: input });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/internal/litralib/projects') {
      return res.end(JSON.stringify({ projects: legacy ? projects.filter((p) => !p.archived && !p.trashed).map(({ id, name, lastUpdated, access }) => ({ id, name, lastUpdated, access })) : projects }));
    }
    if (req.url === '/internal/litralib/projects/manage' && !legacy) {
      const project = projects.find((p) => p.id === input.projectId);
      if (!project) return refuse(res, 404, 'This project is not available to your account.');
      const owner = project.access === 'owner';
      if (project.id === hex(6) && ['trash', 'archive'].includes(input.action)) return refuse(res, 409, 'Writer could not change this project.');
      switch (input.action) {
        case 'rename': if (!owner) return refuse(res, 409, 'Only the owner can rename this project.'); project.name = input.name; break;
        case 'copy': { const copy = { ...project, id: hex(next++), name: input.name || project.name + ' (copy)', access: 'owner', owner: { name: 'Ana Lee' }, lastUpdated: new Date().toISOString(), lastUpdatedBy: { name: 'Ana Lee' }, archived: false, trashed: false }; projects.push(copy); return res.end(JSON.stringify({ project: copy, copyId: copy.id })); }
        case 'archive': project.archived = true; project.trashed = false; break;
        case 'unarchive': project.archived = false; break;
        case 'trash': project.trashed = true; project.archived = false; break;
        case 'untrash': project.trashed = false; break;
        case 'delete': if (!owner) return refuse(res, 409, 'Only the owner can delete this project.'); if (!project.trashed) return refuse(res, 409, 'Move the project to Trash first.'); projects = projects.filter((p) => p !== project); return res.end(JSON.stringify({ project: null }));
        case 'leave': if (owner) return refuse(res, 409, 'The owner cannot leave their own project.'); if (!project.trashed) return refuse(res, 409, 'Move the project to Trash first.'); projects = projects.filter((p) => p !== project); return res.end(JSON.stringify({ project: null }));
        default: return refuse(res, 400, 'Choose an action.');
      }
      return res.end(JSON.stringify({ project }));
    }
    // An older Writer has no manage route: Express's HTML 404.
    res.statusCode = 404; res.setHeader('Content-Type', 'text/html'); res.end('<!DOCTYPE html><pre>Cannot POST</pre>');
  });
});
await new Promise((resolve) => writer.listen(0, '127.0.0.1', resolve));
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-writing-manage-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'writing-manage-admin', writingBase: 'https://lib.test/writer/', writerSsoSecret: SECRET, writerPrivateUrl: `http://127.0.0.1:${writer.address().port}` });
const editor = await app.settingsStore.createAccount({ username: 'manage-ana', role: 'editor', password: 'manage-ana-password' });
await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
const manageCalls = () => seen.filter((call) => call.url.endsWith('/manage'));
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

try {
  for (const { width, theme } of [{ width: 1280, theme: 'light' }, { width: 320, theme: 'dark' }, { width: 320, theme: 'light' }]) {
    projects = fresh(); legacy = false; seen.length = 0;
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 768 });
    const downloads = [];
    await context.route('https://lib.test/**', (route) => { downloads.push(route.request().url()); return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="project.zip"' }, body: 'PK' }); });
    await context.addInitScript((value) => { try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('paperlib-theme', value); sessionStorage.setItem('seeded', '1'); } } catch {} }, theme);
    try {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin + "/?signin=1"); await page.locator('#username').fill('manage-ana'); await page.locator('#password').fill('manage-ana-password');
      await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' });
      const open = async (query = '') => { await page.goto(origin + '/writing.html' + query); await page.locator('#writing-ready').waitFor({ state: 'visible', timeout: 10000 }); };
      const statusIs = (text) => page.waitForFunction((t) => document.querySelector('#writing-status').textContent === t, text, { timeout: 10000 });
      const row = (name) => page.locator('#writing-projects li').filter({ has: page.getByRole('link', { name, exact: true }) });
      const names = () => page.locator('#writing-projects .writing-name').allTextContents();
      const view = (label) => page.locator('.writing-filter', { hasText: label }).click();
      const menuOf = async (name) => { await row(name).getByRole('button', { name: 'More actions for ' + name }).click(); await page.getByRole('menu').waitFor(); return page.getByRole('menu'); };
      const count = (key) => page.locator(`[data-count="${key}"]`).textContent();
      await open();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);

      // Views and counts: archived and trashed projects only in their own views.
      assert.deepEqual(await Promise.all(['all', 'mine', 'shared', 'archived', 'trash'].map(count)), ['4', '2', '2', '1', '2']);
      assert.deepEqual(await names(), [XSS, 'Shared survey', 'Locked one', 'ATM-Night draft'], 'last updated first');
      const first = row('ATM-Night draft');
      assert.equal(await first.locator('.writing-tag').textContent(), 'Git');
      assert.equal(await first.locator('.writing-tag').getAttribute('title'), 'Connected to github.com/lab/e3');
      if (width > 760) {
        assert.deepEqual(await first.locator('.writing-cell').allTextContents(), ['You', 'Updated yesterday by Bo Chen']);
        assert.deepEqual(await row('Shared survey').locator('.writing-cell').allTextContents(), ['Zoe Park', 'Updated 3 hours ago by Zoe Park']);
      } else assert.equal(await first.locator('.writing-meta').textContent(), 'Yours · Updated yesterday by Bo Chen');
      assert.equal(await first.getByRole('link', { name: 'ATM-Night draft' }).getAttribute('href'), `https://lib.test/writer/project/${hex(1)}`);
      assert.equal(await page.locator('#writing-projects img').count(), 0, 'names are text, never HTML');
      assert.equal(await page.evaluate(() => window.pwned), undefined);
      await view('Archived'); assert.deepEqual(await names(), ['Old notes']);
      await view('Trash'); assert.deepEqual(await names(), ['Gone draft', 'Their old draft']);
      await view('All projects');
      assert.ok(await noOverflow(page), 'no horizontal overflow');

      // The row menu from the keyboard: arrows move and wrap, Escape returns to the button.
      const more = first.getByRole('button', { name: 'More actions for ATM-Night draft' });
      assert.equal(await more.getAttribute('aria-haspopup'), 'menu');
      await more.focus(); await page.keyboard.press('Enter');
      const menu = page.getByRole('menu', { name: 'Actions for ATM-Night draft' });
      await menu.waitFor();
      assert.equal(await more.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['Rename', 'Make a copy', 'Download', 'Archive', 'Move to trash']);
      const focused = () => page.evaluate(() => document.activeElement.textContent);
      assert.equal(await focused(), 'Rename');
      await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'Make a copy');
      await page.keyboard.press('End'); assert.equal(await focused(), 'Move to trash');
      await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'Rename', 'wraps');
      await page.keyboard.press('ArrowUp'); assert.equal(await focused(), 'Move to trash');
      assert.equal(await menu.getByRole('menuitem', { name: 'Download' }).getAttribute('href'), `https://lib.test/writer/project/${hex(1)}/download/zip`, "Writer's own zip download");
      const box = await menu.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, 'the menu stays in the window');
      assert.ok(await noOverflow(page));
      assert.equal(await menu.evaluate((node) => getComputedStyle(node).backgroundColor), theme === 'dark' ? 'rgb(34, 34, 34)' : 'rgb(253, 253, 253)', 'the raised surface of the theme');
      await page.screenshot({ path: path.join(SHOTS, `writing-manage-menu-${width}-${theme}.png`) });
      await page.keyboard.press('Escape');
      assert.equal(await menu.count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'More actions for ATM-Night draft', 'focus back on the button');
      assert.equal(await more.getAttribute('aria-expanded'), 'false');
      assert.equal(await more.evaluate((node) => getComputedStyle(node).outlineStyle), 'solid', 'visible focus');
      await page.keyboard.press('ArrowDown'); await menu.waitFor(); await page.keyboard.press('Tab');
      assert.equal(await menu.count(), 0, 'Tab closes the menu');

      // Rename in place: Escape cancels, Enter saves.
      const calls = manageCalls().length;
      await (await menuOf('ATM-Night draft')).getByRole('menuitem', { name: 'Rename' }).click();
      const field = page.getByRole('textbox', { name: 'New name for ATM-Night draft' });
      assert.equal(await field.evaluate((node) => node === document.activeElement), true);
      await field.fill('Throwaway'); await page.keyboard.press('Escape');
      assert.equal(await row('ATM-Night draft').count(), 1); assert.equal(manageCalls().length, calls, 'cancel sends nothing');
      await (await menuOf('ATM-Night draft')).getByRole('menuitem', { name: 'Rename' }).click();
      await field.fill('ATM-Night paper'); await page.keyboard.press('Enter');
      await statusIs('Renamed.');
      assert.deepEqual(manageCalls().at(-1).body, { accountId: editor.id, projectId: hex(1), action: 'rename', name: 'ATM-Night paper' });
      assert.equal(await row('ATM-Night paper').count(), 1);
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'More actions for ATM-Night paper');
      await page.screenshot({ path: path.join(SHOTS, `writing-manage-list-${width}-${theme}.png`) });

      // A shared project: no Rename; Make a copy gives a project of your own.
      assert.deepEqual(await (await menuOf('Shared survey')).getByRole('menuitem').allTextContents(), ['Make a copy', 'Download', 'Archive', 'Move to trash']);
      await page.getByRole('menuitem', { name: 'Make a copy' }).click();
      await statusIs('Copied as “Shared survey (copy)”.');
      await view('Yours'); assert.ok((await names()).includes('Shared survey (copy)'));
      await view('All projects');

      // Archive, then Unarchive from Archived.
      await (await menuOf('ATM-Night paper')).getByRole('menuitem', { name: 'Archive' }).click();
      await statusIs('Archived.');
      assert.equal(await row('ATM-Night paper').count(), 0); assert.equal(await count('archived'), '2');
      await view('Archived');
      await (await menuOf('ATM-Night paper')).getByRole('menuitem', { name: 'Unarchive' }).click();
      await statusIs('Moved out of the archive.');
      await view('All projects'); assert.equal(await row('ATM-Night paper').count(), 1);

      // Trash a shared project, then leave it: the dialog names it; Cancel keeps it.
      await (await menuOf('Shared survey')).getByRole('menuitem', { name: 'Move to trash' }).click();
      await statusIs('Moved to trash.');
      await view('Trash');
      assert.deepEqual(await (await menuOf('Shared survey')).getByRole('menuitem').allTextContents(), ['Restore', 'Download', 'Leave…']);
      await page.getByRole('menuitem', { name: 'Leave…' }).click();
      const dialog = page.getByRole('dialog', { name: 'Leave “Shared survey”?' });
      await dialog.waitFor();
      assert.ok(await noOverflow(page)); await page.screenshot({ path: path.join(SHOTS, `writing-manage-dialog-${width}-${theme}.png`) });
      const before = manageCalls().length;
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      assert.equal(manageCalls().length, before); assert.equal(await row('Shared survey').count(), 1);
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'More actions for Shared survey');
      await (await menuOf('Shared survey')).getByRole('menuitem', { name: 'Leave…' }).click();
      await dialog.getByRole('button', { name: 'Leave' }).click();
      await statusIs('You left the project.');
      assert.equal(await row('Shared survey').count(), 0);
      // Delete forever, from Trash, owner only.
      await (await menuOf('Gone draft')).getByRole('menuitem', { name: 'Delete forever…' }).click();
      await page.getByRole('dialog', { name: 'Delete “Gone draft” forever?' }).getByRole('button', { name: 'Delete forever' }).click();
      await statusIs('Deleted forever.');
      assert.deepEqual(await names(), ['Their old draft']);
      await (await menuOf('Their old draft')).getByRole('menuitem', { name: 'Restore' }).click();
      await statusIs('Restored.');
      assert.equal(await count('trash'), '0');
      assert.equal(await page.locator('#writing-nomatch').textContent(), 'Trash is empty.');

      // Bulk: the actions every selected row offers; one failure is named.
      await view('All projects');
      await row('ATM-Night paper').getByRole('checkbox').check(); await row('Locked one').getByRole('checkbox').check();
      const bulk = page.getByRole('group', { name: 'Selected projects' });
      assert.equal(await bulk.locator('#writing-bulk-count').textContent(), '2 selected');
      assert.deepEqual(await bulk.locator('#writing-bulk-actions button').allTextContents(), ['Download', 'Archive', 'Move to trash']);
      assert.ok(await noOverflow(page)); await page.screenshot({ path: path.join(SHOTS, `writing-manage-bulk-${width}-${theme}.png`) });
      await bulk.getByRole('button', { name: 'Move to trash' }).click();
      await statusIs('1 done, 1 could not be changed: Locked one.');
      assert.equal(await row('ATM-Night paper').count(), 0); assert.equal(await row('Locked one').getByRole('checkbox').isChecked(), true, 'the one that failed stays selected');
      await row('Their old draft').getByRole('checkbox').check();
      const asked = downloads.length;
      await bulk.getByRole('button', { name: 'Download' }).click();
      await statusIs('Downloading 2 projects. Your browser may ask to allow several downloads.');
      const deadline = Date.now() + 5000; while (downloads.length - asked < 2 && Date.now() < deadline) await page.waitForTimeout(100);
      const got = downloads.slice(asked).sort();
      console.log(`bulk download at ${width}px: ${got.length} of 2 zip requests reached Writer's download link`);
      assert.ok(got.length >= 1, 'at least the first download starts');
      for (const url of got) assert.match(url, /^https:\/\/lib\.test\/writer\/project\/[a-f0-9]{24}\/download\/zip$/);
      await bulk.getByRole('button', { name: 'Clear' }).click();
      assert.equal(await bulk.isVisible(), false);

      // Sort: remembered on this browser.
      await page.locator('#writing-sort').selectOption('name');
      const sorted = await names();
      assert.deepEqual(sorted, [...sorted].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
      await open();
      assert.equal(await page.locator('#writing-sort').inputValue(), 'name');
      assert.deepEqual(await names(), sorted);
      await page.locator('#writing-sort').selectOption('owner');
      assert.deepEqual((await names()).slice(-2), [XSS, 'Their old draft'], 'other owners after yours, by owner name');

      // From a paper: archived and trashed projects are never offered, nor in the copy-from list.
      const paper = await app.store.create({ title: 'Adaptive Tone Mapping ' + width });
      await open('?paper=' + paper.id);
      assert.equal(await row('Locked one').getByRole('button', { name: 'Add and open Locked one' }).count(), 1);
      await view('Archived');
      assert.equal(await page.locator('#writing-projects li').count(), 1);
      assert.equal(await page.locator('#writing-projects li button', { hasText: /Add and open|View only/ }).count(), 0, 'no Add and open for archived');
      await view('Trash');
      assert.equal(await page.locator('#writing-projects li button', { hasText: /Add and open|View only/ }).count(), 0, 'nor for trashed');
      const copyFrom = await page.locator('#writing-start optgroup[label="Copy of one of my projects"] option').allTextContents();
      assert.ok(copyFrom.includes('Locked one') && !copyFrom.includes('Old notes') && !copyFrom.includes('ATM-Night paper'), JSON.stringify(copyFrom));
      assert.ok(await noOverflow(page)); await view('All projects'); assert.ok(await noOverflow(page)); await page.screenshot({ path: path.join(SHOTS, `writing-manage-paper-${width}-${theme}.png`), fullPage: true });

      // From a map: the links keep the map after an action.
      const map = await page.evaluate(async () => (await (await fetch('/api/research/workspaces', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'Which tone?', subquestions: [], paperIds: [], answer: '', nextSteps: '', findings: [] }) })).json()).data);
      await open('?map=' + map.id);
      const mapLink = `https://lib.test/writer/project/${hex(6)}?litralib-map=${map.id}`;
      assert.equal(await row('Locked one').getByRole('link', { name: 'Open Locked one in Writer' }).getAttribute('href'), mapLink);
      await (await menuOf('Locked one')).getByRole('menuitem', { name: 'Rename' }).click();
      await page.getByRole('textbox', { name: 'New name for Locked one' }).fill('Unlocked one'); await page.keyboard.press('Enter');
      await statusIs('Renamed.');
      assert.equal(await row('Unlocked one').getByRole('link', { name: 'Unlocked one', exact: true }).getAttribute('href'), mapLink.replace(hex(6), hex(6)));

      // An older Writer: no new fields, no manage route. The page still works and says Writer is unavailable.
      legacy = true;
      await open();
      assert.deepEqual(await Promise.all(['archived', 'trash'].map(count)), ['0', '0']);
      assert.equal(await page.locator('.writing-tag').count(), 0);
      await (await menuOf('Unlocked one')).getByRole('menuitem', { name: 'Move to trash' }).click();
      await statusIs('Writer is unavailable. Try again shortly.');
      assert.equal(await row('Unlocked one').count(), 1, 'the row stays as it was');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
  console.log('BROWSER WRITING MANAGE PASSED');
} finally {
  await browser.close(); writer.close();
  await new Promise((resolve) => app.server.close(resolve));
  await app.close?.();
  await fs.rm(dir, { recursive: true, force: true });
}
