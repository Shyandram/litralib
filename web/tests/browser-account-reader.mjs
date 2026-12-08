import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-reader-browser-'));
const app = await createPaperlibServer({ dataDir: dir, password: 'reader-browser-password' });
await app.settingsStore.createAccount({ username: 'another', role: 'user', password: 'reader-browser-password' });
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const login = async (context, username = 'admin') => { const response = await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username, password: 'reader-browser-password' } }); assert.equal(response.status(), 200); };
  const open = async page => {
    await page.goto(origin + '/reader/');
    await page.locator('#file').setInputFiles({ name: 'Local research.pdf', mimeType: 'application/pdf', buffer: readerTestPdf() });
    await page.locator('.page[data-page-number="1"] canvas').waitFor();
  };
  for (const width of [1440, 390]) {
    const a = await browser.newContext({ viewport: { width, height: 960 } }), b = await browser.newContext({ viewport: { width, height: 960 } });
    try {
      await login(a); await login(b);
      const first = await a.newPage(), second = await b.newPage(), errors = [], bodies = [];
      for (const page of [first, second]) { page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message)); page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) bodies.push(request.postData() || ''); }); }
      await open(first);
      assert.equal(await first.locator('label[for=sync-key]').isVisible(), false);
      await first.locator('#notes-toggle').click(); await first.locator('#add-note').click();
      await first.locator('#note-text').fill(`Account note ${width}`); await first.locator('#note-form button[type=submit]').click();
      await first.waitForFunction(() => document.querySelector('#sync-status').textContent.includes('Annotations synced'));
      await open(second); await second.locator('#notes-toggle').click();
      await second.locator('#note-list').getByText(`Account note ${width}`, { exact: true }).waitFor();
      await second.reload(); await second.locator('#recent button').first().click();
      await second.locator('.page canvas').first().waitFor(); await second.locator('#notes-toggle').click();
      await second.locator('#note-list').getByText(`Account note ${width}`, { exact: true }).waitFor();
      // Changing the account in the same browser must isolate local PDFs/notes and invalidate the old tab.
      await login(a, 'another'); await first.evaluate(() => window.dispatchEvent(new Event('focus')));
      await first.waitForURL(origin + '/'); await first.goto(origin + '/reader/');
      await first.waitForFunction(() => document.querySelector('#recent-count').textContent.includes('0'));
      await open(first); await first.locator('#notes-toggle').click();
      assert.equal(await first.locator('#note-list').getByText(`Account note ${width}`, { exact: true }).count(), 0);
      assert.ok(bodies.every(body => !body.includes('%PDF-')), 'No PDF bytes are uploaded');
      assert.deepEqual(errors, []);
      console.log(`${width}px PASS: built-in PDF rendering, account sync across browsers, reload, account switch isolation, no PDF uploads`);
    } finally { await a.close(); await b.close(); }
  }
  assert.deepEqual(await fs.readdir(app.config.pdfDir), []);
} finally { await browser?.close(); app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
