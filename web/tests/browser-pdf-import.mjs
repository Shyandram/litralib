// Browser check: drop PDFs into the library, and the Pi block's Summary | Ask | Slides tabs. Fictional papers only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-browser-import-'));
const shots = process.env.IMPORT_SCREENSHOT_DIR;
const head = (title) => `${title}\nInes Halvorsen\nAbstract\nLeaves.`;
const texts = { alpha: head('Slow Shadows: Measuring Canopy Light'), beta: head('Quiet Roots Under Pavement'), gamma: head('An Unlisted Manuscript About Moss'), delta: head('Another Unlisted Manuscript') };
let release = () => {};
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'browser-import-password', pdfUploadEnabled: true,
  extractPdfText: async (file) => { const body = await fs.readFile(file, 'utf8'); return { pages: [texts[Object.keys(texts).find((name) => body.includes(name))] ?? ''] }; },
  lookupMetadata: async (provider, settings, query) => provider !== 'crossref' ? [] : /Slow/.test(query.title) ? [{ title: 'Slow Shadows: Measuring Canopy Light', authors: 'Ines Halvorsen', year: '2025', journal: 'Fictional Journal', doi: '10.5555/slow' }] : [{ title: 'Moss: A Similar But Different Paper', authors: 'Tomas Reyk', year: '2020' }, { title: 'Fern Atlas', authors: 'Tomas Reyk', year: '2019' }],
  piOptions: { sourceReader: async () => ({ text: 'Leaves.', source: { kind: 'pdf' } }), runner: async () => { await new Promise((resolve) => { release = resolve; }); return { provider: 'fixture', model: 'fixture', answer: 'Roots answer.' }; } } });
