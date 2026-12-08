// Import from Overleaf on the library's Writing page against a stub Writer: the choice only when Writer offers Git, a
// pasted git clone line filling in the name and branch, adding a token (never in the page or any response afterwards),
// an import that runs and opens the project or lists what was left out, a failure that keeps the form, the paper added
// once with ?paper=, the map handed over without its outline with ?map=, an account that has not opened Writer yet,
// the library's per-account limit (Import stays, with its sentence), 320 px, the dark and the light theme.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const SECRET = 'ef'.repeat(32), SHOTS = process.env.SHOTS_DIR || os.tmpdir();
const OVERLEAF = '5f3a9c0e1b2d4a6f8e7c9b10', NEW = 'e'.repeat(24);
const LINE = `git clone https://git@git.overleaf.com/${OVERLEAF} "My paper"`;

// The stub Writer: Git access (Overleaf tokens), imports that run for one poll and then end as told, and add-paper.
let git = 'on', credentials = [], outcome = { state: 'done', projectId: NEW, skipped: [] };
const seen = [], jobs = new Map(), secrets = [];
const send = (res, status, data) => { res.statusCode = status; res.end(JSON.stringify(data)); };
const writer = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const input = JSON.parse(body || '{}'); seen.push({ url: req.url, body: input });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/internal/litralib/projects') return send(res, 200, { projects: [{ id: 'a'.repeat(24), name: 'Existing draft', lastUpdated: new Date().toISOString(), access: 'owner', owner: { name: 'Ana Lee' } }] });
    if (req.url.startsWith('/internal/litralib/git/')) {
      if (git === 'old') { res.statusCode = 404; res.setHeader('Content-Type', 'text/html'); return res.end('<!DOCTYPE html><pre>Cannot POST</pre>'); }
      if (git === 'missing') return send(res, 409, { error: 'Open Writer once to set up your account.', code: 'WRITER_ACCOUNT_MISSING' });
    }
    if (req.url === '/internal/litralib/git/access') return send(res, 200, git === 'off' ? { enabled: false, credentials: [] } : { enabled: true, credentials });
    if (req.url === '/internal/litralib/git/access/add') {
      if (!/^olp_[a-f0-9]{32}$/.test(input.secret)) return send(res, 400, { error: 'This does not look like an Overleaf git token.' });
      secrets.push(input.secret);
      const credential = { id: crypto.randomUUID(), label: input.label || 'Overleaf token', createdAt: new Date().toISOString() };
      credentials.push(credential);
      return send(res, 200, { credential });
    }
    if (req.url === '/internal/litralib/git/import') {
      if (!credentials.some((item) => item.id === input.credentialId)) return send(res, 404, { error: 'This saved Git access is not available.' });
      const job = crypto.randomBytes(16).toString('hex');
      jobs.set(job, { polls: 0, outcome });
      return send(res, 200, { job });
    }
    if (req.url === '/internal/litralib/git/import/state') {
      const job = jobs.get(input.job);
      if (!job) return send(res, 404, { error: 'This Git job is not available.' });
      return send(res, 200, job.polls++ < 1 ? { state: 'running' } : job.outcome);
    }
    if (req.url === '/internal/litralib/projects/add-paper') return send(res, 200, { key: 'halvorsen2026adaptive', path: 'references.bib', added: true, created: false, needsBibliography: false });
    // Project creation is never used by an import.
    send(res, 500, { error: 'unexpected ' + req.url });
  });
});
await new Promise((resolve) => writer.listen(0, '127.0.0.1', resolve));
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-writing-import-'));
// One account imports many times here (three layouts): the per-account limits are roomy, and their refusal is shown below.
const roomy = { points: 1000, ms: 60_000 };
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'writing-import-admin', writingBase: 'https://lib.test/writer/', writerSsoSecret: SECRET, writerPrivateUrl: `http://127.0.0.1:${writer.address().port}`,
  overleafLimits: { read: roomy, tokens: roomy, import: roomy, poll: roomy } });
