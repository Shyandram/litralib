import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { OnlinePdfReader } from '../src/online-pdf.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);

// Stored PDFs are named "<paperId>--<uuid>.pdf"; the fake extractor returns the pages registered for that paper.
// Online downloads are named "arxiv-<id>--online.pdf", so their pages are registered under "arxiv-<id>".
const pagesById = new Map();
const extract = async (filename) => ({ pages: pagesById.get(path.basename(filename).split('--')[0]) ?? [], truncated: false });
let downloadDelay = 0;
const download = async (url) => {
  await new Promise((r) => setTimeout(r, downloadDelay));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'library-fulltext-download-'));
  const filename = path.join(dir, `arxiv-${url.split('/').at(-1)}--online.pdf`);
  await fs.writeFile(filename, readerTestPdf());
  return { filename, release: () => fs.rm(dir, { recursive: true, force: true }) };
};
const PASSWORD = 'fulltext-browser-password';

async function boot(fulltext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'library-fulltext-browser-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: PASSWORD, pdfUploadEnabled: true, fulltext, onlinePdfReader: new OnlinePdfReader({ fetchPdf: async () => readerTestPdf() }) });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  return { app, dir, origin: `http://127.0.0.1:${app.server.address().port}` };
}

async function signedIn(browser, origin, username = 'admin', password = PASSWORD) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const api = async (url, { method = 'GET', data, headers = {} } = {}) => (await (await context.request.fetch(origin + url, { method, headers: { Origin: origin, ...headers }, ...(data ? { data } : {}) })).json()).data;
  await api('/api/session', { method: 'POST', data: { username, password } });
  return { context, api };
}

