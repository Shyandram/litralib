// Slides must be one click from the paper. Live papers with slides usually have an online source and no
// attached PDF, so "Read online" is the details' main button; the slides need their own visible entry:
// one deck = a plain "Read slides" / "Read generated slides" button, both decks = a two-item Slides menu.
// In the Slides list, a card's Read opens the slides. A User without shared insights sees no generated entry.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createPaperlibServer } from '../src/server.mjs';
import { OnlinePdfReader } from '../src/online-pdf.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { summaryFingerprint } from '../src/generated-slides-state.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
const chromium = (await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium;
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-slides-reach-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'slides-reach-password', onlinePdfReader: new OnlinePdfReader({ fetchPdf: async () => readerTestPdf({ figures: true }) }) });
let browser;
const bytes = readerTestPdf({ figures: true });
async function makePaper(title, { uploaded = false, generated = false } = {}) {
  const paper = await app.store.create({ title, authors: 'Ada; Lin', year: '2026', arxiv: '1706.03762' });
  if (uploaded) {
    const storedName = `${paper.id}-slides.pdf`;
    await fs.writeFile(path.join(dir, 'pdfs', storedName), bytes);
    paper.slides = { storedName, name: 'talk.pdf', size: bytes.length, uploadedAt: new Date().toISOString() };
    await app.store.persist();
  }
  const summary = { tldr: 'A test summary.', problem: ['p'], method: ['m'], contributions: ['c'], results: ['r'], limitations: ['l'], takeaways: ['t'], readingGuide: [], keywords: [], categoryTags: [], createdAt: new Date().toISOString(), fingerprint: paperFingerprint(paper) };
  const pi = { chats: {}, summary };
  if (generated) {
    const storedName = `${paper.id}--generated-${crypto.randomUUID()}.pdf`;
    await fs.writeFile(path.join(dir, 'pdfs', storedName), bytes);
    pi.generatedSlides = { version: 1, templateVersion: 5, storedName, name: 'generated-slides.pdf', size: bytes.length, slideCount: 4, createdAt: new Date().toISOString(), paperFingerprint: paperFingerprint(paper), summaryFingerprint: summaryFingerprint(summary), figures: [{ page: 1, label: 'Figure 1', caption: 'Overview.' }], equations: [], plan: [{ kind: 'cover', title: paper.title, bullets: [] }, { kind: 'text', title: 'One', bullets: ['a'] }, { kind: 'text', title: 'Two', bullets: ['b'] }, { kind: 'text', title: 'Three', bullets: ['c'] }] };
  }
  app.paperAssistant.data.sessions[paper.id] = { threadId: '', messages: [], pi };
  await app.paperAssistant.persist();
  return paper;
}
try {
  await fs.mkdir(dir + '/pdfs', { recursive: true });
  app.settingsStore.data.piInsightsShared = true; await app.settingsStore.persist();
  await app.settingsStore.createAccounts([{ username: 'slides-user', role: 'user', password: 'slides-user-password' }]);
  const onlyUploaded = await makePaper('Only uploaded slides', { uploaded: true });
  const onlyGenerated = await makePaper('Only generated slides', { generated: true });
  const both = await makePaper('Both slide decks', { uploaded: true, generated: true });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const signIn = async (page, username, password) => { await page.goto(origin + "/?signin=1"); await page.locator('#username').fill(username); await page.locator('#password').fill(password); await page.locator('#login-form button[type=submit]').click(); await page.locator('#paper-cards .paper-card').first().waitFor(); };
  const details = async (page, paper) => {
    await page.locator(`#paper-cards .paper-card[data-paper-id="${paper.id}"] .paper-card-summary`).click();
    const panel = page.locator('#detail-panel');
    await panel.getByRole('heading', { name: paper.title }).waitFor();
    await panel.getByRole('button', { name: 'Read online', exact: true }).waitFor();
    return panel;
  };
  const readerShows = async (page, heading) => {
    await page.locator('.reader-viewer-container canvas').first().waitFor({ timeout: 20000 });
    assert.match(await page.locator('.reader-heading p').innerText(), heading);
    await page.getByRole('button', { name: 'Close reader and return to library' }).click();
    await page.locator('.reader-dialog').waitFor({ state: 'detached' });
  };
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
      await signIn(page, 'admin', 'slides-reach-password');
      // One uploaded deck: a plain button beside Read online.
      let panel = await details(page, onlyUploaded);
      await panel.getByRole('button', { name: 'Read slides', exact: true }).click();
      await readerShows(page, /Uploaded slides/);
      // One generated deck: the button appears once the Pi section has loaded; no fold to open.
      panel = await details(page, onlyGenerated);
      await panel.locator('.detail-slides').getByRole('button', { name: 'Read generated slides', exact: true }).click();
      await readerShows(page, /Generated slides/);
      // Both decks: one Slides menu holding both.
      panel = await details(page, both);
      const menu = panel.getByRole('button', { name: 'Slides ▾', exact: true });
      await menu.waitFor();
      if (process.env.SLIDES_SCREENSHOT_DIR) { await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.SLIDES_SCREENSHOT_DIR}/details-${width}.png` }); }
      await menu.click();
      assert.deepEqual(await panel.locator('.detail-slides [role=menuitem]').allInnerTexts(), ['Read slides', 'Read generated slides']);
      await panel.getByRole('menuitem', { name: 'Read generated slides' }).click();
      await readerShows(page, /Generated slides/);
      // The Slides list: a card's Read opens its uploaded slides.
      await page.locator('button.nav-item[data-filter="slides"]').evaluate(button => button.click()); // the phone sidebar is folded away
      const card = page.locator(`#paper-cards .paper-card[data-paper-id="${both.id}"]`);
      await card.getByRole('button', { name: `Read slides: ${both.title}` }).click();
      await readerShows(page, /Uploaded slides/);
      assert.deepEqual(errors, []);
      console.log(`${width}px PASS: one deck = one button, both decks = Slides menu, Slides list reads slides`);
    } finally { await context.close(); }
  }
  // A User with insights not shared reads uploaded slides but is offered no generated deck.
  app.settingsStore.data.piInsightsShared = false; await app.settingsStore.persist();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await signIn(page, 'slides-user', 'slides-user-password');
    const panel = await details(page, both);
    await panel.getByRole('button', { name: 'Read slides', exact: true }).waitFor();
    await page.waitForTimeout(800);
    assert.equal(await panel.getByText('Read generated slides').count(), 0);
    assert.equal(await panel.getByRole('button', { name: 'Slides ▾' }).count(), 0);
    console.log('User without shared insights PASS: uploaded slides only');
  } finally { await context.close(); }
  // A Visitor has no online reading; whatever slides entry the details offer must open, not fail.
  await app.settingsStore.createAccounts([{ username: 'slides-visitor', role: 'visitor', password: 'slides-visitor-password' }]);
  const visitor = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await visitor.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await signIn(page, 'slides-visitor', 'slides-visitor-password');
    await page.locator(`#paper-cards .paper-card[data-paper-id="${both.id}"] .paper-card-summary`).click();
    const panel = page.locator('#detail-panel');
    await panel.getByRole('heading', { name: both.title }).waitFor();
    await page.waitForTimeout(800);
    // The server leaves slides out of a Visitor's papers, so the details offer no slides entry to fail.
    assert.equal(await panel.locator('.detail-slides').isVisible(), false);
    assert.equal(await panel.locator('.detail-slides button:visible').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Visitor PASS: no slides entry (slides are not shared with Visitors)');
  } finally { await visitor.close(); }
} finally { await browser?.close(); await app.close?.(); await fs.rm(dir, { recursive: true, force: true }); }
