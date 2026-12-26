// Optional end-to-end regression using the real offline math worker and a model stub.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { OnlinePdfReader } from '../src/online-pdf.mjs';
import { readerSlidesPlan, readerTestPdf } from './fixtures/reader-pdf.mjs';
import { exampleEquation } from './fixtures/math-cases.mjs';
import { fixtureAnalysisDownload } from './fixtures/analysis-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-math-browser-')), sandbox = path.join(directory, 'sandbox');
await promisify(execFile)('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', sandbox]);
const equation = exampleEquation(), responsePlan = JSON.parse(readerSlidesPlan());
responsePlan.slides.splice(3, 0, { kind: 'equation', equationIndex: 0, equationView: 'symbols', title: 'Training objective', bullets: [equation.explanation] }, { kind: 'equation', equationIndex: 0, equationView: 'walkthrough', title: 'Compute the loss step by step', bullets: equation.steps });
const fixtureRead = async () => readerTestPdf({ figures: true });
const app = await createPaperlibServer({ dataDir: directory, pdfDir: directory + '/pdfs', password: 'browser-math-password', piSandboxCommand: sandbox, slidesOptions: { runner: async () => ({ answer: JSON.stringify(responsePlan), model: 'test' }) }, onlinePdfReader: new OnlinePdfReader({ fetchPdf: fixtureRead, downloadAnalysis: fixtureAnalysisDownload(fixtureRead) }) });
const paper = await app.store.create({ title: 'Synthetic equation example', arxiv: '1706.03762', abstract: String.raw`Raw HTML <img src="bad" onerror="alert(1)"> and inline math \(x_i^2\).` });
await app.settingsStore.createAccount({ username: 'visitor', role: 'visitor', password: 'visitor-math-password' });
app.paperAssistant.data.sessions[paper.id] = { pi: { summary: { tldr: String.raw`The predictor \(f_\theta(x_i)\) learns from squared error.`, method: ['Evaluate each input and compare its output with the target.'], limitations: ['This is a synthetic mathematical example.'], equations: [equation], fingerprint: paperFingerprint(paper) }, chats: {} } }; await app.paperAssistant.persist();
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve)); const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 950 } });
    try {
      const page = await context.newPage(), errors = [], csp = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (/Content Security Policy|Refused to/.test(message.text())) csp.push(message.text()); });
      await page.goto(origin + "/?signin=1"); await page.locator('#username').fill('admin'); await page.locator('#password').fill('browser-math-password'); await page.locator('#login-form button[type=submit]').click();
      await page.locator('.paper-title').first().click(); await page.locator('.pi-block > summary').click();
      await page.locator('.pi-summary-section > summary').filter({ hasText: 'Key equations & walkthrough' }).click();
      await page.waitForFunction(() => [...document.querySelectorAll('.pi-equation .math-expression img')].length >= 5 && [...document.querySelectorAll('.pi-equation .math-expression img')].every(img => img.naturalWidth > 0));
      assert.equal(app.piService.usage.records().length, width === 1440 ? 0 : 1, 'Math display must not consume AI quota');
      assert.equal(await page.locator('img[src="bad"]').count(), 0);
      for (const theme of ['light', 'dark']) {
        await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
        await page.locator('.pi-equation').first().screenshot({ path: `/tmp/litralib-equations-${width}-${theme}.png` });
      }
      assert.equal(await page.locator('.pi-equation').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true);
      await page.getByRole('tab', { name: 'Slides', exact: true }).click(); await page.getByRole('button', { name: /^(Generate|Regenerate) PDF$/ }).click();
      const read = page.getByRole('button', { name: 'Read generated slides', exact: true }); await read.waitFor({ state: 'visible', timeout: 20000 }); await read.click();
      await page.locator('.reader-message').waitFor({ state: 'hidden', timeout: 20000 });
      await page.locator('.reader-page-input').fill('5'); await page.locator('.reader-page-input').dispatchEvent('change'); await page.locator('.page[data-page-number="5"] canvas').waitFor();
      await page.screenshot({ path: `/tmp/litralib-equation-slides-${width}.png` });
      assert.equal(app.piService.usage.records().length, width === 1440 ? 1 : 2);
      assert.deepEqual(errors, []); assert.deepEqual(csp, []);
      console.log(`${width}px PASS: typeset equations, inline math, source/symbol walkthrough, strict CSP and quota-counted PDF equation slides`);
    } finally { await context.close(); }
  }
  const context = await browser.newContext(); const page = await context.newPage(); let mathRequests = 0;
  page.on('request', request => { if (request.url().includes('/api/math/render')) mathRequests++; });
  await page.goto(origin + "/?signin=1"); await page.locator('#username').fill('visitor'); await page.locator('#password').fill('visitor-math-password'); await page.locator('#login-form button[type=submit]').click(); await page.locator('.paper-title').first().click();
  assert.equal(await page.locator('.pi-block').count(), 0); assert.equal(await page.locator('.open-generated-slides').count(), 0); assert.equal(mathRequests, 0); await context.close();
} finally { await browser.close(); app.slidesService.invalidate(); await app.slidesService.queue; app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(directory, { recursive: true, force: true }); }
