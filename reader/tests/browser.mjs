import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createReaderServer } from '../server.mjs';
import { readerTestPdf } from '../../web/tests/fixtures/reader-pdf.mjs';
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || 'playwright'
);
const server = createReaderServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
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
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [],
        uploads = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (request) => {
        if (!['GET', 'HEAD'].includes(request.method()))
          uploads.push(request.url());
      });
      await page.goto(base);
      await page.locator('#choose').waitFor();
      if (process.env.READER_SCREENSHOT_DIR) {
        await fs.mkdir(process.env.READER_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({
          path: `${process.env.READER_SCREENSHOT_DIR}/reader-${width}-home.png`,
        });
      }
      await page
        .locator('#file')
        .setInputFiles({
          name: 'Not-a-paper.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('invalid'),
        });
      await page.locator('#notice').filter({ hasText: 'not a PDF' }).waitFor();
      assert.equal(await page.locator('#workspace').isVisible(), false);
      await page
        .locator('#file')
        .setInputFiles({
          name: 'Attention is all you need.pdf',
          mimeType: 'application/pdf',
          buffer: readerTestPdf(),
        });
      await page.locator('#loading').waitFor({ state: 'hidden' });
      await page.locator('.page[data-page-number="1"] canvas').waitFor();
      await page
        .locator('.page[data-page-number="1"] .textLayer span')
        .first()
        .waitFor();
      await page.locator('#contents').click();
      await page
        .getByRole('button', { name: 'Conclusion', exact: true })
        .click();
      await page.waitForFunction(
        () => document.querySelector('#page').value === '3',
      );
      if (width >= 900) await page.locator('#outline-close').click();
      await page.locator('#page').fill('2');
      await page.locator('#page').press('Enter');
      await page.locator('.page[data-page-number="2"] canvas').waitFor();
      await page.locator('#find-toggle').click();
      await page.locator('#query').fill('Research reading');
      await page.waitForFunction(() =>
        /[1-9]/.test(document.querySelector('#matches').textContent),
      );
      await page.locator('#find-close').click();
      // Select an actual text-layer passage, then use the product's highlight action.
      await page.locator('#page').fill('2');
      await page.locator('#page').press('Enter');
      await page
        .locator('.page[data-page-number="2"] .textLayer span')
        .first()
        .waitFor();
      await page.evaluate(() => {
        const node = document.querySelector(
          '.page[data-page-number="2"] .textLayer span',
        ).firstChild;
        const range = document.createRange();
        range.selectNodeContents(node);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        document
          .querySelector('#viewer-container')
          .dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      });
      await page.locator('#highlight').click();
      await page.waitForFunction(
        () => document.querySelector('#note-count').textContent === '1',
      );
      await page.locator('#notes-toggle').click();
      await page.locator('#add-note').click();
      await page
        .locator('#note-text')
        .fill('Check the attention mechanism against the baseline.');
      await page
        .getByRole('button', { name: 'Save note', exact: true })
        .click();
      assert.equal(await page.locator('.note-card').count(), 2);
      await page
        .locator('.note-card')
        .first()
        .getByRole('button', { name: 'Edit', exact: true })
        .click();
      await page.locator('#note-color').selectOption('green');
      await page
        .getByRole('button', { name: 'Save note', exact: true })
        .click();
      await page.waitForFunction(() =>
        document.querySelector('.paper-mark[data-color=green]'),
      );
      await page.locator('#add-note').click();
      await page.locator('#note-text').fill('Discard this draft');
      await page.locator('#note-cancel').click();
      assert.equal(await page.locator('.note-card').count(), 2);
      const download = page.waitForEvent('download');
      await page.locator('#export').click();
      const exported = await download;
      const stream = await exported.createReadStream();
      let markdown = '';
      for await (const chunk of stream) markdown += chunk.toString();
      assert.match(markdown, /Check the attention mechanism/);
      if (process.env.READER_SCREENSHOT_DIR)
        await page.screenshot({
          path: `${process.env.READER_SCREENSHOT_DIR}/reader-${width}-notes.png`,
        });
      await page.locator('#notes-close').click();
      await page.locator('#page').fill('2');
      await page.locator('#page').press('Enter');
      await page.locator('#zoom').selectOption('1.25');
      await page.locator('#close').click();
      await page.locator('.recent-open').waitFor();
      // Force a real browser reload, not merely an in-memory reopen.
      await page.reload();
      await page.locator('.recent-open').click();
      await page.locator('.page[data-page-number="2"] canvas').waitFor();
      await page.locator('#loading').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#page').inputValue(), '2');
      assert.equal(await page.locator('#zoom').inputValue(), '1.25');
      await page.locator('#notes-toggle').click();
      assert.equal(await page.locator('.note-card').count(), 2);
      assert.match(
        await page.locator('#note-list').innerText(),
        /Check the attention mechanism/,
      );
      await page.locator('#notes-close').click();
      await page.locator('#focus').click();
      assert.equal(await page.locator('.appbar').isVisible(), false);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.appbar').isVisible(), true);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        'No horizontal page overflow',
      );
      await page.locator('#notes-toggle').click();
      page.once('dialog', (dialog) => dialog.accept());
      await page
        .locator('.note-card')
        .first()
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
      assert.equal(await page.locator('.note-card').count(), 1);
      await page.locator('#notes-close').click();
      assert.deepEqual(
        uploads,
        [],
        'PDF bytes and annotations must never be uploaded',
      );
      assert.deepEqual(errors, []);
      if (process.env.READER_SCREENSHOT_DIR)
        await page.screenshot({
          path: `${process.env.READER_SCREENSHOT_DIR}/reader-${width}-reading.png`,
        });
      console.log(
        `${width}px PASS: local import, invalid-file recovery, outline, search, highlights, notes/cancel/export, reload persistence, page/zoom resume, focus and no uploads`,
      );
    } finally {
      await context.close();
    }
  }
  const context = await browser.newContext();
  try {
    await context.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'files')
          throw new DOMException(
            'Test storage quota exhausted',
            'QuotaExceededError',
          );
        return put.apply(this, args);
      };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(base);
    await page
      .locator('#file')
      .setInputFiles({
        name: 'Unsaved.pdf',
        mimeType: 'application/pdf',
        buffer: readerTestPdf(),
      });
    await page.locator('.page canvas').first().waitFor();
    await page.locator('#loading').waitFor({ state: 'hidden' });
    assert.match(await page.locator('#save-state').innerText(), /Not saved/);
    await page.locator('#notes-toggle').click();
    await page.locator('#add-note').click();
    await page.locator('#note-text').fill('Export this unsaved note.');
    await page.getByRole('button', { name: 'Save note', exact: true }).click();
    assert.match(await page.locator('#save-state').innerText(), /Not saved/);
    const download = page.waitForEvent('download');
    await page.locator('#export').click();
    await download;
    await page.locator('#close').click();
    await page.locator('#welcome').waitFor();
    assert.equal(await page.locator('.recent-open').count(), 0);
    console.log(
      'PASS: storage quota failure remains readable/exportable and never claims the PDF was saved.',
    );
  } finally {
    await context.close();
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
