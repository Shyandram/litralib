import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createPaperlibServer } from '../src/server.mjs';
import { PublisherAccess } from '../src/publisher-access.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'publisher-ui-'));
const title = 'A field study of forest canopies after the autumn rains';
const url = 'https://www.sciencedirect.com/science/article/pii/S012345678900001X';
const doi = '10.1016/forest';
const publisherAccess = new PublisherAccess({
  openUrlResolver: 'https://library.example.com/openurl',
  libKeyId: '123456',
}, {
  resolve: () => url,
  download: () => assert.fail('Unexpected browser request'),
});
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'publisher-test', publisherAccess });
let browser;
try {
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const paper = await app.store.create({ title, doi });
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  const context = await browser.newContext();
  context.setDefaultTimeout(6500);
  const outside = [], errors = [];
  await context.route('**/*', route => {
    const destination = new URL(route.request().url());
    // Chromium renders PDFs with its built-in viewer extension.
    if (destination.origin === origin || ['chrome-extension:', 'chrome:'].includes(destination.protocol)) return route.continue();
    outside.push(destination.hostname);
    return route.abort();
  });
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  const page = await context.newPage();
  await page.goto(origin + '/?signin=1');
  await page.locator('#username').fill('admin');
  await page.locator('#password').fill('publisher-test');
  await page.locator('#password').press('Enter');
  await page.getByText(title, { exact: true }).first().click();
  const device = page.getByRole('link', { name: 'Open publisher on this device' });
  const directUrl = 'https://doi.org/' + doi;
  assert.equal(await device.getAttribute('href'), directUrl);
  assert.equal(await device.getAttribute('rel'), 'noopener noreferrer');
  let serverReads = 0;
  context.on('request', req => {
    if (req.url().endsWith('/publisher')) serverReads++;
  });
  let headers;
  await context.route(directUrl, async route => {
    headers = await route.request().allHeaders();
    await route.fulfill({ contentType: 'text/html', body: '<p>Direct publisher page</p>' });
  });
  const [direct] = await Promise.all([page.waitForEvent('popup'), device.click()]);
  await direct.getByText('Direct publisher page').waitFor();
  assert.equal(await direct.evaluate(() => window.opener === null), true);
  assert.equal(headers.referer || headers.authorization || headers.cookie, undefined);
  assert.equal(serverReads, 0);
  await direct.close();
  const open = async () => {
    const [tab] = await Promise.all([
      page.waitForEvent('popup'), page.getByRole('button', { name: 'Read publisher' }).first().click(),
    ]);
    return tab;
  };
  const tab = await open();
  const article = tab.getByRole('link', { name: 'Open ScienceDirect' });
  assert.equal(await article.getAttribute('href'), url);
  assert.equal(serverReads, 1);
  assert.equal(await tab.evaluate(() => window.opener === null), true);
  assert.equal(await tab.locator('h1').innerText(), title);
  const library = new URL(await tab.getByRole('link', { name: 'View library holdings' }).getAttribute('href'));
  assert.equal(library.searchParams.get('rft_id'), 'info:doi/' + doi);
  assert.equal(await tab.getByRole('link', { name: 'Find PDF via LibKey' }).getAttribute('href'), 'https://libkey.io/libraries/123456/' + doi);
  assert.equal(await tab.locator('a[rel="noopener noreferrer"][target="_blank"]').count(), 3);
  await tab.waitForFunction(() => [...document.styleSheets].some(s => s.href && new URL(s.href).pathname === '/publisher-reader.css'));
  for (const width of [1280, 360]) {
    await tab.setViewportSize({ width, height: 750 });
    assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (process.env.PUBLISHER_TEST_SCREENSHOTS) await tab.screenshot({ path: path.join(process.env.PUBLISHER_TEST_SCREENSHOTS, 'reader-' + width + '.png') });
  }
  assert.equal(await tab.evaluate(() => sessionStorage.getItem('publisher-request')), null);
  assert.equal(await tab.locator('form, input, select, button').count(), 0);
  const pdf = await context.newPage();
  await pdf.setContent('<h1>' + title + '</h1><p>DOI ' + doi + '</p><p>Leaves in autumn.</p>');
  const example = await pdf.pdf();
  await pdf.close();
  await tab.close();
  let calls = 0;
  publisherAccess.get = async () => {
    if (++calls === 1) throw Object.assign(new Error('Publisher temporarily unavailable (503).'), {
      code: 'PUBLISHER_OUTAGE', status: 422, details: { url: 'https://www.nature.com/articles/autumn', retryAfterSeconds: 1 },
    });
    return { type: 'text/plain', bytes: Buffer.from('Autumn forest results'), url: 'https://www.nature.com/articles/autumn' };
  };
  const recovery = await open();
  const retry = recovery.getByRole('button', { name: /Retry/ });
  await retry.waitFor();
  assert.equal(await retry.isDisabled(), true);
  await recovery.getByRole('button', { name: 'Retry publisher' }).waitFor();
  assert.equal(calls, 1);
  await retry.click();
  await recovery.getByText('Autumn forest results').waitFor();
  assert.equal(calls, 2);
  publisherAccess.get = async () => ({ type: 'application/pdf', bytes: example, url });
  const view = await open();
  await view.waitForURL('blob:**');
  assert.equal(await view.evaluate(() => document.contentType), 'application/pdf');
  const viewer = view.frame({ url: /^chrome-extension:/ }) ||
    await view.waitForEvent('framenavigated', frame => frame.url().startsWith('chrome-extension:'));
  await viewer.locator('pdf-viewer').waitFor();
  assert.deepEqual(outside, []);
  assert.deepEqual(errors, []);
  console.log('PASS publisher links, narrow and wide screens, manual retry and article display');
} finally {
  await browser?.close();
  await app.close();
  await fs.rm(dir, { recursive: true, force: true });
}
