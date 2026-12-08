import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-glass-'));
const output = process.env.GLASS_SCREENSHOTS || '/tmp/paperlib-glass-evaluation';
await fs.mkdir(output, { recursive: true });
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'glass-test-password' });
let browser;
const results = [];
const luminance = rgb => rgb.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
  .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
const parse = value => value.match(/[\d.]+/g).map(Number);
async function checkGlass(page, selector) {
  const values = await page.locator(selector).evaluate(element => {
    const s = getComputedStyle(element);
    return { background: s.backgroundColor, fill: s.getPropertyValue('--glass-fill'), transition: s.transition, filter: s.backdropFilter, colors: ['--text', '--text-secondary', '--text-muted'].map(name => {
      const sample = document.createElement('span'); sample.style.color = `var(${name})`; element.append(sample);
      const color = getComputedStyle(sample).color; sample.remove(); return color;
    }) };
  });
  // f1e6344c dropped the blur (docs/library-ui-ux.md: blur added visual noise): panels are near-opaque fills now.
  assert.doesNotMatch(values.filter, /blur\(/, `${selector} has no backdrop blur`);
  const bg = parse(values.background), alpha = bg[3] ?? 1;
  assert.ok(alpha >= .82 && alpha <= 1, `${selector} stays mostly opaque`);
  const ratios = values.colors.map(color => Math.min(...[0, 255].map(backdrop =>
    contrast(parse(color).slice(0, 3), bg.slice(0, 3).map(channel => channel * alpha + backdrop * (1 - alpha))))));
  ratios.forEach(ratio => assert.ok(ratio >= 4.5, `${selector} text contrast ${ratio.toFixed(2)}: ${JSON.stringify(values)}`));
  return { selector, filter: values.filter, minimumTokenContrast: Math.min(...ratios) };
}
try {
  const paper = await app.store.create({ title: 'Water availability and urban cooling', authors: 'Research fixture', abstract: 'Water availability limits cooling under drought. Compare wet and dry urban tree sites.' });
  await fs.mkdir(app.config.pdfDir, { recursive: true });
  await fs.writeFile(path.join(app.config.pdfDir, 'fixture.pdf'), readerTestPdf());
  paper.pdf = { name: 'fixture.pdf', storedName: 'fixture.pdf', size: readerTestPdf().length };
  await app.store.persist();
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [1440, 390, 320]) for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width, height: width === 320 ? 568 : 900 }, reducedMotion: 'reduce' });
    const errors = [];
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    try {
      await context.addInitScript(theme => {
        if (window.top === window && location.protocol === 'http:') localStorage.setItem('paperlib-theme', theme);
      }, theme);
      const library = await context.newPage();
      library.setDefaultTimeout(15000);
      await library.goto(origin + "/?signin=1");
      await library.locator('#login-screen').waitFor({ state: 'visible' });
      await library.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
      await library.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const loginGlass = await checkGlass(library, '.login-card');
      const signIn = library.getByRole('button', { name: 'Sign in', exact: true });
      const loginBox = await signIn.boundingBox();
      assert.ok(loginBox.y + loginBox.height <= (await library.viewportSize()).height,
        'Sign in is visible in the initial viewport');
      assert.equal(await library.locator('#password').getAttribute('autocomplete'), 'current-password');
      assert.equal(await library.locator('#username').getAttribute('autocapitalize'), 'none');
      assert.equal(parse(await library.locator('#password').evaluate(el => getComputedStyle(el).backgroundColor))[3] ?? 1, 1);
      assert.equal(await library.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await library.screenshot({ path: path.join(output, `login-${theme}-${width}.png`) });
      if (await library.locator('#signup-button').isVisible()) {
        await library.locator('#signup-button').click();
        await library.locator('#signup-dialog').waitFor({ state: 'visible' });
        await library.locator('#signup-dialog').getByRole('button', { name: 'Close', exact: true }).click();
      }
      const loginCdp = await context.newCDPSession(library);
      await loginCdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
      await library.waitForFunction(() => getComputedStyle(document.querySelector('.login-card')).backdropFilter === 'none');
      assert.equal(await library.locator('#login-screen').evaluate(el => getComputedStyle(el).backgroundImage), 'none');
      await loginCdp.send('Emulation.setEmulatedMedia', { features: [] });
      if (width === 390) {
        await library.setViewportSize({ width, height: 420 });
        await library.evaluate(() => document.documentElement.style.setProperty('--font-size-offset', '6px'));
        await library.locator('#password').scrollIntoViewIfNeeded();
        await signIn.scrollIntoViewIfNeeded();
        assert.equal(await library.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await library.screenshot({ path: path.join(output, `login-keyboard-${theme}-${width}.png`) });
        await library.evaluate(() => document.documentElement.style.removeProperty('--font-size-offset'));
        await library.setViewportSize({ width, height: 900 });
      }
      await library.locator('#username').fill('admin');
      await library.locator('#password').fill('incorrect-login-password');
      await signIn.click();
      await library.waitForFunction(() => document.querySelector('#login-error').textContent.length > 0);
      assert.equal(await library.locator('#username').inputValue(), 'admin');
      assert.equal(await library.locator('#login-screen').isVisible(), true);
      await library.locator('#password').fill('glass-test-password');
      await library.locator('#password').press('Enter');
      await library.locator('#app').waitFor({ state: 'visible' });
      assert.equal(await library.locator('#login-screen').isVisible(), false);
      const libraryGlass = await checkGlass(library, '.sidebar');
      await library.screenshot({ path: path.join(output, `library-${theme}-${width}.png`) });
      await library.locator('.paper-title').first().click();
      await library.getByRole('button', { name: 'Read PDF', exact: true }).click();
      await library.locator('.reader-message').waitFor({ state: 'hidden' });
      await library.locator('.reader-viewer-container canvas').first().waitFor();
      await checkGlass(library, '.reader-header');
      assert.equal(await library.locator('.reader-canvas-area').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
      await library.getByRole('button', { name: 'Close reader and return to library' }).click();
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(origin + '/research.html');
      await showMap(page);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Control+Enter');
      await page.locator('#map-command-results').getByRole('button', { name: 'Question', exact: true }).click();
      await page.getByRole('textbox', { name: 'Node label', exact: true }).fill('How does water availability change urban cooling?');
      await page.getByRole('button', { name: 'Add node', exact: true }).click();
      await page.getByRole('button', { name: 'Find related evidence', exact: true }).click();
      const candidates = page.getByRole('dialog', { name: 'Search candidates', exact: true });
      await candidates.waitFor();
      const researchGlass = await checkGlass(page, '.map-candidates-dialog');
      await page.screenshot({ path: path.join(output, `candidates-list-${theme}-${width}.png`) });
      await candidates.locator('.map-candidate-item').first().click();
      const detail = candidates.locator('.map-candidates-detail');
      assert.equal(await detail.evaluate(el => getComputedStyle(el).backdropFilter), 'none');
      assert.equal(parse(await detail.evaluate(el => getComputedStyle(el).backgroundColor))[3] ?? 1, 1);
      const keep = candidates.getByRole('button', { name: 'Keep as evidence', exact: true });
      const box = await keep.boundingBox();
      assert.ok(box.y + box.height <= (await page.viewportSize()).height, 'Capture action is visible');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: path.join(output, `candidate-preview-${theme}-${width}.png`) });
      const cdp = await context.newCDPSession(page);
      for (const feature of ['prefers-reduced-transparency', 'prefers-contrast', 'forced-colors']) {
        const value = feature === 'prefers-reduced-transparency' ? 'reduce' : feature === 'prefers-contrast' ? 'more' : 'active';
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: feature, value }] });
        assert.equal(await page.evaluate(({ feature, value }) => matchMedia(`(${feature}: ${value})`).matches, { feature, value }), true);
        // The panel settles opaque a frame later (reduced motion still runs a 10µs transition).
        await page.waitForFunction(() => /^rgb\(/.test(getComputedStyle(document.querySelector('.map-candidates-dialog')).backgroundColor), null, { timeout: 3000 }).catch(() => {});
        assert.equal(await candidates.evaluate(el => getComputedStyle(el).backdropFilter), 'none');
        assert.equal(parse(await candidates.evaluate(el => getComputedStyle(el).backgroundColor))[3] ?? 1, 1);
      }
      await cdp.send('Emulation.setEmulatedMedia', { features: [] });
      await keep.click();
      await candidates.waitFor({ state: 'hidden' });
      await page.locator('#map-save').click();
      await page.locator('#map-status').filter({ hasText: 'saved privately' }).waitFor();
      await page.screenshot({ path: path.join(output, `map-${theme}-${width}.png`) });
      assert.deepEqual(errors, []);
      results.push({ theme, width, loginGlass, libraryGlass, researchGlass, fallbacks: ['reduced-transparency', 'higher-contrast', 'forced-colors'], sourceCapture: 'passed' });
      console.log(`${theme} ${width}px PASS: glass login/error/retry/signup, surface contrast, solid reading, capture/save and accessibility fallbacks`);
    } finally { await context.close(); }
  }
  assert.equal(app.piService.usage.records().length, 0);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(results, null, 2));
} finally {
  await browser?.close(); app.piService.invalidate(); app.server.closeAllConnections();
  await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true });
}