let browser;
try {
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const roots = await app.store.create({ title: 'Quiet Roots Under Pavement', authors: 'Ines Halvorsen', year: '2024', folders: ['Botany'] });
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/?signin=1');
  await page.locator('#username').fill('admin'); await page.locator('#password').fill('browser-import-password'); await page.locator('#login-form button[type=submit]').click();
  await page.locator('#library-list-view').getByText('Quiet Roots Under Pavement').first().waitFor();
  await page.locator('.sidebar').getByText('Botany', { exact: true }).first().click();
  await page.waitForFunction(() => document.querySelector('#view-title').textContent.includes('Botany'));

  const fern = await app.store.create({ title: 'Fern Atlas', authors: 'Tomas Reyk', year: '2019' });
  // Returns whether the browser's own handling (opening the PDF in this tab) was prevented.
  const drag = (type, files) => page.evaluate(({ type, files }) => {
    const data = new DataTransfer();
    for (const [name, body, mime] of files) data.items.add(new File([body], name, { type: mime }));
    return !document.querySelector('#library-list-view').dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  }, { type, files });
  const pdf = 'application/pdf';
  const files = [['alpha.pdf', '%PDF-1.4 alpha', pdf], ['notes.txt', 'text', 'text/plain'], ['broken.pdf', 'not a pdf', pdf], ['beta.pdf', '%PDF-1.4 beta', pdf], ['gamma.pdf', '%PDF-1.4 gamma', pdf], ['delta.pdf', '%PDF-1.4 delta', pdf]];
  await drag('dragover', files);
  await page.locator('.pdf-drop-overlay').waitFor({ state: 'visible' });
  await drag('drop', files);
  const dialog = page.locator('.pdf-import-dialog');
  await dialog.getByText('1 imported · 1 got a PDF · 2 to review · 2 not imported · Tagged Botany').waitFor();
  assert.equal(await page.locator('.pdf-drop-overlay').isVisible(), false);
  assert.deepEqual(await dialog.locator('.pdf-import-badge').allTextContents(), ['Imported', 'Not imported', 'Not imported', 'PDF added', 'Needs you', 'Needs you']);
  if (shots) await page.screenshot({ path: path.join(shots, 'import-1440.png') });
  const slow = app.store.data.papers.find((paper) => paper.title.startsWith('Slow'));
  assert.equal(slow.journal, 'Fictional Journal'); assert.deepEqual(slow.folders, ['Botany']);
  assert.ok(app.store.get(roots.id).pdf);
  assert.deepEqual(app.store.data.papers.find((paper) => paper.pdf?.name === 'gamma.pdf').title, 'gamma');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await dialog.evaluate((item) => item.scrollWidth <= item.clientWidth + 1), true, 'the list fits a phone');
  if (shots) await page.screenshot({ path: path.join(shots, 'import-390.png') });
  await page.setViewportSize({ width: 1440, height: 950 });
  assert.equal(await drag('dragover', files), true, 'files dropped over the list do not replace the page'); assert.equal(await drag('drop', files), true);
  assert.equal(await page.locator('.pdf-drop-overlay').isVisible(), false);
  // Settling one paper keeps the list, so the others can still be settled.
  const row = (name) => dialog.locator('.pdf-import-row').filter({ hasText: name });
  await row('gamma.pdf').getByRole('button', { name: 'Choose match' }).click();
  await page.locator('#lookup-dialog').getByText('Moss: A Similar But Different Paper').click();
  await row('gamma.pdf').locator('.pdf-import-badge').getByText('Imported').waitFor();
  assert.equal(app.store.data.papers.find((paper) => paper.pdf?.name === 'gamma.pdf').title, 'Moss: A Similar But Different Paper');
  // The chosen paper is already here without a PDF: it gets the file, and no second record stays.
  await row('delta.pdf').getByRole('button', { name: 'Choose match' }).click();
  await page.locator('#lookup-dialog').getByText('Fern Atlas').click();
  await row('delta.pdf').locator('.pdf-import-badge').getByText('PDF added').waitFor();
  assert.equal(app.store.get(fern.id).pdf.name, 'delta.pdf'); assert.deepEqual(app.store.get(fern.id).folders, ['Botany']);
  assert.equal(app.store.data.papers.filter((paper) => paper.title === 'Fern Atlas' || paper.title === 'delta').length, 1);
  await dialog.getByRole('button', { name: 'Close' }).click();
  console.log('ok - dropped PDFs are imported, attached, listed for review and tagged; bad files do not stop the rest');

  // Pi block: one thing at a time, and a question reports in its own tab.
  app.paperAssistant.data.sessions[roots.id] = { pi: { summary: { tldr: 'Roots breathe under pavement.', problem: ['Heat'], keywords: ['roots'], fingerprint: paperFingerprint(app.store.get(roots.id)), createdAt: new Date().toISOString(), model: 'fixture' }, chats: {} } };
  await page.goto('about:blank'); await page.goto(`${origin}/#paper=${roots.id}`);
  const block = page.locator('.pi-block');
  await block.locator(':scope > summary').click();
  const tab = (name) => block.getByRole('tab', { name, exact: true });
  assert.deepEqual(await block.getByRole('tab').allTextContents(), ['Summary', 'Ask', 'Slides']);
  await block.getByText('Roots breathe under pavement.').waitFor();
  assert.equal(await block.locator('.assistant-form').isVisible(), false); assert.equal(await block.locator('.generated-slides-section').isVisible(), false);
  if (shots) await page.screenshot({ path: path.join(shots, 'pi-summary.png') });
  await tab('Summary').press('ArrowRight');
  assert.equal(await tab('Ask').getAttribute('aria-selected'), 'true');
  assert.equal(await block.locator('.pi-summary').isVisible(), false);
  await block.getByRole('textbox', { name: 'Question about this paper' }).fill('Why do roots breathe?');
  await block.getByRole('button', { name: 'Ask Pi', exact: true }).click();
  await block.getByText('Pi is reading the paper to answer…').waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'pi-ask.png') });
  await tab('Summary').click();
  assert.doesNotMatch(await block.locator('#pi-panel-summary').innerText(), /Pi is reading|Cancel/);
  await tab('Ask').click();
  release();
  await block.getByText('Roots answer.').waitFor();
  await tab('Slides').click();
  await block.getByRole('button', { name: 'Generate PDF' }).waitFor();
  assert.equal(await block.locator('.assistant-messages').isVisible(), false);
  if (shots) await page.screenshot({ path: path.join(shots, 'pi-slides.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await block.locator('.pi-tab-list').evaluate((item) => item.scrollWidth <= item.clientWidth + 1), true);
  assert.deepEqual(errors, []);
  console.log('ok - Summary, Ask and Slides are separate tabs with their own status');
  console.log('PDF IMPORT AND PI TABS BROWSER PASSED');
} finally {
  release(); await browser?.close(); app.piService.invalidate(); await app.close(); await fs.rm(dir, { recursive: true, force: true });
}
