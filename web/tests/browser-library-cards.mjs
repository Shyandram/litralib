// Browser check: library cards are the default view, respect insight permissions, keep a private
// reading status, switch to the table, and lay out at desktop/tablet/phone widths in both themes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { thumbnailFixtureJpeg } from './fixtures/thumbnail-jpeg.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-cards-'));
const output = process.env.CARDS_SCREENSHOTS || path.join(dir, 'screenshots');
await fs.mkdir(output, { recursive: true });
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'cards-test-password', renderThumbnail: async () => thumbnailFixtureJpeg() });
let browser;
try {
  const withPdf = await app.store.create({ title: 'Blind super-resolution kernel estimation using an internal GAN', authors: 'Sefi Bell-Kligler, Assaf Shocher, Michal Irani', year: '2019', abstract: 'Super-resolution methods assume a known downscaling kernel. We estimate the image-specific kernel from the low-resolution image alone, using the recurrence of patches across scales.', folders: ['SR'] });
  await fs.mkdir(app.config.pdfDir, { recursive: true });
  await fs.writeFile(path.join(app.config.pdfDir, 'kernel.pdf'), readerTestPdf());
  app.store.get(withPdf.id).pdf = { name: 'kernel.pdf', storedName: 'kernel.pdf', size: readerTestPdf().length };
  const plain = await app.store.create({ title: 'One-step effective diffusion network for real-world image super-resolution', authors: 'Rongyuan Wu and Lingchen Sun and Zhiyuan Ma and Lei Zhang', year: '2024', abstract: 'Diffusion-based super-resolution needs many sampling steps. We start from the low-quality image and denoise once with a regularized student network.', folders: ['Diffusion'] });
  const fixtures = [];
  for (let index = 0; index < 6; index++) fixtures.push(await app.store.create({ title: `Fixture paper ${index + 1} on restoration benchmarks`, authors: 'A. Researcher', year: String(2020 + index), abstract: 'A short fixture abstract about restoration benchmarks and their limits.', folders: index === 0 ? ['SR'] : [] }));
  await app.store.persist();
  app.paperAssistant.data.sessions ??= {};
  app.paperAssistant.data.sessions[plain.id] = { threadId: '', messages: [], updatedAt: '', pi: { summary: { tldr: 'Instead of starting from noise, OSEDiff starts from the photo and denoises once, so it is about a hundred times faster.' } } };
  await app.settingsStore.createAccounts([{ username: 'reader-user', role: 'user', password: 'reader-user-pass' }]);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const errors = [];
  const signIn = async (context, username, password) => {
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(15000);
    await page.goto(origin + "/?signin=1");
    await page.fill('#username', username);
    await page.fill('#password', password);
    await page.getByRole('button', { name: /Sign in/ }).click();
    await page.locator('#paper-cards .paper-card').first().waitFor();
    return page;
  };

  // Admin sees the insight summary; cards are the default view; reading status persists.
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const admin = await signIn(desk, 'admin', 'cards-test-password');
  assert.equal(await admin.locator('#paper-table-wrap').isHidden(), true);
  const osediff = admin.locator(`.paper-card[data-paper-id="${plain.id}"]`);
  await osediff.getByText('AI summary').waitFor();
  await osediff.getByText(/starts from the photo/).waitFor();
  const kernel = admin.locator(`.paper-card[data-paper-id="${withPdf.id}"]`);
  await kernel.getByText(/Super-resolution methods assume/).waitFor();
  await kernel.locator('.paper-card-thumb img').waitFor();
  await admin.waitForFunction((id) => { const image = document.querySelector(`.paper-card[data-paper-id="${id}"] .paper-card-thumb img`); return image?.complete && image.naturalWidth > 0; }, withPdf.id);
  assert.equal(await kernel.getByRole('button', { name: /^Read PDF/ }).count(), 1);
  await kernel.getByLabel(/Reading status/).selectOption('reading');
  await admin.waitForFunction(() => document.querySelector('.paper-card-status[data-status="reading"]'));
  await admin.reload();
  await admin.locator(`.paper-card[data-paper-id="${withPdf.id}"]`).waitFor();
  assert.equal(await admin.locator(`.paper-card[data-paper-id="${withPdf.id}"]`).getByLabel(/Reading status/).inputValue(), 'reading');
  await admin.screenshot({ path: path.join(output, 'cards-1440-light.png') });
  await admin.locator(`.paper-card[data-paper-id="${withPdf.id}"]`).screenshot({ path: path.join(output, 'card-with-thumbnail.png') });
  await admin.locator(`.paper-card[data-paper-id="${plain.id}"]`).screenshot({ path: path.join(output, 'card-with-insight.png') });

  // The reading list (sidebar) puts "Reading" ahead of "Want to read"; finishing a paper takes it off.
  await admin.locator(`.paper-card[data-paper-id="${plain.id}"]`).getByLabel(/Reading status/).selectOption('want');
  await admin.waitForFunction(() => document.querySelector('#reading-list-count')?.textContent === '2');
  await admin.locator('[data-filter="reading-list"]').click();
  await admin.locator('#view-title', { hasText: 'Reading list' }).waitFor();
  assert.deepEqual(await admin.locator('.sidebar [data-filter].active').evaluateAll((items) => items.map((item) => item.dataset.filter)), ['reading-list']);
  assert.deepEqual(await admin.locator('#paper-cards .paper-card').evaluateAll((cards) => cards.map((card) => card.dataset.paperId)), [withPdf.id, plain.id]);
  await admin.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await admin.screenshot({ path: path.join(output, 'reading-list-1440-light.png') });
  await admin.locator(`.paper-card[data-paper-id="${withPdf.id}"]`).getByLabel(/Reading status/).selectOption('done');
  await admin.waitForFunction((id) => !document.querySelector(`#paper-cards .paper-card[data-paper-id="${id}"]`), withPdf.id);
  await admin.locator(`.paper-card[data-paper-id="${plain.id}"]`).getByLabel(/Reading status/).selectOption('');
  // An empty list shows a short note, not the large empty state, and the suggestions stay in view.
  await admin.getByText('Your reading list is empty.').waitFor();
  assert.equal(await admin.locator('#empty-state').isHidden(), true);
  await admin.locator('#reading-suggestions .paper-card').first().waitFor();
  assert.ok((await admin.locator('#reading-suggestions .paper-card').first().boundingBox()).y < 900, 'a suggestion is visible without scrolling');
  await admin.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await admin.screenshot({ path: path.join(output, 'reading-list-empty-1440.png') });
  await admin.locator('[data-filter="all"]').click();
  // The intent buttons are gone: Reading list is in the sidebar and search covers every paper's text.
  assert.equal(await admin.locator('.library-intents').count(), 0);
  await admin.locator(`.paper-card[data-paper-id="${withPdf.id}"]`).getByLabel(/Reading status/).selectOption('reading');
  await admin.waitForFunction(() => document.querySelector('#reading-list-count')?.textContent === '1');

  // Suggested next: a paper not started yet, linked through Connections to the one being read.
  await admin.locator('[data-filter="reading-list"]').click();
  const suggestion = admin.locator(`#reading-suggestions .paper-card[data-paper-id="${fixtures[0].id}"]`);
  await suggestion.waitFor();
  await suggestion.getByText(/Connected to Blind super-resolution kernel estimation/).waitFor();
  assert.equal(await admin.locator(`#reading-suggestions .paper-card[data-paper-id="${withPdf.id}"]`).count(), 0, 'a paper on the list is not suggested again');
  await admin.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await admin.screenshot({ path: path.join(output, 'reading-list-suggestions-1440.png'), fullPage: true });
  await suggestion.getByLabel(/Reading status/).selectOption('want');
  await admin.locator(`#paper-cards .paper-card[data-paper-id="${fixtures[0].id}"]`).waitFor();
  await admin.locator(`#paper-cards .paper-card[data-paper-id="${fixtures[0].id}"]`).getByLabel(/Reading status/).selectOption('');
  await admin.locator('[data-filter="all"]').click();
  assert.equal(await admin.locator('#reading-suggestions').isHidden(), true);

  // The table is one click away and remembered.
  await admin.getByRole('button', { name: 'Table', exact: true }).click();
  await admin.locator('#paper-list tr[data-paper-id]').first().waitFor();
  assert.equal(await admin.locator('#paper-cards').isHidden(), true);
  await admin.reload();
  await admin.locator('#paper-list tr[data-paper-id]').first().waitFor();
  await admin.getByRole('button', { name: 'Cards', exact: true }).click();
  await admin.locator('#paper-cards .paper-card').first().waitFor();

  // Card workflows in the default view: the title opens details, "…" holds editing, Read PDF opens the reader.
  const kernelCard = admin.locator(`#paper-cards .paper-card[data-paper-id="${withPdf.id}"]`);
  assert.equal(await kernelCard.locator('a.paper-card-title-button').getAttribute('href'), `/#paper=${withPdf.id}`);
  await kernelCard.locator('.paper-card-summary').click();
  await admin.locator('#detail-panel').waitFor({ state: 'visible' });
  assert.match(await admin.locator('#detail-panel').innerText(), /Blind super-resolution kernel estimation/);
  // Editing is in the details' Manage paper (cards keep Read, status, star and comments).
  assert.equal(await kernelCard.locator('.paper-card-menu').count(), 0);
  await admin.locator('#detail-panel').getByText('Manage paper').click();
  await admin.locator('#detail-panel').getByRole('button', { name: 'Edit record' }).click();
  await admin.locator('#paper-dialog').waitFor({ state: 'visible' });
  await admin.keyboard.press('Escape');
  await admin.locator('#paper-dialog').waitFor({ state: 'hidden' });
  await kernelCard.getByRole('button', { name: /^Read PDF/ }).click();
  await admin.locator('.reader-viewer-container canvas').first().waitFor({ timeout: 20000 });
  await admin.getByRole('button', { name: 'Close reader and return to library' }).click();
  await admin.locator('#paper-cards .paper-card').first().waitFor();

  // Filter: year range, stored PDF and tags combine; the count shows on the button; Clear restores all papers.
  const cardIds = () => admin.locator('#paper-cards .paper-card').evaluateAll((cards) => cards.map((card) => card.dataset.paperId));
  await admin.locator('#library-filter-menu > summary').click();
  await admin.getByLabel('Year from').fill('2023');
  await admin.getByLabel('Year from').press('Tab');
  await admin.waitForFunction(() => document.querySelector('#library-filter-count')?.textContent === '1');
  assert.ok(!(await cardIds()).includes(withPdf.id) && (await cardIds()).includes(plain.id));
  await admin.getByLabel('Has a stored PDF').check();
  await admin.getByRole('heading', { name: 'No papers match this view' }).waitFor();
  await admin.getByRole('button', { name: 'Clear filters' }).click();
  await admin.waitForFunction(() => document.querySelectorAll('#paper-cards .paper-card').length === 8);
  await admin.locator('.library-filter-tag', { hasText: /^SR$/ }).click();
  await admin.waitForFunction(() => document.querySelectorAll('#paper-cards .paper-card').length === 2);
  assert.equal(await admin.locator('#library-filter-menu').getAttribute('open'), '', 'choosing a tag keeps the panel open');
  assert.deepEqual((await cardIds()).sort(), [withPdf.id, fixtures[0].id].sort());
  await admin.screenshot({ path: path.join(output, 'filter-1440.png') });
  await admin.getByRole('button', { name: 'Clear filters' }).click();
  await admin.waitForFunction(() => document.querySelectorAll('#paper-cards .paper-card').length === 8);
  await admin.locator('#view-title').click();
  assert.equal(await admin.locator('#library-filter-menu').getAttribute('open'), null, 'a click outside closes the panel');

  // A User without shared insights sees the abstract, not the AI summary; their reading status is separate.
  const userContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const user = await signIn(userContext, 'reader-user', 'reader-user-pass');
  const userCard = user.locator(`.paper-card[data-paper-id="${plain.id}"]`);
  await userCard.getByText(/Diffusion-based super-resolution needs/).waitFor();
  assert.equal(await userCard.getByText('AI summary').count(), 0);
  assert.equal(await user.locator(`.paper-card[data-paper-id="${withPdf.id}"]`).getByLabel(/Reading status/).inputValue(), '');

  // Layout at each width and theme: no horizontal scroll, titles readable.
  for (const width of [1440, 768, 390, 320]) for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: 'reduce' });
    await context.addInitScript((value) => { try { localStorage.setItem('paperlib-theme', value); } catch {} }, theme);
    const page = await signIn(context, 'admin', 'cards-test-password');
    if (width === 390 && theme === 'light') {
      // Details from a card on a phone.
      await page.locator('#paper-cards .paper-card-summary').first().click();
      await page.locator('#detail-panel').waitFor({ state: 'visible' });
      await page.screenshot({ path: path.join(output, 'card-details-390.png') });
      await page.locator('.detail-close').click();
      await page.locator('#detail-panel').waitFor({ state: 'hidden' });
    }
    if (width <= 390) {
      // The filter panel fits a phone screen.
      await page.locator('#library-filter-menu > summary').click();
      await page.locator('#library-filter-panel .library-filter-form').waitFor();
      const panel = await page.locator('#library-filter-panel').boundingBox();
      assert.ok(panel.x >= 0 && panel.x + panel.width <= width, `${width}px: filter panel fits (${Math.round(panel.x)}-${Math.round(panel.x + panel.width)})`);
      if (theme === 'light') await page.screenshot({ path: path.join(output, `filter-${width}.png`) });
      await page.keyboard.press('Escape');
    }
    const tabbar = page.locator('#mobile-tabbar');
    if (width <= 760) {
      // Phone tab bar: visible, works, and never covers the last card.
      await tabbar.waitFor({ state: 'visible' });
      assert.deepEqual(await tabbar.getByRole('button').allInnerTexts(), ['Library', 'Reading', 'Search', 'Research']);
      await tabbar.getByRole('button', { name: 'Reading', exact: true }).click();
      await page.locator('#view-title', { hasText: 'Reading list' }).waitFor();
      assert.equal(await tabbar.getByRole('button', { name: 'Reading', exact: true }).getAttribute('aria-current'), 'page');
      await tabbar.getByRole('button', { name: 'Library', exact: true }).click();
      await page.locator('#view-title', { hasText: 'All papers' }).waitFor();
      await tabbar.getByRole('button', { name: 'Search', exact: true }).click();
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'search');
      await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, document.documentElement.scrollHeight); });
      await page.waitForTimeout(100);
      const last = await page.locator('#paper-cards .paper-card').last().boundingBox();
      const bar = await tabbar.boundingBox();
      assert.ok(last.y + last.height <= bar.y + 1, `${width}px ${theme}: the tab bar does not cover the last card`);
      await page.evaluate(() => window.scrollTo(0, 0));
    } else {
      assert.equal(await tabbar.isHidden(), true, `${width}px: no tab bar on wide screens`);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${width}px ${theme}: horizontal overflow ${overflow}px`);
    const box = await page.locator('.paper-card').first().boundingBox();
    assert.ok(box.x >= 8 && box.x + box.width <= width - 8, `${width}px ${theme}: card keeps a side gutter (${Math.round(box.x)}-${Math.round(box.x + box.width)})`);
    await page.screenshot({ path: path.join(output, `cards-${width}-${theme}.png`) });
    await context.close();
  }
  // Forced colours (Windows high contrast): cards, intents and the filter panel keep visible boundaries.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, forcedColors: 'active', reducedMotion: 'reduce' });
    const page = await signIn(context, 'admin', 'cards-test-password');
    const border = await page.locator('.paper-card').first().evaluate((card) => getComputedStyle(card).borderTopStyle);
    assert.equal(border, 'solid');
    await page.locator('#library-filter-menu > summary').click();
    await page.locator('#library-filter-panel .library-filter-form').waitFor();
    await page.screenshot({ path: path.join(output, 'forced-colors-1440.png') });
    await context.close();
  }

  // A Visitor sees cards without the contributor intents, reading status or suggestions.
  await app.settingsStore.createAccounts([{ username: 'cards-visitor', role: 'visitor', password: 'cards-visitor-pass' }]);
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: 'reduce' });
    const visitor = await signIn(context, 'cards-visitor', 'cards-visitor-pass');
    assert.equal(await visitor.locator('.library-intents').count(), 0);
    assert.equal(await visitor.locator('.paper-card-status').count(), 0);
    assert.equal(await visitor.locator('[data-filter="reading-list"]').isHidden(), true);
    if (width < 500) assert.deepEqual(await visitor.locator('#mobile-tabbar').getByRole('button').allInnerTexts(), ['Library', 'Search']);
    await visitor.screenshot({ path: path.join(output, `visitor-${width}.png`) });
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log(`PASS: default cards, insight permission, private reading status, table toggle, 1440/768/390/320 light+dark. Screenshots: ${output}`);
} finally {
  await browser?.close();
  await app.close?.();
  app.server.close();
}
