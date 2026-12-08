import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startLocalLibrary } from '../local-server.mjs';
import { readerTestPdf } from '../../web/tests/fixtures/reader-pdf.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-desktop-browser-'));
let library, browser;
try {
  library = await startLocalLibrary({ dataDir, port: 0 });
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const separator = library.cookie.indexOf('=');
  await context.addCookies([{ url: library.origin, name: library.cookie.slice(0, separator), value: library.cookie.slice(separator + 1), httpOnly: true, sameSite: 'Lax' }]);
  const response = await context.request.post(library.origin + '/api/papers/upload', {
    headers: { Origin: library.origin, 'Content-Type': 'application/pdf', 'X-File-Name': 'Desktop-reading.pdf' }, data: readerTestPdf(),
  });
  assert.equal(response.status(), 201);
  const paper = (await response.json()).data;
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${library.origin}/#paper=${paper.id}`);
  await page.locator('#app').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Read PDF', exact: true }).click();
  await page.locator('.reader-message').waitFor({ state: 'hidden' });
  await page.locator('.reader-viewer-container canvas').first().waitFor();
  await page.locator('.page[data-page-number="1"] .textLayer').waitFor();
  await page.locator('.reader-page-input').fill('2');
  await page.locator('.reader-page-input').press('Enter');
  await page.locator('.page[data-page-number="2"] canvas').waitFor();
  assert.equal(await page.locator('.reader-page-input').inputValue(), '2');
  await page.getByRole('button', { name: /^My highlights and comments/ }).click();
  await page.getByRole('button', { name: 'Close reader and return to library' }).click();
  await page.locator('#library-list-view').waitFor({ state: 'visible' });
  assert.deepEqual(errors, []);
  console.log('PASS: desktop auto-login session, local PDF import, PDF.js canvas/text, page navigation, annotation panel and return to library.');
} finally {
  await browser?.close(); await library?.close();
  await fs.rm(dataDir, { recursive: true, force: true });
}
