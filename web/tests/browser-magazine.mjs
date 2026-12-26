// The magazine reader with a seeded issue: a 2,000-word article, a 12-column table and a very tall figure, read at
// 360, 768 and 1440 wide in the smallest and largest text; resuming across devices; keyboard only; speed.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { makeIndex, makeIssue } from './fixtures/magazine-issue.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

// `node tests/browser-magazine.mjs layout`, `reader` or `index` runs one part, so the parts can run side by side.
const only = process.argv[2] ?? '', runs = (part) => !only || only === part;
const PASSWORD = 'magazine-member-password', SHOTS = process.env.MAGAZINE_SHOTS || '';
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-magazine-browser-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'magazine-browser-password' });
let browser;

// Numbered words make a lost, repeated or reordered line visible.
let counter = 0;
const words = (count) => Array.from({ length: count }, () => `word${String(++counter).padStart(4, '0')}`).join(' ') + '.';
const text = (id, count) => ({ id, type: 'text', origin: 'ai', content: [{ text: words(count) }, { ref: 'R3' }], evidence: [{ kind: 'quote', ref: 'R3', basis: 'fulltext', page: 2, quote: 'Tidepool keeps a fixed memory of 64 frames during sampling' }] });
function seededIssue(tall) {
  const issue = makeIssue();
  const feature = issue.sections.find((item) => item.id === 'generation-feature');
  feature.title = 'Memory <img src=x onerror=alert(1)> in Video';
  feature.blocks.push(...Array.from({ length: 12 }, (_, n) => text(`long-${n + 1}`, 120)),
    { id: 'long-heading', type: 'heading', origin: 'ai', content: [{ text: 'Comparison' }], evidence: [] }, text('long-13', 560),
    { id: 'wide-table', type: 'table', origin: 'ai', caption: 'Twelve columns of reported settings', columns: Array.from({ length: 12 }, (_, n) => `Setting ${n + 1}`), evidence: [],
      rows: Array.from({ length: 30 }, (_, r) => Array.from({ length: 12 }, (_, c) => ({ content: [{ text: `cell ${r + 1}.${c + 1}` }], evidence: [] }))) },
    { id: 'tall-figure', type: 'figure', origin: 'ai', figure: 'F2', evidence: [] }, text('long-14', 60));
  issue.figures.F2 = { ...issue.figures.F1, ref: 'R4', label: 'Figure 2', caption: 'A very tall invented figure with a caption that goes on for a while, naming each of the panels from top to bottom.', sha256: crypto.createHash('sha256').update(tall).digest('hex'), width: 800, height: 2400, cropped: false };
  issue.refs.R4.authors = Array.from({ length: 8 }, (_, n) => `Invented Author ${n + 1}`);
  return issue;
}

// The fixture's eight papers and 2,000 more.
function largeIndex(options) {
  const index = makeIndex(options), more = Array.from({ length: 2000 }, (_, n) => ({ ...index.papers[1], title: `Listed Paper ${n + 1}`, authors: ['Nadia Farouk'], url: `https://papers.example/listed-${n + 1}`, topicId: ['generation', 'restoration', 'enhancement'][n % 3] }));
  index.papers.push(...more);
  index.sources[0].found += more.length;
  return index;
}

const place = (page) => page.evaluate(() => decodeURIComponent(location.hash.slice(1)));
const status = (page) => page.locator('.mag-status').textContent();
// Two frames: the reader lays out in the first and has painted by the second.
const settle = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const noSideways = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the page does not scroll sideways');
const setText = async (page, step) => {
  await page.getByRole('button', { name: 'Text and layout' }).click();
  await page.getByLabel('Text size').fill(String(step));
  await page.keyboard.press('Escape');
  await settle(page);
};
// Every piece of text on this page, checked to lie whole inside the page; returns what was seen.
const readPage = (page) => page.evaluate(() => {
  const frame = document.querySelector('.mag-viewport').getBoundingClientRect(), seen = [], cut = [];
  const walker = document.createTreeWalker(document.querySelector('.mag-viewport article'), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement.closest('.mag-table-box')) continue;
    for (const match of node.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length);
      for (const rect of range.getClientRects()) {
        if (!rect.width || rect.right <= frame.left + 1 || rect.left >= frame.right - 1) continue;
        if (rect.left < frame.left - 1 || rect.right > frame.right + 1 || rect.top < frame.top - 1 || rect.bottom > frame.bottom + 1) cut.push(match[0]);
        seen.push(match[0]);
        break;
      }
    }
  }
  return { seen, cut, hash: decodeURIComponent(location.hash.slice(1)) };
});

