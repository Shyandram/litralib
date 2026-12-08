// Browser check: things arrive from where they live and leave the way they came (public/workspace-motion.js).
// The details slide in from the right edge and back out; About this paper (like the reader and the graph) moves
// in leftwards and leaves to the right; the list fades back. Leaving never delays the app: the real element hides
// at once and an inert copy plays the exit. With reduced motion nothing moves. Every animation the page starts is
// recorded, so the check does not depend on timing.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-motion-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'motion-password' });
let browser;
// Records element.animate(): which element, and the transform it starts and ends at.
const recordAnimations = () => {
  window.__motion = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (frames, options) {
    const list = Array.isArray(frames) ? frames : [];
    const name = this.id || (this.className && String(this.className).split(' ')[0]) || this.tagName;
    const at = (frame) => frame?.translate ?? frame?.scale ?? frame?.transform ?? '';
    window.__motion.push({ name, from: at(list[0]), to: at(list.at(-1)), ghost: this.classList.contains('motion-ghost') });
    return animate.call(this, frames, options);
  };
};
try {
  const paper = await app.store.create({ title: 'Motion fixture paper', authors: 'Fixture', year: '2024', abstract: 'A paper to open and close.' });
  await app.store.persist();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const errors = [];
  for (const [width, motion] of [[1440, 'no-preference'], [390, 'no-preference'], [1440, 'reduce']]) {
    const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: motion });
    assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'motion-password' } })).status(), 200);
    await context.addInitScript(recordAnimations);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(15000);
    const moves = async () => { const list = await page.evaluate(() => window.__motion.splice(0)); return list; };
    const details = page.locator('#detail-panel'), about = page.locator('#about-host'), list = page.locator('#library-list-view');
    await page.goto(origin + '/');
    await page.locator('.paper-card', { hasText: 'Motion fixture paper' }).waitFor();
    await moves();

    // The details slide in from the right edge.
    await page.locator('.paper-card', { hasText: 'Motion fixture paper' }).locator('a.paper-card-title-button').click();
    await details.getByRole('button', { name: 'About this paper' }).waitFor();
    await page.waitForTimeout(80);
    let seen = await moves();
    if (motion === 'reduce') assert.equal(seen.length, 0, `reduced motion: nothing moves (${JSON.stringify(seen)})`);
    else assert.ok(seen.some((item) => item.name === 'detail-panel' && item.from === '100% 0' && item.to === 'none'), `${width}: details slide in from the right ${JSON.stringify(seen)}`);

    // About this paper moves in leftwards...
    await details.getByRole('button', { name: 'About this paper' }).click();
    await about.getByRole('heading', { level: 2 }).waitFor();
    seen = await moves();
    if (motion === 'reduce') assert.equal(seen.length, 0);
    else assert.ok(seen.some((item) => item.name === 'about-host' && /^min\(14vw/.test(item.from)), `${width}: About moves in leftwards ${JSON.stringify(seen)}`);

    // ...and leaves to the right, while the list is back at once and fades in.
    await about.getByRole('button', { name: 'Close' }).click();
    assert.equal(await about.isVisible(), false, 'the real view hides at once');
    // The leaving copy is invisible to the page: no second .paper-about, no second id, nothing a locator finds.
    assert.deepEqual(await page.evaluate(() => ({ about: document.querySelectorAll('.paper-about').length, ids: document.querySelectorAll('[id="about-host"]').length })), { about: motion === 'reduce' ? 0 : 0, ids: 1 }, 'the copy is not part of the page');
    if (motion !== 'reduce') assert.equal(await page.evaluate(() => { const node = document.querySelector('.motion-ghost'); return node && node.inert && node.getAttribute('aria-hidden') === 'true'; }), true, 'an inert, hidden copy plays the exit');
    await list.waitFor();
    seen = await moves();
    if (motion === 'reduce') {
      assert.equal(seen.length, 0);
      assert.equal(await page.locator('.motion-ghost').count(), 0);
    } else {
      assert.ok(seen.some((item) => item.ghost && item.to === '100% 0'), `${width}: About leaves to the right ${JSON.stringify(seen)}`);
      assert.ok(seen.some((item) => item.name === 'library-list-view' && item.from === 'none'), `${width}: the list fades back`);
      // The leaving copy is inert, unnamed and gone soon after.
      const ghost = await page.evaluate(() => { const node = document.querySelector('.motion-ghost'); return node && { inert: node.inert, hidden: node.getAttribute('aria-hidden'), ids: node.querySelectorAll('[id]').length }; });
      if (ghost) assert.deepEqual(ghost, { inert: true, hidden: 'true', ids: 0 });
      await page.waitForFunction(() => !document.querySelector('.motion-ghost'), null, { timeout: 2000 });
    }

    // Closing the details: they slide back out to the right; the real panel is hidden at once.
    await details.locator('.detail-title-button').focus();
    await page.keyboard.press('Escape');
    assert.equal(await details.isVisible(), false);
    seen = await moves();
    if (motion === 'reduce') assert.equal(seen.length, 0);
    else assert.ok(seen.some((item) => item.ghost && item.to === '100% 0'), `${width}: details slide out to the right ${JSON.stringify(seen)}`);
    await page.waitForFunction(() => !document.querySelector('.motion-ghost'), null, { timeout: 2000 });

    // Dialogs grow in over a fading backdrop and shrink away when they close, Esc included.
    const settings = page.locator('#settings-dialog');
    if (width < 500) await page.locator('#mobile-library-toggle').click();
    await moves();
    await page.locator('#settings-button').click();
    await settings.waitFor();
    const opening = await settings.evaluate((node) => node.getAnimations().map((item) => item.animationName));
    if (motion === 'reduce') assert.deepEqual(opening, []);
    else assert.ok(opening.includes('motion-grow'), `${width}: the dialog grows in ${JSON.stringify(opening)}`);
    await moves();
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'hidden' });
    await page.waitForTimeout(60);
    seen = await moves();
    if (motion === 'reduce') assert.equal(seen.length, 0);
    else assert.ok(seen.some((item) => item.ghost && /^0?\.97$/.test(item.to)), `${width}: the dialog shrinks away ${JSON.stringify(seen)}`);
    await page.waitForFunction(() => !document.querySelector('.motion-ghost'), null, { timeout: 2000 });

    if (width < 500) {
      // Phones: the library navigation is a sheet from the left edge, and goes back to it.
      const navigationOpen = () => page.locator('#app').evaluate((node) => node.classList.contains('mobile-navigation-open'));
      if (!(await navigationOpen())) { await page.locator('#mobile-library-toggle').click(); await moves(); }
      await page.locator('#mobile-library-toggle').click();
      assert.equal(await navigationOpen(), false);
      seen = await moves();
      if (motion !== 'reduce') assert.ok(seen.some((item) => item.ghost && item.to === '-100% 0'), `navigation goes back to the left ${JSON.stringify(seen)}`);
      await page.locator('#mobile-library-toggle').click();
      seen = await moves();
      if (motion !== 'reduce') assert.ok(seen.some((item) => item.from === '-100% 0'), `navigation comes in from the left ${JSON.stringify(seen)}`);
      await page.locator('#mobile-library-toggle').click();
    } else {
      // The library sidebar slides away to the left and back.
      await moves();
      await page.locator('#sidebar-toggle').click();
      seen = await moves();
      if (motion !== 'reduce') assert.ok(seen.some((item) => item.ghost && item.to === '-100% 0'), `sidebar leaves to the left ${JSON.stringify(seen)}`);
      await page.locator('#sidebar-toggle').click();
      seen = await moves();
      if (motion !== 'reduce') assert.ok(seen.some((item) => item.name === 'library-sidebar' && item.from === '-100% 0'), `sidebar comes back from the left ${JSON.stringify(seen)}`);
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('MOTION BROWSER PASSED');
} finally {
  await browser?.close();
  await new Promise((resolve) => app.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}