let browser;
const servers = [];
try {
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });

  const main = await boot({ extract, checkSandbox: async () => {}, download });
  servers.push(main);
  const { context, api } = await signedIn(browser, main.origin);
  const errors = [];
  try {
    const residual = await api('/api/papers', { method: 'POST', data: { title: 'Deep residual networks', authors: 'K. He', year: '2016', folders: ['vision'] } });
    const stripes = await api('/api/papers', { method: 'POST', data: { title: 'An unrelated survey', authors: 'A. Writer', year: '2020' } });
    pagesById.set(residual.id, ['Introduction', 'We stack deep residual blocks.']);
    pagesById.set(stripes.id, ['Cover page', 'Notes on zebra stripes and camouflage.']);
    for (const paper of [residual, stripes]) {
      await api(`/api/papers/${paper.id}/pdf`, { method: 'PUT', data: readerTestPdf(), headers: { 'Content-Type': 'application/pdf', 'X-File-Name': 'paper.pdf' } });
    }
    await main.app.fulltext.idle();

    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.goto(main.origin + '/');
    const search = page.locator('#search');
    const rows = page.locator('#paper-list tr[data-paper-id]');
    const divider = page.locator('#paper-list .fulltext-divider');
    await rows.first().waitFor();

    // snippet under metadata match
    await search.fill('residual');
    const residualRow = page.locator(`#paper-list tr[data-paper-id="${residual.id}"]`);
    await residualRow.locator('.paper-fulltext-snippet').waitFor();
    assert.match(await residualRow.locator('.paper-fulltext-snippet').innerText(), /^p\. 2 · /);
    assert.equal(await residualRow.locator('.paper-fulltext-snippet mark').first().innerText(), 'residual');
    assert.equal(await divider.count(), 0, 'no divider when every match is a metadata match');

    // full-text-only paper listed after divider
    await search.fill('zebra');
    await divider.waitFor();
    assert.equal(await divider.innerText(), 'Also found in PDF text (1)');
    assert.deepEqual(await rows.evaluateAll((items) => items.map((item) => item.dataset.paperId)), [stripes.id]);
    assert.equal(await page.locator('#paper-list tr').evaluateAll((items) => items.findIndex((item) => item.classList.contains('fulltext-divider'))), 0);
    assert.equal(await page.locator('#empty-state').isHidden(), true);
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('#lookup-dialog').evaluate((dialog) => dialog.open), false, 'PDF text matches count as local matches; no online lookup');

    // snippet opens reader at page
    await page.locator(`#paper-list tr[data-paper-id="${stripes.id}"] .paper-fulltext-snippet`).click();
    const pageInput = page.getByRole('spinbutton', { name: 'Page number' });
    await page.waitForFunction(() => document.querySelector('.reader-page-input')?.value === '2' && !document.querySelector('.reader-page-input').disabled);
    assert.equal(await pageInput.inputValue(), '2');
    await page.getByRole('button', { name: 'Close reader and return to library' }).click();

    // tag filter applies to full-text results
    await search.fill('');
    await residualRow.getByRole('button', { name: 'vision' }).click();
    await search.fill('zebra');
    await page.locator('#empty-title').filter({ hasText: 'No papers match this view' }).waitFor();
    assert.equal(await divider.count(), 0, 'the vision tag filter excludes the zebra paper');
    assert.equal(await page.locator('#lookup-dialog[open]').count(), 0, 'a library search never opens external discovery automatically');
    await page.getByRole('button', { name: 'Remove tag filter vision' }).click();
    await divider.waitFor();
    await search.fill('');

    // late response ignored
    await page.route('**/api/papers/fulltext?q=zebr', async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { status: 'ready', indexed: 2, total: 2, pending: 0, results: [{ paperId: residual.id, page: 1, matchedPages: 1, score: -1, source: 'stored', snippet: { text: 'LATE RESPONSE', highlights: [] } }] } }) });
    });
    await search.pressSequentially('zebr', { delay: 20 });
    await page.waitForTimeout(450);
    await search.press('a');
    await divider.waitFor();
    await page.waitForTimeout(1800);
    assert.deepEqual(await rows.evaluateAll((items) => items.map((item) => item.dataset.paperId)), [stripes.id]);
    assert.equal(await page.getByText('LATE RESPONSE').count(), 0);
    assert.equal(await page.locator('#search-fulltext-status').innerText(), '');
    await page.unroute('**/api/papers/fulltext?q=zebr');

    // online result opens the online reader at its page
    pagesById.set('arxiv-2401.00002', ['Abstract', 'Heliotrope pigments fade under light.']);
    const onlinePaper = await api('/api/papers', { method: 'POST', data: { title: 'Notes on colour', authors: 'B. Author', year: '2024', url: 'https://arxiv.org/abs/2401.00002' } });
    await main.app.fulltext.idle();
    await page.reload();
    await rows.first().waitFor();
    await search.fill('heliotrope');
    const onlineSnippet = page.locator(`#paper-list tr[data-paper-id="${onlinePaper.id}"] .paper-fulltext-snippet`);
    await onlineSnippet.waitFor();
    const onlineRequest = page.waitForRequest((request) => request.url().includes(`/api/papers/${onlinePaper.id}/online-pdf`));
    await onlineSnippet.click();
    await onlineRequest;
    await page.waitForFunction(() => document.querySelector('.reader-page-input')?.value === '2' && !document.querySelector('.reader-page-input').disabled);
    await page.getByRole('button', { name: 'Close reader and return to library' }).click();
    await search.fill('');

    // admin sees counts and toggles online indexing
    const openLibrarySettings = async () => {
      await page.locator('#settings-button').click();
      await page.locator('#settings-dialog [data-settings-category="library"]').click();
    };
    const section = page.locator('#fulltext-settings-section');
    const onlineBox = section.getByRole('checkbox', { name: 'Index online PDFs' });
    const settingRequest = () => page.waitForRequest((request) => request.url().endsWith('/api/settings/fulltext-online') && request.method() === 'PUT');
    await openLibrarySettings();
    await section.getByText('3 indexed · 0 without text · 0 failed · 0 waiting').waitFor();
    assert.equal(await section.getByRole('heading', { name: 'PDF text search' }).isVisible(), true);
    assert.equal(await onlineBox.isChecked(), true);
    const turnedOff = settingRequest();
    await onlineBox.uncheck();
    assert.deepEqual((await turnedOff).postDataJSON(), { enabled: false });
    await section.getByText('2 indexed · 0 without text · 0 failed · 0 waiting').waitFor();
    await page.reload();
    await rows.first().waitFor();
    await openLibrarySettings();
    await section.getByText('2 indexed', { exact: false }).waitFor();
    assert.equal(await onlineBox.isChecked(), false);
    downloadDelay = 1500;
    const turnedOn = settingRequest();
    await onlineBox.check();
    assert.deepEqual((await turnedOn).postDataJSON(), { enabled: true });
    await section.getByText('2 indexed · 0 without text · 0 failed · 1 waiting').waitFor();
    // the counts refresh on their own while indexing runs
    await section.getByText('3 indexed · 0 without text · 0 failed · 0 waiting').waitFor({ timeout: 12000 });
    downloadDelay = 0;
    await page.reload();
    await rows.first().waitFor();
    await openLibrarySettings();
    await section.getByText('3 indexed', { exact: false }).waitFor();
    assert.equal(await onlineBox.isChecked(), true);

    // rebuild asks for confirmation
    const rebuildRequests = [];
    page.on('request', (request) => { if (request.url().endsWith('/api/index/fulltext/rebuild')) rebuildRequests.push(request); });
    const dialogs = [];
    page.once('dialog', (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await section.getByRole('button', { name: 'Rebuild PDF text index' }).click();
    await page.waitForTimeout(300);
    assert.deepEqual(dialogs, ['Rebuild the PDF text index? Search inside PDFs is incomplete until it finishes.']);
    assert.equal(rebuildRequests.length, 0, 'cancelling the confirmation sends nothing');
    page.once('dialog', (dialog) => { void dialog.accept(); });
    const rebuilt = page.waitForResponse((response) => response.url().endsWith('/api/index/fulltext/rebuild'));
    await section.getByRole('button', { name: 'Rebuild PDF text index' }).click();
    assert.equal((await rebuilt).status(), 202);
    await main.app.fulltext.idle();
    await section.getByText('3 indexed · 0 without text · 0 failed · 0 waiting').waitFor({ timeout: 12000 });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }

  // editor does not see the section
  await main.app.settingsStore.createAccount({ username: 'editor', role: 'editor', password: 'fulltext-editor-password' });
  const editor = await signedIn(browser, main.origin, 'editor', 'fulltext-editor-password');
  try {
    const page = await editor.context.newPage();
    const statusCalls = [];
    page.on('request', (request) => { if (request.url().includes('/api/index/status')) statusCalls.push(request.url()); });
    await page.goto(main.origin + '/');
    await page.locator('#paper-list tr[data-paper-id]').first().waitFor();
    await page.locator('#settings-button').click();
    const library = page.locator('#settings-dialog [data-settings-category="library"]');
    if (await library.isVisible()) await library.click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#fulltext-settings-section').isVisible(), false);
    assert.deepEqual(statusCalls, []);
  } finally { await editor.context.close(); }

  // unavailable message
  const broken = await boot({ extract, checkSandbox: async () => { throw new Error('missing'); } });
  servers.push(broken);
  const second = await signedIn(browser, broken.origin);
  try {
    await second.api('/api/papers', { method: 'POST', data: { title: 'Any paper', authors: 'A', year: '2020' } });
    const page = await second.context.newPage();
    await page.goto(broken.origin + '/');
    await page.locator('#paper-list tr[data-paper-id]').first().waitFor();
    await page.locator('#search').fill('zebra');
    await page.locator('#search-fulltext-status').filter({ hasText: 'PDF text search is unavailable on this server.' }).waitFor();
  } finally { await second.context.close(); }

  console.log('library full-text browser checks passed');
} finally {
  await browser?.close();
  for (const server of servers) { await server.app.close(); await fs.rm(server.dir, { recursive: true, force: true }); }
}