try {
  for (const username of ['mei', 'jun', 'kai']) await app.settingsStore.createAccount({ username, displayName: username, role: 'user', password: PASSWORD });
  await app.store.create({ title: 'Tidepool: Memory for Long Video Generation', arxiv: '2611.00002' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const signIn = async (context, username) => {
    const page = await context.newPage();
    page.failures = [];
    page.on('pageerror', (error) => page.failures.push(error.message));
    page.on('dialog', (dialog) => { page.failures.push(`dialog: ${dialog.message()}`); void dialog.dismiss(); });
    const answer = await context.request.post(`${origin}/api/session`, { headers: { Origin: origin }, data: { username, password: PASSWORD } });
    assert.equal(answer.status(), 200);
    return page;
  };
  // Through a blank page, so that a route that differs only after the # is still a new visit.
  const open = async (page, route = '/magazine/2026-12') => { await page.goto('about:blank'); await page.goto(origin + route); await page.locator('.mag-viewport article').waitFor(); await settle(page); };

  { // Before anything is published.
    const context = await browser.newContext();
    const page = await signIn(context, 'kai');
    await page.goto(`${origin}/magazine`);
    await page.getByText('No issue has been published yet').waitFor();
    await context.close();
  }
  const painter = await browser.newPage();
  const tall = Buffer.from(await painter.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 800; canvas.height = 2400; const pen = canvas.getContext('2d'); pen.fillStyle = '#789'; pen.fillRect(0, 0, 800, 2400); pen.fillStyle = '#fff'; pen.fillRect(100, 100, 600, 2200); return canvas.toDataURL('image/jpeg').split(',')[1]; }), 'base64');
  await painter.close();
  const issue = seededIssue(tall), { FIGURE_JPEG, FIGURE_SHA } = await import('./fixtures/magazine-issue.mjs');
  await app.magazine.saveDraft(issue, largeIndex(), new Map([[FIGURE_SHA, FIGURE_JPEG], [issue.figures.F2.sha256, tall]]));
  await app.magazine.publish('2026-12', { approvedBy: 'Editor' });

  if (runs('layout')) for (const [width, height] of [[360, 640], [768, 1024], [1440, 900]]) for (const step of [0, 4]) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: width === 768 ? 'dark' : 'light' });
    const page = await signIn(context, 'mei'), at = `${width}px, text ${step}`;
    await open(page, '/magazine/2026-12#cover');
    await setText(page, step);
    await noSideways(page);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.mag-viewport article')).fontSize), ['15px', '', '', '', '24px'][step]);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `cover-${width}-${step}.png`) });
    await open(page, '/magazine/2026-12#generation-feature');
    assert.match(await page.locator('.mag-viewport h1').textContent(), /<img src=x onerror=alert\(1\)>/);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `article-${width}-${step}.png`) });
    // Turn through the whole article with the button and compare what was shown with what was written.
    const shown = [];
    let pages = 0, tableSeen = false;
    for (;;) {
      const { seen, cut, hash } = await readPage(page);
      if (!hash.startsWith('generation-feature')) break;
      assert.deepEqual(cut, [], `${at}: nothing is cut at a page edge (page ${pages + 1})`);
      shown.push(...seen);
      pages++;
      const table = await page.evaluate(() => {
        const frame = document.querySelector('.mag-viewport').getBoundingClientRect(), box = document.querySelector('#wide-table .mag-table-box'), rect = box.getBoundingClientRect(), image = document.querySelector('#tall-figure img').getBoundingClientRect();
        return { here: rect.left >= frame.left - 1 && rect.right <= frame.right + 1, scrolls: box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight, fits: rect.top >= frame.top - 1 && rect.bottom <= frame.bottom + 1, imageHere: image.left >= frame.left - 1 && image.left < frame.right, imageFits: image.top >= frame.top - 1 && image.bottom <= frame.bottom + 1 && image.right <= frame.right + 1 && image.height > 80 };
      });
      if (table.here) { tableSeen = true; assert.ok(table.scrolls && table.fits, `${at}: the wide table scrolls inside its own box`); if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `table-${width}-${step}.png`) }); }
      if (table.imageHere) { assert.ok(table.imageFits, `${at}: the tall figure fits the page`); if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `figure-${width}-${step}.png`) }); }
      await noSideways(page);
      await page.getByRole('button', { name: 'Next page' }).click();
      await settle(page);
      assert.ok(pages < 200);
    }
    const numbered = shown.filter((item) => /^word\d{4}/.test(item)).map((item) => item.slice(0, 8));
    const missing = Array.from({ length: 2060 }, (_, n) => `word${String(n + 1).padStart(4, '0')}`).filter((item) => !numbered.includes(item));
    assert.deepEqual([missing, numbered.length], [[], 2060], `${at}: every word is shown once`);
    assert.deepEqual(numbered, [...numbered].sort(), `${at}: in order`);
    assert.ok(tableSeen);
    assert.deepEqual(page.failures, [], at);
    await context.close();
    console.log(`${at} PASS: ${pages} pages, every word whole, once and in order`);
  }

  if (runs('reader')) { // The place survives a larger text, a turned phone, a reload and another device.
    const context = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const page = await signIn(context, 'jun');
    await open(page, '/magazine/2026-12#generation-feature');
    await setText(page, 1);
    for (let n = 0; n < 6; n++) await page.keyboard.press('ArrowRight');
    await settle(page);
    const kept = await place(page);
    assert.match(kept, /^generation-feature\/long-/);
    const visible = () => page.evaluate((id) => { const frame = document.querySelector('.mag-viewport').getBoundingClientRect(); return [...document.getElementById(id).getClientRects()].some((rect) => rect.left >= frame.left - 1 && rect.left < frame.right && rect.bottom > frame.top && rect.top < frame.bottom); }, kept.split('/')[1]);
    await setText(page, 4);
    assert.equal(await place(page), kept, 'after larger text'); assert.ok(await visible());
    await page.setViewportSize({ width: 780, height: 390 }); await settle(page); await settle(page);
    assert.equal(await place(page), kept, 'after turning the phone'); assert.ok(await visible());
    await page.reload(); await page.locator('.mag-viewport article').waitFor(); await settle(page);
    assert.equal(await place(page), kept, 'after a reload'); assert.ok(await visible());
    await page.waitForFunction(async () => Object.keys((await (await fetch('/api/magazine')).json()).data.progress.positions).length === 1);
    const other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const second = await signIn(other, 'jun');
    await open(second, '/magazine');
    await second.waitForURL(/\/magazine\/2026-12/);
    assert.equal(await place(second), kept, 'on another device');
    assert.equal(await second.evaluate(() => getComputedStyle(document.querySelector('.mag-viewport article')).fontSize), '24px', 'with the same text size');
    await other.close();

    // Offline for a moment: the place is kept here and sent on the next visit.
    await page.route('**/api/magazine/progress', (route) => route.abort());
    for (let n = 0; n < 6; n++) await page.keyboard.press('ArrowRight');
    await settle(page);
    const offline = await place(page);
    assert.notEqual(offline, kept);
    await page.waitForTimeout(1000);
    await page.unroute('**/api/magazine/progress');
    await open(page, '/magazine/2026-12');
    assert.equal(await place(page), offline);
    await page.waitForFunction(async (block) => (await (await fetch('/api/magazine')).json()).data.progress.positions['2026-12'].blockId === block, offline.split('/')[1]);

    // Another device reads on; reloading this tab goes to the newer place, although its address still has the old one.
    const account = app.settingsStore.accountByUsername('jun').id;
    await page.waitForTimeout(20);
    await app.magazine.saveProgress(account, { issue: '2026-12', sectionId: 'enhancement-feature', blockId: 'enh-1', at: new Date().toISOString() });
    await page.reload(); await page.locator('.mag-viewport article').waitFor(); await settle(page);
    assert.match(await place(page), /^enhancement-feature/, 'the newer place wins over this tab\'s own address');
    // A link from someone else still opens what it names.
    await open(page, '/magazine/2026-12#restoration-feature/res-1');
    assert.match(await place(page), /^restoration-feature/);
    await open(page, '/magazine/2026-12#%E0%A4%A');
    assert.equal(await page.locator('.mag-viewport article').count(), 1, 'a broken address still opens the issue');

    await open(page, '/magazine/2026-12#generation-feature/removed-block');
    assert.match(await status(page), /^1 \//, 'a removed paragraph opens its article');
    assert.match(await place(page), /^generation-feature/);
    await open(page, '/magazine/2026-12#removed-article/removed-block');
    assert.equal(await place(page), 'cover');
    assert.deepEqual(page.failures.filter((item) => !/fetch/i.test(item)), []);
    await context.close();
    console.log('Resume PASS: text size, rotation, reload, second device, offline and removed blocks');
  }

  if (runs('reader')) { // Keyboard only, from the cover to the last page.
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await signIn(context, 'kai');
    await open(page, '/magazine/2026-12');
    assert.equal(await place(page), 'cover');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Switch to scrolling');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Contents');
    await page.keyboard.press('Enter');
    const contents = page.getByRole('dialog', { name: 'Contents' });
    await contents.waitFor();
    const before = await place(page);
    await page.keyboard.press('ArrowRight');
    assert.equal(await place(page), before, 'no page turns while a panel is open');
    await page.keyboard.press('Escape');
    await contents.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Contents', 'focus returns');
    // Previous from the first page stays; Space, PageDown and Right all move on; Shift+Space goes back.
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('ArrowLeft');
    assert.equal(await place(page), 'cover');
    await page.keyboard.press('Space'); await settle(page);
    assert.match(await place(page), /^editorial/);
    await page.keyboard.press('PageDown'); await settle(page);
    assert.match(await place(page), /^overview/);
    await page.keyboard.press('Shift+Space'); await settle(page);
    assert.match(await place(page), /^editorial/);
    // A citation: opened, read, closed, and focus is back on it.
    await open(page, '/magazine/2026-12#restoration-feature');
    const cite = page.locator('#res-1 .mag-cite');
    await cite.focus();
    await page.keyboard.press('Enter');
    const card = page.getByRole('dialog', { name: /Harbor: Selective Restoration/ });
    await card.waitFor();
    assert.match(await card.textContent(), /Ines Halvorsen, Tomas Reyes/);
    assert.match(await card.textContent(), /Harbor restores images at 31\.4 dB on the held-out set/);
    assert.match(await card.textContent(), /page 2/);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'citation.png') });
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'hidden' });
    assert.equal(await cite.evaluate((node) => node === document.activeElement), true);
    // A paper in the library is linked; another can be added.
    await page.locator('#res-1 .mag-cite').click();
    await card.getByRole('button', { name: 'Add to library' }).click();
    await card.getByRole('link', { name: 'In the library' }).waitFor();
    assert.ok(app.store.findDuplicate({ title: 'Harbor: Selective Restoration under Uncertainty' }));
    await page.keyboard.press('Escape');
    // To the end of the issue.
    await page.evaluate(() => document.activeElement.blur());
    let last = '', turns = 0;
    for (; turns < 200; turns++) { const now = `${await place(page)} ${await status(page)}`; if (now === last) break; last = now; await page.keyboard.press('ArrowRight'); await settle(page); }
    assert.match(last, /^references/); assert.match(last, /Issue 100%$/);
    // A table that fits does not hold the keys.
    await open(page, '/magazine/2026-12#restoration-feature');
    await page.locator('#res-table .mag-table-box').click(); await page.keyboard.press('ArrowRight'); await settle(page);
    assert.match(await place(page), /^restoration-routing/);
    // Selected text is being read or copied, not turned away.
    await open(page, '/magazine/2026-12#generation-feature');
    const start = await status(page);
    await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('#gen-1')));
    await page.keyboard.press('ArrowRight');
    assert.equal(await status(page), start);
    await page.evaluate(() => getSelection().removeAllRanges());
    // Tabbing to a citation on a later page turns to that page, exactly.
    await page.locator('#long-13 .mag-cite').focus(); await settle(page);
    assert.deepEqual((await readPage(page)).cut, []);
    assert.equal(await page.locator('#long-13 .mag-cite').evaluate((node) => { const frame = document.querySelector('.mag-viewport').getBoundingClientRect(), rect = node.getBoundingClientRect(); return rect.left >= frame.left && rect.right <= frame.right; }), true);
    // Contents goes to an article; the address of a page can be opened by someone else.
    await page.getByRole('button', { name: 'Contents' }).click();
    await contents.getByRole('link', { name: 'Night Capture, Measured' }).click(); await settle(page);
    assert.match(await place(page), /^enhancement-feature/);
    await page.goBack(); await settle(page);
    assert.match(await place(page), /^generation-feature/);
    // Scrolling mode shows the article as one page, with nothing in columns.
    await page.locator('.mag-mode-switch').focus(); await page.keyboard.press('Enter'); await settle(page);
    assert.equal(await page.locator('.mag-viewport').evaluate((node) => node.scrollHeight > node.clientHeight * 2 && node.scrollWidth <= node.clientWidth), true);
    const placeBefore = await place(page);
    await page.locator('#long-10').scrollIntoViewIfNeeded(); await settle(page); await settle(page);
    assert.notEqual(await place(page), placeBefore);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'scroll.png') });
    await noSideways(page);
    assert.deepEqual(page.failures, []);
    await context.close();
    console.log('Keyboard PASS: every control, panel and page without a pointer; scrolling mode');
  }

  if (runs('reader')) { // A swipe turns the page; a withdrawn figure keeps its caption and paper link.
    const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
    const page = await signIn(context, 'kai');
    await open(page, '/magazine/2026-12#generation-feature');
    await page.getByRole('button', { name: 'Text and layout' }).click();
    await page.getByLabel('Pages', { exact: true }).check(); await page.keyboard.press('Escape'); await settle(page);
    const swipe = async (from, to, y = 400) => {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from, y }] });
      for (let n = 1; n <= 5; n++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from + ((to - from) * n) / 5, y: y + n }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await settle(page);
    };
    assert.match(await status(page), /^1 \//);
    await swipe(330, 60); assert.match(await status(page), /^2 \//);
    await swipe(60, 330); assert.match(await status(page), /^1 \//);
    await app.magazine.withdrawFigure('2026-12', FIGURE_SHA, 'Rights');
    await open(page, '/magazine/2026-12#restoration-feature');
    const figure = page.locator('#res-figure');
    assert.equal(await figure.locator('img').count(), 0);
    assert.match(await figure.textContent(), /not shown here.*An invented gradient\./s);
    await open(page, '/magazine/2026-12#cover');
    assert.match(await page.locator('.mag-viewport article').textContent(), /Figure withdrawn: Rights/);
    assert.deepEqual(page.failures, []);
    await context.close();
    console.log('Touch PASS: swipe both ways; withdrawn figure explained');
  }

  if (runs('reader')) { // Speed on a slow phone: a processor four times slower, the 2,000-word article, middle of five after a warm-up.
    const context = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const page = await signIn(context, 'mei');
    await open(page, '/magazine/2026-12#generation-feature');
    await setText(page, 2);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const middle = (times) => times.slice(1).sort((a, b) => a - b)[2];
    const timed = (act) => page.evaluate(async (kind) => {
      const status = document.querySelector('.mag-status'), was = status.textContent, article = document.querySelector('.mag-viewport article'), size = getComputedStyle(article).fontSize;
      const began = performance.now();
      if (kind === 'turn') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      else { const input = document.querySelector('.mag-aa input[type=range]'); input.value = input.value === '2' ? '3' : '2'; input.dispatchEvent(new Event('input', { bubbles: true })); }
      while (status.textContent === was || (kind === 'font' && getComputedStyle(article).fontSize === size)) await new Promise(requestAnimationFrame);
      await new Promise((done) => requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = done; channel.port2.postMessage(0); }));
      return performance.now() - began;
    }, act);
    const turns = [], fonts = [];
    for (let n = 0; n < 6; n++) turns.push(await timed('turn'));
    await page.getByRole('button', { name: 'Text and layout' }).click();
    for (let n = 0; n < 6; n++) fonts.push(await timed('font'));
    console.log(`Speed at a quarter of the processor: page turn ${middle(turns).toFixed(0)} ms, text size ${middle(fonts).toFixed(0)} ms`);
    assert.ok(middle(turns) <= 100, `page turn ${turns}`);
    assert.ok(middle(fonts) <= 500, `text size ${fonts}`);
    await context.close();
  }
  if (runs('layout')) { // On a phone a table reads downwards only, a chart keeps room for its bars, and names end cleanly.
    const context = await browser.newContext({ viewport: { width: 360, height: 740 } }), page = await signIn(context, 'mei');
    for (const step of [0, 4]) {
      await open(page, '/magazine/2026-12#generation-feature'); await setText(page, step);
      const table = await page.evaluate(() => { const box = document.querySelector('#wide-table .mag-table-box'), cell = box.querySelector('td'); return { sideways: box.scrollWidth > box.clientWidth, label: getComputedStyle(cell, '::before').content, roles: ['[role=table]', '[role=row]', '[role=columnheader]', '[role=rowheader]', '[role=cell]'].every((role) => box.querySelector(role)) }; });
      assert.deepEqual(table, { sideways: false, label: '"Setting 2: "', roles: true }, `phone table, text ${step}`);
    }
    await setText(page, 1);
    const said = [];
    let charts = 0;
    for (const section of issue.sections) {
      await open(page, `/magazine/2026-12#${section.id}`);
      said.push(await page.locator('.mag-viewport article').textContent());
      for (const share of await page.evaluate(() => [...document.querySelectorAll('.mag-chart')].map((chart) => Math.max(...[...chart.querySelectorAll('dd')].map((bar) => parseFloat(getComputedStyle(bar, '::before').width))) / chart.clientWidth))) { charts++; assert.ok(share > 0.45, `the longest bar fills ${share} of a phone page`); }
    }
    assert.ok(charts > 0);
    assert.match(said.join(' '), /Invented Author 1 et al\. /);
    assert.match(said.join(' '), /Read as arXiv 2611\.00002v1/, 'the reference list names the version that was read');
    assert.equal(await page.getByRole('link', { name: 'arXiv 2611.00002v1' }).first().getAttribute('href'), issue.refs.R3.sourceUrl);
    await open(page, '/magazine/2026-12#cover');
    assert.match(await page.locator('.mag-viewport article').textContent(), /Papers posted on arXiv or published by a venue from November 1, 2026 to November 30, 2026/);
    assert.doesNotMatch(said.join(' '), /al\.\.|Preprint · Preprint|Journal · Journal/);
    await context.close();
    console.log('Phone tables and charts PASS');
  }

  if (runs('layout')) { // The longest cover the format allows, in the largest text.
    const long = structuredClone(issue);
    long.id = '2027-01'; long.window = { from: '2026-11-30T16:00:00.000Z', to: '2026-12-31T16:00:00.000Z' }; long.coverDate = '2027-01-01';
    long.cover.title = 'A title of many separate words about what should be restored '.repeat(5).slice(0, 299).trim(); long.cover.claim = 'A claim that goes on in the same way for as long as it may '.repeat(7).slice(0, 399).trim();
    await app.magazine.saveDraft(long, largeIndex({ id: '2027-01' }), new Map([[FIGURE_SHA, FIGURE_JPEG], [issue.figures.F2.sha256, tall]]));
    await app.magazine.publish('2027-01', { approvedBy: 'Editor' });
    for (const [width, height] of [[360, 640], [1440, 900]]) {
      const context = await browser.newContext({ viewport: { width, height } }), page = await signIn(context, 'mei'), shown = [];
      await open(page, '/magazine/2027-01#cover'); await setText(page, 4);
      for (let n = 0; n < 20; n++) { const { seen, cut, hash } = await readPage(page); if (hash !== 'cover') break; assert.deepEqual(cut, [], `long cover at ${width}px`); shown.push(...seen); await page.getByRole('button', { name: 'Next page' }).click(); await settle(page); }
      const text = shown.join(' ');
      assert.ok(text.includes(long.cover.title) && text.includes(long.cover.claim), `long cover at ${width}px is shown whole`);
      await context.close();
    }
    console.log('Long cover PASS');
  }

  if (runs('index')) for (const width of [1440, 360]) { // The Complete Index, and the way between Weekly and Magazine.
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await signIn(context, 'mei');
    await page.goto(`${origin}/weekly`);
    const onWeekly = page.getByRole('navigation', { name: 'Publications' });
    assert.deepEqual(await onWeekly.getByRole('link').allTextContents(), ['Weekly', 'Magazine']);
    assert.equal(await onWeekly.getByRole('link', { name: 'Weekly' }).getAttribute('aria-current'), 'page');
    await noSideways(page);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `weekly-${width}.png`) });
    await onWeekly.getByRole('link', { name: 'Magazine' }).click();
    await page.locator('.mag-viewport article').waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'Publications' }).count(), 0, 'the top bar has Contents and Aa only');
    await page.getByRole('button', { name: 'Contents' }).click();
    const panel = page.getByRole('dialog', { name: 'Contents' });
    assert.equal(await panel.getByRole('navigation', { name: 'Publications' }).getByRole('link', { name: 'Weekly' }).getAttribute('href'), '/weekly');
    if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, `contents-${width}.png`) }); }
    await panel.getByRole('link', { name: 'Complete Index' }).click();
    await page.getByRole('heading', { level: 1, name: 'Complete Index' }).waitFor();
    await page.getByText('2,008 papers').waitFor();
    assert.deepEqual(await page.locator('.mag-index-sources dt').allTextContents(), ['arXiv', 'OpenAlex', 'OpenReview']);
    assert.match(await page.locator('.mag-index-sources').textContent(), /Complete.*Partial.*One page failed\..*Not queried.*Needs an account\./s);
    assert.equal(await page.locator('.mag-index-row').count(), 200);
    const headings = await page.locator('.mag-index h2, .mag-index h3').allTextContents();
    assert.deepEqual(headings.slice(0, 2), ['Generation', 'Preprint'], 'by topic in the order of the issue, then by source type');
    await page.getByRole('button', { name: 'Show more' }).click();
    assert.equal(await page.locator('.mag-index-row').count(), 400);
    await noSideways(page);
    const search = page.getByRole('searchbox', { name: 'Search this list' });
    await search.fill('listed 1999');
    await page.getByText('1 of 2,008 papers').waitFor();
    assert.equal(await page.locator('.mag-index-row').count(), 1);
    await search.fill('adeyemi');
    const retracted = page.locator('.mag-index-row').filter({ hasText: 'Drift' });
    await retracted.getByText('Retracted').waitFor();
    assert.equal(await retracted.getByText('Not verified as peer reviewed').count(), 0);
    await search.fill('lantern');
    await page.locator('.mag-index-row').filter({ hasText: 'Lantern' }).getByText('Not verified as peer reviewed').waitFor();
    await search.fill('nothing has these words');
    await page.getByText('No paper has all of these words.').waitFor();
    await search.fill('');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `index-${width}.png`) });
    await page.getByRole('link', { name: 'Back to the issue' }).click();
    await page.locator('.mag-viewport article').waitFor();
    assert.deepEqual(page.failures, []);
    await context.close();
    console.log(`${width}px index PASS: grouped, searched, 2,000 papers, source status, Weekly and Magazine linked`);
  }
} finally {
  await browser?.close();
  await app.close();
  await fs.rm(dir, { recursive: true, force: true });
}
