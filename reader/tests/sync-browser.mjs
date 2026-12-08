import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createReaderServer } from '../server.mjs';
import { readerTestPdf } from '../../web/tests/fixtures/reader-pdf.mjs';
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || 'playwright'
);
const dataDir = await fs.mkdtemp(
  path.join(os.tmpdir(), 'reader-sync-browser-'),
);
const server = createReaderServer({ dataDir });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
const pdf = readerTestPdf();
async function openPaper(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(base);
  await page
    .locator('#file')
    .setInputFiles({
      name: 'Shared paper.pdf',
      mimeType: 'application/pdf',
      buffer: pdf,
    });
  await page.locator('.page canvas').first().waitFor();
  await page.locator('#loading').waitFor({ state: 'hidden' });
  return page;
}
async function selectPassage(page, index = 0) {
  await page.evaluate((index) => {
    const span = document.querySelectorAll(
      '.page[data-page-number="1"] .textLayer span',
    )[index];
    const range = document.createRange();
    range.selectNodeContents(span);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document
      .querySelector('#viewer-container')
      .dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  }, index);
  await page.locator('#selection-tools').waitFor();
}
async function addNote(page, message) {
  if (await page.locator('#notes-panel').isHidden())
    await page.locator('#notes-toggle').click();
  await page.locator('#add-note').click();
  await page.locator('#note-text').fill(message);
  await page.getByRole('button', { name: 'Save note', exact: true }).click();
}
async function synced(page) {
  await page.waitForFunction(() =>
    document
      .querySelector('#sync-indicator')
      .textContent.startsWith('Annotations synced'),
  );
}
async function syncNow(page) {
  await page.locator('#sync-settings').click();
  await page.locator('#sync-enable').click();
  await synced(page);
  await page.locator('#sync-close').click();
}
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
  const a = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      acceptDownloads: true,
    }),
    b = await browser.newContext({ viewport: { width: 390, height: 960 } });
  const errors = [],
    bodies = [];
  for (const context of [a, b])
    context.on('page', (page) => {
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (request) => {
        if (!['GET', 'HEAD'].includes(request.method()))
          bodies.push({
            url: request.url(),
            method: request.method(),
            body: request.postData(),
          });
      });
    });
  const pageA = await openPaper(a);
  for (const [kind, color, index] of [
    ['underline', 'blue', 0],
    ['strikeout', 'purple', 1],
    ['highlight', 'orange', 0],
  ]) {
    await selectPassage(pageA, index);
    await pageA.locator('#mark-style').selectOption(kind);
    await pageA.locator('#mark-color').selectOption(color);
    await pageA.locator('#highlight').click();
    await pageA
      .locator(`.paper-mark[data-kind=${kind}][data-color=${color}]`)
      .first()
      .waitFor();
  }
  assert.equal(await pageA.locator('#note-count').innerText(), '3');
  const line = await pageA
    .locator('.paper-mark[data-kind=underline]')
    .first()
    .evaluate((element) => ({
      height: parseFloat(getComputedStyle(element, '::after').height),
      background: getComputedStyle(element).backgroundColor,
    }));
  assert.equal(line.height, 2);
  assert.equal(line.background, 'rgba(0, 0, 0, 0)');
  await pageA.locator('#notes-toggle').click();
  await pageA
    .locator('.note-card')
    .first()
    .getByRole('button', { name: 'Edit', exact: true })
    .click();
  await pageA.locator('#note-style').selectOption('highlight');
  await pageA.locator('#note-color').selectOption('pink');
  await pageA.getByRole('button', { name: 'Save note', exact: true }).click();
  await pageA
    .locator('.paper-mark[data-kind=highlight][data-color=pink]')
    .first()
    .waitFor();
  await pageA.locator('#sync-settings').click();
  await pageA.locator('#sync-enable').click();
  await synced(pageA);
  const download = pageA.waitForEvent('download');
  await pageA.locator('#sync-download').click();
  const file = await download,
    stream = await file.createReadStream();
  let key = '';
  for await (const chunk of stream) key += chunk.toString();
  key = key.trim();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  await pageA.locator('#sync-close').click();
  const pageB = await openPaper(b);
  assert.equal(await pageB.locator('#note-count').innerText(), '0');
  await pageB.locator('#sync-settings').click();
  await pageB.locator('#sync-key').fill(key);
  await pageB.locator('#sync-enable').click();
  await synced(pageB);
  await pageB.locator('#sync-close').click();
  assert.equal(await pageB.locator('#note-count').innerText(), '3');
  await pageB
    .locator('.paper-mark[data-kind=strikeout][data-color=purple]')
    .first()
    .waitFor();
  await a.setOffline(true);
  await addNote(pageA, 'Offline A: retained locally.');
  await pageA.waitForFunction(() =>
    document
      .querySelector('#sync-indicator')
      .textContent.startsWith('Not synced'),
  );
  await a.setOffline(false);
  await synced(pageA);
  await syncNow(pageB);
  assert.equal(await pageB.locator('#note-count').innerText(), '4');
  // Both clients edit the same server revision while offline; no automatic overwrite is permitted.
  await a.setOffline(true);
  await b.setOffline(true);
  await addNote(pageA, 'Concurrent A: choose server version.');
  await addNote(pageB, 'Concurrent B: preserve until resolved.');
  await a.setOffline(false);
  await synced(pageA);
  await b.setOffline(false);
  await pageB.waitForFunction(
    () =>
      document.querySelector('#sync-settings').textContent === 'Sync conflict',
  );
  assert.match(await pageB.locator('#note-list').innerText(), /Concurrent B/);
  assert.doesNotMatch(
    await pageB.locator('#note-list').innerText(),
    /Concurrent A/,
  );
  await pageB.locator('#sync-settings').click();
  await pageB.locator('#sync-use-server').click();
  await synced(pageB);
  assert.match(await pageB.locator('#note-list').innerText(), /Concurrent A/);
  assert.doesNotMatch(
    await pageB.locator('#note-list').innerText(),
    /Concurrent B/,
  );
  await pageB.locator('#sync-close').click();
  // Another local edit made during an in-flight write must survive the first response.
  let release, entered;
  const gate = new Promise((resolve) => {
      release = resolve;
    }),
    started = new Promise((resolve) => {
      entered = resolve;
    });
  let held = false;
  await pageA.route('**/api/annotations/*', async (route) => {
    if (route.request().method() === 'PUT' && !held) {
      held = true;
      entered();
      await gate;
    }
    await route.continue();
  });
  await addNote(pageA, 'In-flight first edit.');
  await started;
  await addNote(pageA, 'In-flight second edit must survive.');
  release();
  await synced(pageA);
  await syncNow(pageB);
  assert.equal(await pageB.locator('#note-count').innerText(), '7');
  assert.match(
    await pageB.locator('#note-list').innerText(),
    /second edit must survive/,
  );
  await pageA.unroute('**/api/annotations/*');
  let dropped = false;
  await pageA.route('**/api/annotations/*', async (route) => {
    if (route.request().method() === 'PUT' && !dropped) {
      dropped = true;
      const committed = await route.fetch();
      assert.equal(committed.status(), 200);
      await route.abort('failed');
    } else await route.continue();
  });
  await addNote(pageA, 'A committed write whose reply was lost.');
  await pageA.waitForFunction(() =>
    document
      .querySelector('#sync-indicator')
      .textContent.startsWith('Not synced'),
  );
  await syncNow(pageA);
  assert.equal(
    await pageA.locator('#sync-settings').innerText(),
    'Annotation sync',
  );
  await syncNow(pageB);
  assert.equal(await pageB.locator('#note-count').innerText(), '8');
  for (const request of bodies) {
    assert.equal(request.method, 'PUT');
    assert.match(request.url, /\/api\/annotations\/[a-f0-9]{64}$/);
    const input = JSON.parse(request.body);
    assert.deepEqual(Object.keys(input).sort(), ['annotations', 'revision']);
    assert.equal(request.body.includes('%PDF-'), false);
    assert.equal(request.body.includes('Shared paper.pdf'), false);
  }
  assert.deepEqual(errors, []);
  console.log(
    'PASS: six-color tools, underline/strike/highlight rendering, style editing, cross-browser annotation-only sync, offline retry, explicit conflict resolution and concurrent local edits during a write and recovery from a lost acknowledgement.',
  );
  await a.close();
  await b.close();
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(dataDir, { recursive: true, force: true });
}