await app.settingsStore.createAccount({ username: 'import-ana', role: 'editor', password: 'import-ana-password' });
await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const calls = (route) => seen.filter((call) => call.url === '/internal/litralib/' + route);

try {
  for (const { width, theme } of [{ width: 1280, theme: 'light' }, { width: 320, theme: 'dark' }, { width: 320, theme: 'light' }]) {
    git = 'on'; credentials = []; seen.length = 0; secrets.length = 0; outcome = { state: 'done', projectId: NEW, skipped: [] };
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 768 });
    const opened = [];
    await context.route('https://lib.test/**', (route) => { opened.push(route.request().url()); return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/html' }, body: '<!doctype html><title>Writer</title><p>Writer</p>' }); });
    await context.addInitScript((value) => { try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('paperlib-theme', value); sessionStorage.setItem('seeded', '1'); } } catch {} }, theme);
    try {
      const page = await context.newPage(), errors = [], responses = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('response', (response) => { if (response.url().startsWith(origin)) responses.push(response.text().catch(() => '')); });
      await page.goto(origin + "/?signin=1"); await page.locator('#username').fill('import-ana'); await page.locator('#password').fill('import-ana-password');
      await page.locator('#login-form button[type=submit]').click(); await page.locator('#app').waitFor({ state: 'visible' });
      const open = async (query = '') => { await page.goto(origin + '/writing.html' + query); await page.locator('#writing-ready').waitFor({ state: 'visible', timeout: 10000 }); };
      const statusIs = (text, timeout = 10000) => page.waitForFunction((t) => document.querySelector('#writing-status').textContent === t, text, { timeout });
      const startChoices = () => page.locator('#writing-start option').allTextContents();
      const chooseImport = async () => { if (await page.locator('#writing-new').isHidden()) await page.locator('#writing-new-toggle').click(); await page.locator('#writing-start').selectOption('import'); };
      const visible = (selector) => page.locator(selector).isVisible();

      // Not offered when Git is off in Writer, nor by an older Writer without the routes.
      for (const state of ['off', 'old']) {
        git = state; await open();
        assert.ok(!(await startChoices()).includes('Import from Overleaf'), state);
      }
      git = 'on'; await open();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
      assert.deepEqual((await startChoices()).slice(0, 2), ['Blank project', 'Import from Overleaf']);
      assert.equal(await visible('#writing-import'), false, 'the import fields only for Import');

      // Choosing Import: the address, the token, the name, Branch under Options, and Import.
      await chooseImport();
      assert.equal(await visible('#writing-import'), true);
      assert.equal(await page.locator('#writing-create').textContent(), 'Import');
      assert.equal(await page.getByLabel('Overleaf project address').count(), 1);
      assert.equal(await page.locator('#writing-remote-help').textContent(), "Paste the project address, or the git clone line from Overleaf's Git menu.");
      assert.equal(await page.locator('#writing-branch').isVisible(), false, 'Branch is under Options');
      assert.equal(await page.locator('#writing-options summary').textContent(), 'Options');
      assert.deepEqual(await page.locator('#writing-token option').allTextContents(), ['Add a token'], 'no saved tokens yet');
      assert.equal(await visible('#writing-token-add'), true, 'the token fields are open when there is nothing to choose');
      const secretField = page.locator('#writing-token-secret');
      assert.deepEqual([await secretField.getAttribute('type'), await secretField.getAttribute('autocomplete')], ['password', 'off']);

      // Pasting the whole clone line fills in the name; text that is not recognised is said under the field.
      await page.locator('#writing-remote').fill('rm -rf ~; git clone https://git.overleaf.com/x');
      assert.equal(await page.locator('#writing-remote-problem').textContent(), 'Paste the address or the git clone line from Overleaf.');
      assert.equal(await visible('#writing-remote-problem'), true);
      assert.equal(await page.locator('#writing-name').inputValue(), '');
      await page.locator('#writing-remote').fill(LINE);
      assert.equal(await visible('#writing-remote-problem'), false);
      assert.equal(await page.locator('#writing-name').inputValue(), 'My paper');
      await page.locator('#writing-remote').fill(`git clone -b draft https://git@git.overleaf.com/${OVERLEAF} "Second name"`);
      assert.equal(await page.locator('#writing-name').inputValue(), 'Second name', 'a name the line filled in follows the line');
      assert.equal(await page.locator('#writing-branch').inputValue(), 'draft');
      assert.equal(await page.locator('#writing-options').evaluate((node) => node.open), true, 'a branch from the line is shown');
      await page.locator('#writing-name').fill('Typed name');
      await page.locator('#writing-remote').fill(LINE);
      assert.equal(await page.locator('#writing-name').inputValue(), 'Typed name', 'never replaces a typed name');
      await page.locator('#writing-branch').fill('');
      await page.locator('#writing-name').fill('My paper');

      // Add a token: a malformed one is refused in Writer's words; a good one is saved, chosen and cleared.
      await page.locator('#writing-token-label').fill('Laptop');
      await secretField.fill('not-a-token');
      await page.locator('#writing-token-save').click();
      await statusIs('This does not look like an Overleaf git token.');
      const token = 'olp_' + crypto.randomBytes(16).toString('hex');
      await secretField.fill(token);
      // Enter in the token field saves the token; it does not start the import.
      await secretField.press('Enter');
      await statusIs('Token saved.');
      assert.equal(calls('git/import').length, 0);
      assert.deepEqual(secrets, [token]);
      assert.equal(await secretField.inputValue(), '', 'cleared after saving');
      assert.deepEqual(await page.locator('#writing-token option').allTextContents(), ['Laptop', 'Add a token']);
      assert.equal(await page.locator('#writing-token').inputValue(), credentials[0].id);
      assert.equal(await visible('#writing-token-add'), false);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'writing-token');
      assert.ok(!(await page.content()).includes(token), 'the token is not in the page');
      assert.ok(await noOverflow(page)); await page.screenshot({ path: path.join(SHOTS, `writing-import-form-${width}-${theme}.png`), fullPage: true });
      assert.equal(await page.locator('#writing-remote').evaluate((node) => getComputedStyle(node).backgroundColor), await page.locator('#writing-name').evaluate((node) => getComputedStyle(node).backgroundColor), 'fields share the theme surface');

      // Import that fails: Writer's sentence, and the form as it was.
      outcome = { state: 'failed', error: 'Overleaf refused the token. Check it in Overleaf.' };
      await page.locator('#writing-create').click();
      await statusIs('Importing...');
      assert.equal(await page.locator('#writing-create').isDisabled(), true, 'one import at a time');
      await statusIs('Overleaf refused the token. Check it in Overleaf.');
      assert.deepEqual([await page.locator('#writing-remote').inputValue(), await page.locator('#writing-name').inputValue(), await page.locator('#writing-token').inputValue()], [LINE, 'My paper', credentials[0].id]);
      assert.deepEqual(calls('git/import').at(-1).body, { accountId: calls('git/import').at(-1).body.accountId, remote: `https://git.overleaf.com/${OVERLEAF}`, credentialId: credentials[0].id, name: 'My paper', requestId: calls('git/import').at(-1).body.requestId });
      const firstRequest = calls('git/import').at(-1).body.requestId;
      // A branch the line filled in and the person then cleared means the project's default branch.
      await page.locator('#writing-remote').fill(`git clone -b review https://git@git.overleaf.com/${OVERLEAF} "My paper"`);
      assert.equal(await page.locator('#writing-branch').inputValue(), 'review');
      await page.locator('#writing-branch').fill('');

      // Done with files left out: they are listed, with a link to open the project.
      outcome = { state: 'done', projectId: NEW, skipped: [{ path: 'figs/huge.pdf', reason: 'too large' }, { path: 'vendor/lib', reason: 'submodule' }, { path: '<img src=x onerror="window.pwned=1">', reason: 'name' }], skippedMore: 2 };
      await page.locator('#writing-create').click();
      await page.locator('#writing-skipped').waitFor({ state: 'visible', timeout: 10000 });
      assert.notEqual(calls('git/import').at(-1).body.requestId, firstRequest, 'a new attempt after a failed one is a new import');
      assert.equal('branch' in calls('git/import').at(-1).body, false, 'a cleared Branch is the default branch');
      assert.equal(await page.locator('#writing-skipped-title').textContent(), 'Not brought into Writer:');
      assert.deepEqual(await page.locator('#writing-skipped-list li').allTextContents(), ['figs/huge.pdf (too large for Writer)', 'vendor/lib (a submodule)', '<img src=x onerror="window.pwned=1"> (a name Writer cannot use)', '...and 2 more']);
      assert.equal(await page.locator('#writing-skipped img').count(), 0); assert.equal(await page.evaluate(() => window.pwned), undefined);
      const openLink = page.getByRole('link', { name: 'Open the project' });
      assert.equal(await openLink.getAttribute('href'), `https://lib.test/writer/project/${NEW}`);
      assert.equal(await page.locator('#writing-status').textContent(), 'Imported “My paper”. 5 files were not brought into Writer; they are listed below.');
      assert.equal(calls('projects/create').length, 0, 'an import never makes a blank project');
      assert.ok(await noOverflow(page)); await page.screenshot({ path: path.join(SHOTS, `writing-import-skipped-${width}-${theme}.png`), fullPage: true });

      // Done with everything: straight to the project.
      outcome = { state: 'done', projectId: NEW, skipped: [] };
      await page.locator('#writing-create').click();
      await page.waitForURL(`https://lib.test/writer/project/${NEW}`, { timeout: 10000 });

      // From a paper: the paper goes into the imported project's bibliography once, however often the state is asked.
      const paper = await app.store.create({ title: 'Adaptive Tone Mapping ' + width + theme });
      await open('?paper=' + paper.id);
      assert.equal(await visible('#writing-context'), true, 'the context banner stays');
      await chooseImport();
      await page.locator('#writing-remote').fill(`https://www.overleaf.com/project/${OVERLEAF}`);
      assert.equal(await page.locator('#writing-name').inputValue(), paper.title, 'an address alone leaves the name');
      assert.equal(await page.locator('#writing-token').inputValue(), credentials[0].id, 'the saved token is chosen');
      const adds = calls('projects/add-paper').length;
      let job = null;
      page.on('request', (request) => { const match = request.url().match(/\/api\/writing\/overleaf\/import\/([a-f0-9]{32})$/); if (match) job = match[1]; });
      await page.locator('#writing-create').click();
      await page.waitForURL(`https://lib.test/writer/project/${NEW}`, { timeout: 10000 });
      assert.equal(calls('git/import').at(-1).body.name, paper.title);
      await page.goto(origin + '/writing.html');
      const again = await page.evaluate(async (id) => Promise.all([1, 2, 3].map(async () => (await (await fetch('/api/writing/overleaf/import/' + id)).json()).data)), job);
      for (const data of again) assert.deepEqual([data.state, data.reference?.key], ['done', 'halvorsen2026adaptive']);
      assert.deepEqual(calls('projects/add-paper').slice(adds).map((call) => call.body.paperId), [paper.id], 'added once');

      // From a map: the map is handed over, its sections are not added.
      const map = await page.evaluate(async () => (await (await fetch('/api/research/workspaces', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'Which tone?', subquestions: [], paperIds: [], answer: '', nextSteps: '', findings: [] }) })).json()).data);
      await open('?map=' + map.id);
      assert.equal(await visible('#writing-outline-row'), true);
      await chooseImport();
      assert.equal(await visible('#writing-outline-row'), false, 'no outline for an import');
      assert.equal(await page.locator('#writing-new-help').textContent(), "An imported project keeps its own text; the map's sections are not added.");
      assert.ok(await noOverflow(page)); await page.screenshot({ path: path.join(SHOTS, `writing-import-map-${width}-${theme}.png`), fullPage: true });
      await page.locator('#writing-start').selectOption('');
      assert.equal(await visible('#writing-outline-row'), true, 'back to a new project: the choice returns');
      assert.equal(await page.locator('#writing-create').textContent(), 'Create for this map');
      await chooseImport();
      await page.locator('#writing-remote').fill(LINE);
      await page.locator('#writing-name').fill('Map import');
      await page.locator('#writing-create').click();
      await page.waitForURL(`https://lib.test/writer/project/${NEW}?litralib-map=${map.id}`, { timeout: 10000 });
      assert.equal(seen.filter((call) => call.body.scaffold).length, 0);

      // An account that has not opened Writer yet: the page's usual guidance.
      git = 'missing'; await open();
      await chooseImport();
      await statusIs('Open Writer once to set up your account, then come back here.');
      assert.equal(await visible('#writing-first'), true);
      git = 'on';

      // Over the library's own limit: Import is still offered, with the limit's sentence.
      const LIMITED = 'Too many requests for Import from Overleaf. Wait a minute and try again.';
      await page.route(origin + '/api/writing/overleaf', (route) => route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: { code: 'WRITING_IMPORT_RATE_LIMIT', message: LIMITED } }) }));
      await open();
      assert.ok((await startChoices()).includes('Import from Overleaf'), 'Import stays over the limit');
      await statusIs(LIMITED);
      await page.unroute(origin + '/api/writing/overleaf');
      // A check on a running import refused by the limit is waited out: the import still opens.
      let refusedChecks = 0;
      await page.route(/\/api\/writing\/overleaf\/import\/[a-f0-9]{32}$/, (route) => refusedChecks++ ? route.continue() : route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: { code: 'WRITING_IMPORT_RATE_LIMIT', message: 'Too many checks on this import. It carries on in Writer; wait a minute and look again.' } }) }));
      await open();
      await chooseImport();
      await page.locator('#writing-remote').fill(LINE);
      await page.locator('#writing-name').fill('Limited checks');
      await page.locator('#writing-create').click();
      await page.waitForURL(`https://lib.test/writer/project/${NEW}`, { timeout: 15000 });
      assert.ok(refusedChecks >= 2, 'one check refused, the next ones answered');
      await page.unrouteAll();

      // Keyboard: the choice, the fields and Options from the keyboard alone.
      await open();
      await page.locator('#writing-new-toggle').focus(); await page.keyboard.press('Enter');
      await page.locator('#writing-start').focus();
      await page.keyboard.press('ArrowDown');
      if (await page.locator('#writing-start').inputValue() !== 'import') await page.locator('#writing-start').selectOption('import');
      await page.locator('#writing-remote').focus();
      await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.id), 'writing-token');
      await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.id), 'writing-name');
      await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.id), 'writing-create');
      await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
      assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'solid', 'visible focus');
      await page.keyboard.press('Enter'); assert.equal(await page.locator('#writing-branch').isVisible(), true);

      assert.equal(await page.locator('#writing-status').getAttribute('aria-live'), 'polite');
      const texts = await Promise.all(responses);
      assert.ok(texts.length > 10 && texts.every((text) => !text.includes(token)), 'no response ever carries the token');
      assert.ok(!(await page.content()).includes(token));
      assert.deepEqual(errors, []);
      console.log(`writing import at ${width}px ${theme}: passed`);
    } finally { await context.close(); }
  }
  console.log('BROWSER WRITING IMPORT PASSED');
} finally {
  await browser.close(); writer.close();
  await new Promise((resolve) => app.server.close(resolve));
  await app.close?.();
  await fs.rm(dir, { recursive: true, force: true });
}
