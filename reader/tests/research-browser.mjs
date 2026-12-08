import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createReaderServer } from '../server.mjs';
import {
  readerTestPdf,
  readerReferencePdf,
} from '../../web/tests/fixtures/reader-pdf.mjs';
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || 'playwright'
);
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'reader-research-ui-'));
let lookups = 0;
const metadataFetch = async (url) => {
  lookups++;
  const item = {
    DOI: '10.1234/reader',
    title: ['A precise reference destination'],
    author: [{ given: 'Ada', family: 'Reader' }],
    published: { 'date-parts': [[2026]] },
    'container-title': ['Test Journal'],
  };
  return new Response(
    JSON.stringify({ message: url.includes('?') ? { items: [item] } : item }),
  );
};
const server = createReaderServer({ dataDir, metadataFetch });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
async function open(page, name, buffer) {
  await page
    .locator('#file')
    .setInputFiles({ name, mimeType: 'application/pdf', buffer });
  await page.waitForFunction(
    (name) => document.querySelector('#filename').textContent === name,
    name,
  );
  await page.locator('#loading').waitFor({ state: 'hidden' });
  await page
    .locator('.page[data-page-number="1"] .textLayer span')
    .first()
    .waitFor();
}
async function selectPassage(page) {
  await page.evaluate(() => {
    const text = document.querySelectorAll(
      '.page[data-page-number="1"] .textLayer span',
    )[1].firstChild;
    const range = document.createRange();
    range.selectNodeContents(text);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document
      .querySelector('#viewer-container')
      .dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  });
  await page.locator('#selection-tools').waitFor();
}
async function mark(page) {
  await selectPassage(page);
  await page.locator('#mark-style').selectOption('underline');
  await page.locator('#selection-research').click();
  await page.locator('#research-dialog').waitFor({ state: 'visible' });
}
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 960 },
      acceptDownloads: true,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [],
      bodies = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (!['GET', 'HEAD'].includes(request.method()))
        bodies.push({ url: request.url(), body: request.postData() });
    });
    await page.goto(base);
    await open(page, 'First paper.pdf', readerTestPdf());
    const initialLookups = lookups;
    await selectPassage(page);
    await page.locator('#selection-reference').click();
    assert.match(
      await page.locator('#reference-query').inputValue(),
      /Research reading/,
    );
    assert.equal(await page.locator('#note-count').textContent(), '0');
    assert.equal(lookups, initialLookups);
    await page.locator('#references-close').click();
    await page.locator('#sync-settings').click();
    await page.locator('#sync-enable').click();
    await page.waitForFunction(() =>
      document
        .querySelector('#sync-indicator')
        .textContent.startsWith('Annotations synced'),
    );
    await page.locator('#sync-close').click();
    await mark(page);
    await page
      .locator('#research-new-question')
      .fill('What helps research reading?');
    await page.locator('#research-create').click();
    await page
      .locator('#research-title')
      .filter({ hasText: 'What helps research reading?' })
      .waitFor();
    await page.locator('#research-concepts').fill('reading');
    await page.locator('#research-capture').click();
    await page.locator('#research-evidence .research-evidence').waitFor();
    assert.equal(
      await page.locator('#research-evidence select').inputValue(),
      'unresolved',
    );
    await page.locator('#research-tab-gather').click();
    await page.locator('#research-find').click();
    await page.locator('#research-results .research-result').waitFor();
    await page.locator('#research-tab-assess').click();
    await page
      .locator('#research-evidence')
      .getByRole('button', { name: 'Cite in answer', exact: true })
      .click();
    await page.locator('#research-tab-assess').click();
    await page.locator('#research-evidence select').selectOption('supports');
    await page
      .locator('#research-evidence textarea')
      .fill('My interpretation, not an extracted claim.');
    await page.locator('[data-review-filter="supports"]').click();
    assert.equal(
      await page.locator('#research-filter').inputValue(),
      'supports',
    );
    assert.equal(
      await page
        .locator('#research-evidence .research-evidence:visible')
        .count(),
      1,
    );
    await page.locator('#research-filter').selectOption('challenges');
    await page.locator('#research-filter-empty').waitFor({ state: 'visible' });
    await page.locator('#research-filter').selectOption('all');
    assert.equal(
      await page.locator('#research-evidence textarea').inputValue(),
      'My interpretation, not an extracted claim.',
    );
    await page.locator('#research-tab-write').click();
    let releaseSave;
    const saveGate = new Promise((resolve) => (releaseSave = resolve));
    await page.route('**/api/research/workspaces/*', async (route) => {
      if (route.request().method() === 'PATCH') await saveGate;
      await route.continue();
    });
    await page.locator('#research-save').click();
    assert.equal(
      await page.locator('#research-answer').isDisabled(),
      true,
      'A pending save cannot silently discard concurrent input',
    );
    assert.equal(await page.locator('#research-close').isDisabled(), true);
    releaseSave();

    await page
      .locator('#research-status')
      .filter({ hasText: 'working answer saved' })
      .waitFor();
    await page.unroute('**/api/research/workspaces/*');
    assert.match(
      await page.locator('#research-answer').inputValue(),
      /\[E:[a-f0-9-]+\]/,
    );
    await page.locator('#research-tab-write').focus();
    await page.locator('#research-tab-write').press('Home');
    assert.equal(
      await page.locator('#research-tab-gather').getAttribute('aria-selected'),
      'true',
    );
    await page.locator('#research-tab-gather').press('End');
    assert.equal(
      await page.locator('#research-tab-write').getAttribute('aria-selected'),
      'true',
    );
    await page.locator('#research-close').click();
    assert.match(
      await page.locator('#reading-question').innerText(),
      /What helps research reading/,
    );
    if (await page.locator('#notes-panel').isVisible())
      await page.locator('#notes-close').click();
    await open(page, 'Second paper.pdf', readerTestPdf({ figures: true }));
    await mark(page);
    await page.locator('#research-concepts').fill('reading');
    await page.locator('#research-capture').click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll('#research-evidence .research-evidence')
          .length === 2,
    );
    await page.locator('#research-tab-gather').click();
    await page.locator('#research-find').click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll('#research-results .research-result')
          .length === 2,
    );
    if (process.env.READER_SCREENSHOT_DIR) {
      await fs.mkdir(process.env.READER_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: `${process.env.READER_SCREENSHOT_DIR}/reader-${width}-research.png`,
      });
    }
    await page.locator('#research-tab-write').click();
    // Citations in the answer reopen the correct local document, not just a page in the active PDF.
    await page.locator('#research-citations button').first().click();
    await page.locator('.paper-mark.citation-flash').first().waitFor();
    assert.match(await page.locator('#filename').textContent(), /First paper/);
    console.log(`${width}px: cross-document citations passed`);
    await page.reload();
    await page.locator('#research-open').click();
    await page
      .locator('#research-title')
      .filter({ hasText: 'What helps research reading?' })
      .waitFor();
    assert.notEqual(
      await page.locator('#research-select').inputValue(),
      '',
      'Last accessible question restores without choosing it again',
    );
    await page
      .locator('#research-select')
      .selectOption({ label: 'What helps research reading? (2 passages)' });
    await page
      .locator('#research-evidence .research-evidence')
      .first()
      .waitFor();
    assert.match(await page.locator('#research-answer').inputValue(), /\[E:/);
    assert.equal(
      await page.locator('#research-evidence select').first().inputValue(),
      'supports',
    );
    await page.locator('#research-tab-write').click();
    await page.locator('#research-answer').fill('Unsaved research draft');
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.locator('#research-close').click();
    assert.equal(await page.locator('#research-dialog').isVisible(), true);
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('#research-close').click();
    console.log(`${width}px: persisted research and unsaved guard passed`);
    await open(page, 'References.pdf', readerReferencePdf());
    const before = lookups;
    const link = page.locator(
      '.page[data-page-number="1"] .linkAnnotation[data-internal-link] a',
    );
    await link.click();
    await page
      .locator('.reader-reference-preview .reader-reference-copy')
      .filter({ hasText: 'Ada Reader' })
      .waitFor();
    assert.match(
      await page.locator('.reader-reference-preview').innerText(),
      /Ada Reader/,
    );
    await page
      .getByRole('button', { name: 'Go to reference', exact: true })
      .click();
    await page.waitForFunction(
      () => document.querySelector('#page').value === '3',
    );
    await page
      .getByRole('button', { name: '← Back to reading', exact: true })
      .click();
    await page.waitForFunction(
      () => document.querySelector('#page').value === '1',
    );
    await link.click();
    await page
      .getByRole('button', { name: 'Find online', exact: true })
      .click();
    await page.locator('#references-dialog').waitFor({ state: 'visible' });
    assert.match(
      await page.locator('#reference-query').inputValue(),
      /10.1234\/reader/,
    );
    assert.equal(
      lookups,
      before,
      'Previewing references must not automatically contact a database',
    );
    await page.locator('#references-scan').click();
    await page.locator('#references-list .reference-item').first().waitFor();
    await page
      .locator('#references-status')
      .filter({ hasText: '1 linked references' })
      .waitFor();
    assert.equal(lookups, before);
    await page.locator('#reference-lookup').click();
    await page
      .locator('#reference-match-status')
      .filter({ hasText: 'Crossref record for this DOI' })
      .waitFor();
    assert.match(
      await page.locator('#reference-results').textContent(),
      /Ada Reader.*2026/,
    );
    await page
      .locator('#reference-query')
      .fill('A precise reference destination');
    await page.locator('#reference-lookup').click();
    await page
      .locator('#reference-match-status')
      .filter({ hasText: 'Possible Crossref matches' })
      .waitFor();
    assert.equal(
      await page.locator('#reference-links [data-type="identifier"]').count(),
      0,
    );
    if (process.env.READER_SCREENSHOT_DIR)
      await page.screenshot({
        path: `${process.env.READER_SCREENSHOT_DIR}/reader-${width}-references.png`,
      });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      'No mobile horizontal overflow',
    );
    for (const { url, body } of bodies) {
      assert.ok(!body.includes('%PDF-'));
      if (url.includes('/evidence'))
        assert.deepEqual(Object.keys(JSON.parse(body)).sort(), [
          'annotationId',
          'annotationUpdatedAt',
          'concepts',
          'documentId',
          'revision',
          'title',
        ]);
      if (url.includes('/references/lookup'))
        assert.equal(Object.keys(JSON.parse(body)).length, 1);
    }
    assert.deepEqual(errors, []);
    await context.close();
    console.log(
      `${width}px: research capture/retrieval/citations/persistence and PDF references/database lookup passed`,
    );
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(dataDir, { recursive: true, force: true });
}
