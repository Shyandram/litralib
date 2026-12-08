// Browser check for the reading features: Settings → Reading (answer language and memory), Ask these papers. Later tasks add their own
// sections below (each is a small named function that gets the shared `ctx`). No model is called.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-reading-features-'));
// A canned Pi runner: every answer cites the first passage it was given (E1). No model is ever called.
const runnerCalls = [];
// runnerHold: when set, the runner waits until released (or its job is cancelled), to test a pending answer.
let runnerHold = null;
const runner = async (options) => {
  runnerCalls.push(options);
  if (runnerHold) await new Promise((resolve, reject) => { runnerHold.release = resolve; options.signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }); });
  return { answer: JSON.stringify({ claims: [{ text: 'Both studies tie canopy cooling to water stress.', evidenceIds: ['E1'] }], uncertainties: ['Check more sites.'] }) };
};
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'reading-features-password', piOptions: { runner } });
const HELP = 'Memory shapes your own Ask answers. Shared notes are not affected.';
let browser;

// ---- helpers shared by every section -------------------------------------------------------------------------------
const section = async (name, run) => { await run(); console.log(`ok - ${name}`); };
const signIn = async (ctx, context, username = 'admin', password = 'reading-features-password') => assert.equal((await context.request.post(ctx.origin + '/api/session', { headers: { Origin: ctx.origin }, data: { username, password } })).status(), 200);
const apiJson = async (ctx, context, method, url, data) => {
  const response = await context.request.fetch(ctx.origin + url, { method, headers: { Origin: ctx.origin }, ...(data === undefined ? {} : { data }) });
  return { status: response.status(), body: (await response.json().catch(() => null))?.data ?? null };
};
const openSettingsTab = async (page, category) => {
  if (!await page.locator('#settings-dialog').evaluate((node) => node.open)) {
    if ((page.viewportSize()?.width ?? 1440) < 760) await page.locator('#mobile-library-toggle').click();
    await page.locator('#settings-button').click();
  }
  await page.locator(`[data-settings-category="${category}"]`).click();
  return page.locator(`#settings-dialog [data-settings-panel="${category}"]`);
};
const newPage = async (ctx, context) => {
  const page = await context.newPage();
  page.on('pageerror', (error) => ctx.errors.push(error.message));
  page.setDefaultTimeout(15000);
  return page;
};

// ---- Task 7: Settings → Reading --------------------------------------------------------------------------------------
async function readingSettings(ctx) {
  const desk = await ctx.browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await signIn(ctx, desk);
  const page = await newPage(ctx, desk);
  await page.goto(ctx.origin + '/');
  await page.locator('#settings-button').waitFor();

  await section('Reading panel saves language and it survives reload', async () => {
    const panel = await openSettingsTab(page, 'reading');
    await panel.getByRole('heading', { name: 'Reading' }).waitFor();
    const select = panel.locator('select#reading-language');
    assert.equal(await select.inputValue(), 'en', 'English by default');
    const options = await select.locator('option').evaluateAll((nodes) => nodes.map((node) => [node.value, node.textContent]));
    assert.deepEqual(options.map(([value]) => value), ['en', 'zh-Hant', 'zh-Hans', 'ja', 'ko', 'es', 'fr', 'de']);
    assert.ok(options.some(([, label]) => label === '繁體中文'));
    assert.match(await panel.innerText(), new RegExp(HELP.replace(/\./g, '\\.')));
    const saved = page.waitForResponse((response) => response.url().endsWith('/api/reading-preferences') && response.request().method() === 'PUT');
    await select.selectOption('zh-Hant');
    assert.equal((await saved).status(), 200);
    assert.equal((await apiJson(ctx, desk, 'GET', '/api/reading-preferences')).body.language, 'zh-Hant');
    await page.reload();
    await page.locator('#settings-button').waitFor();
    const again = await openSettingsTab(page, 'reading');
    await again.locator('select#reading-language').waitFor();
    assert.equal(await again.locator('select#reading-language').inputValue(), 'zh-Hant');
    await page.locator('#close-settings').click();
  });

  await section('add, edit and delete memory items', async () => {
    const panel = await openSettingsTab(page, 'reading');
    const list = panel.locator('ul.memory-list');
    const form = panel.locator('form.memory-add');
    await panel.getByText('No memory yet.').waitFor();
    assert.equal(await panel.locator('button.memory-clear').count(), 0, 'nothing to clear yet');
    const input = form.locator('input[name="text"]');
    assert.equal(await input.getAttribute('maxlength'), '300');
    assert.equal((await form.locator('.memory-counter').textContent()).trim(), '0/300');
    await input.fill('Keep answers short');
    assert.equal((await form.locator('.memory-counter').textContent()).trim(), '18/300');
    await form.locator('button[type="submit"]').click();
    await list.locator('li', { hasText: 'Keep answers short' }).waitFor();
    assert.equal(await input.inputValue(), '', 'the field is cleared after adding');
    await input.fill('Focus on the experiments');
    await input.press('Enter');
    await list.locator('li', { hasText: 'Focus on the experiments' }).waitFor();
    assert.equal(await list.locator('li').count(), 2);
    assert.deepEqual((await apiJson(ctx, desk, 'GET', '/api/reading-preferences')).body.memory.map((item) => item.text), ['Keep answers short', 'Focus on the experiments']);

    // Edit inline: Escape cancels, Save keeps the new text (with its own counter).
    const first = list.locator('li').first();
    await first.locator('.memory-edit').click();
    const edit = first.locator('input.memory-edit-input');
    assert.equal(await edit.inputValue(), 'Keep answers short');
    assert.equal((await first.locator('.memory-counter').textContent()).trim(), '18/300');
    await edit.fill('Changed my mind');
    await edit.press('Escape');
    await first.getByText('Keep answers short').waitFor();
    await first.locator('.memory-edit').click();
    await first.locator('input.memory-edit-input').fill('Answer in bullet points');
    await first.getByRole('button', { name: 'Save' }).click();
    await list.locator('li', { hasText: 'Answer in bullet points' }).waitFor();
    assert.equal(await list.locator('li', { hasText: 'Keep answers short' }).count(), 0);
    assert.equal((await apiJson(ctx, desk, 'GET', '/api/reading-preferences')).body.memory[0].text, 'Answer in bullet points');

    // Delete removes one item and leaves the other.
    await list.locator('li', { hasText: 'Answer in bullet points' }).locator('.memory-delete').click();
    await list.locator('li', { hasText: 'Answer in bullet points' }).waitFor({ state: 'detached' });
    assert.equal(await list.locator('li').count(), 1);
    assert.deepEqual((await apiJson(ctx, desk, 'GET', '/api/reading-preferences')).body.memory.map((item) => item.text), ['Focus on the experiments']);

    // Full memory: the 20th item disables Add and says why.
    for (let index = 2; index <= 20; index += 1) assert.equal((await apiJson(ctx, desk, 'POST', '/api/reading-preferences/memory', { text: `Preference ${index}` })).status, 201);
    await page.locator('#close-settings').click();
    const full = await openSettingsTab(page, 'reading');
    await full.getByText(/Memory is full/).waitFor();
    assert.equal(await full.locator('form.memory-add input[name="text"]').isDisabled(), true);
    assert.equal(await full.locator('form.memory-add button[type="submit"]').isDisabled(), true);
    await full.locator('ul.memory-list li').first().locator('.memory-delete').click();
    await full.getByText(/Memory is full/).waitFor({ state: 'detached' });
    assert.equal(await full.locator('form.memory-add input[name="text"]').isDisabled(), false);
    await page.locator('#close-settings').click();
  });

  await section('Clear all asks first', async () => {
    const panel = await openSettingsTab(page, 'reading');
    const list = panel.locator('ul.memory-list');
    await list.locator('li').first().waitFor();
    const before = await list.locator('li').count();
    assert.equal(before, 19);
    // Cancelled: nothing is removed.
    const asked = [];
    page.once('dialog', async (dialog) => { asked.push(dialog.message()); await dialog.dismiss(); });
    await panel.locator('button.memory-clear').click();
    await page.waitForTimeout(300);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /Clear all memory/);
    assert.equal(await list.locator('li').count(), before);
    assert.equal((await apiJson(ctx, desk, 'GET', '/api/reading-preferences')).body.memory.length, before);
    // Accepted: everything goes, the language stays.
    page.once('dialog', async (dialog) => { await dialog.accept(); });
    await panel.locator('button.memory-clear').click();
    await panel.getByText('No memory yet.').waitFor();
    assert.equal(await panel.locator('button.memory-clear').count(), 0);
    const stored = (await apiJson(ctx, desk, 'GET', '/api/reading-preferences')).body;
    assert.deepEqual(stored.memory, []);
    assert.equal(stored.language, 'zh-Hant');
    await page.locator('#close-settings').click();
  });

  await section('another account has its own Reading settings', async () => {
    await app.settingsStore.createAccounts([{ username: 'plain-reader', role: 'user', password: 'plain-reader-password-1' }]);
    const plain = await ctx.browser.newContext({ viewport: { width: 1280, height: 800 } });
    await signIn(ctx, plain, 'plain-reader', 'plain-reader-password-1');
    const plainPage = await newPage(ctx, plain);
    await plainPage.goto(ctx.origin + '/');
    const panel = await openSettingsTab(plainPage, 'reading');
    await panel.locator('select#reading-language').waitFor();
    assert.equal(await panel.locator('select#reading-language').inputValue(), 'en', 'another account has its own language');
    await plain.close();
  });

  await section('panel fits 390px without horizontal scroll', async () => {
    for (let index = 1; index <= 3; index += 1) await apiJson(ctx, desk, 'POST', '/api/reading-preferences/memory', { text: `A long preference ${index} that keeps going: ${'answer in plain words and keep every sentence short, '.repeat(4)}`.slice(0, 300) });
    const phone = await ctx.browser.newContext({ viewport: { width: 390, height: 780 }, reducedMotion: 'reduce' });
    await signIn(ctx, phone);
    const phonePage = await newPage(ctx, phone);
    await phonePage.goto(ctx.origin + '/');
    const panel = await openSettingsTab(phonePage, 'reading');
    await panel.locator('ul.memory-list li').first().waitFor();
    await panel.locator('ul.memory-list li').first().locator('.memory-edit').click();
    await panel.locator('input.memory-edit-input').waitFor();
    const overflow = await phonePage.evaluate(() => {
      const content = document.querySelector('#settings-dialog .settings-category-content');
      const panelNode = document.querySelector('#settings-dialog [data-settings-panel="reading"]');
      const wide = [...panelNode.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > document.documentElement.clientWidth + 1).map((node) => node.className || node.tagName);
      return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, content: content.scrollWidth - content.clientWidth, panel: panelNode.scrollWidth - panelNode.clientWidth, wide };
    });
    assert.deepEqual(overflow, { page: 0, content: 0, panel: 0, wide: [] });
    await phone.close();
  });

  await desk.close();
}

// ---- Task 8: Ask these papers (a tag or the whole library) -----------------------------------------------------------
async function tagAsk(ctx) {
  const tagged = await app.store.create({ title: 'Canopy drought study', abstract: 'A field survey of urban trees.', folders: ['Ecology'] });
  const outside = await app.store.create({ title: 'Untagged canopy study', abstract: 'Canopy cooling collapses under water stress in cities.' });
  tagged.pdf = { storedName: 'canopy.pdf', name: 'canopy.pdf', size: 1 };
  tagged.readerAnnotationsByOwner = { admin: [{ id: '11111111-2222-4333-8444-555555555555', source: 'pdf', fingerprint: 'a'.repeat(32), kind: 'highlight', page: 4, quote: 'Canopy cooling falls when water stress rises.', comment: '', color: 'yellow', rects: [{ x: .1, y: .1, width: .2, height: .02 }], createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }] };
  await app.store.persist();

  const desk = await ctx.browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await signIn(ctx, desk);
  const page = await newPage(ctx, desk);
  await page.goto(ctx.origin + '/');
  const ask = page.locator('button.ask-these-papers');

  await section('selecting a tag shows Ask these papers; panel shows @tag; answer claims link to the reader page', async () => {
    await ask.waitFor();
    assert.equal(await ask.textContent(), 'Ask these papers', 'the whole library offers it too');
    await page.locator('#tag-nav [data-tag-key="public:Ecology"]').click();
    await page.locator('#view-title', { hasText: 'Ecology' }).waitFor();
    await ask.click();
    const panel = page.locator('.tag-ask');
    await panel.waitFor();
    assert.equal(await panel.locator('.tag-ask-scope').textContent(), '@Ecology');
    assert.deepEqual(await panel.locator('.tag-ask-starter').allTextContents(), ['Compare their research gaps', 'Which methods do they share?', 'Where do their results disagree?']);
    await panel.locator('.tag-ask-starter').first().click();
    assert.equal(await panel.locator('textarea').inputValue(), 'Compare their research gaps');
    await panel.locator('textarea').fill('How does canopy cooling change under water stress?');
    const retrieved = page.waitForRequest((request) => request.url().endsWith('/api/research/retrieve'));
    const asked = page.waitForRequest((request) => request.url().endsWith('/api/research/answers') && request.method() === 'POST');
    const calls = runnerCalls.length;
    await panel.getByRole('button', { name: 'Ask · 1 Pi request' }).click();
    assert.deepEqual((await retrieved).postDataJSON().scope, { tag: 'public:Ecology' });
    assert.deepEqual((await asked).postDataJSON().scope, { tag: 'public:Ecology' });
    const claim = panel.locator('.tag-ask-claim');
    await claim.waitFor();
    assert.equal(runnerCalls.length, calls + 1, 'one AI request');
    const call = runnerCalls.at(-1);
    assert.doesNotMatch(call.prompt, /Untagged canopy study|collapses under water stress/, 'papers outside the tag are not evidence');
    assert.match(call.prompt, /Respond in 繁體中文\./, 'the reader\'s language from Settings → Reading');
    assert.deepEqual(call.payload, { language: '繁體中文' });
    assert.match(await claim.locator('p').textContent(), /canopy cooling to water stress/);
    assert.equal(await claim.locator('a.tag-ask-paper').textContent(), 'Canopy drought study');
    assert.equal(await claim.locator('a.tag-ask-paper').getAttribute('href'), `/paper/${tagged.id}?view=paper`);
    assert.equal(await claim.locator('a.tag-ask-page').textContent(), 'p.4');
    assert.equal(await claim.locator('a.tag-ask-page').getAttribute('href'), `/paper/${tagged.id}?view=paper&page=4`);
    assert.equal(await panel.getByText(outside.title).count(), 0);
    // A new filter closes the panel: it belongs to the tag it opened with.
    await page.locator('#tag-nav [data-tag-key="public:Ecology"]').click();
    await panel.waitFor({ state: 'detached' });
    await ask.click();
    await page.locator('.tag-ask .tag-ask-scope', { hasText: 'Whole library' }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.tag-ask').waitFor({ state: 'detached' });
  });

  await section('a search or a Filter-menu filter hides Ask these papers until cleared', async () => {
    await ask.waitFor();
    await page.locator('#search').fill('canopy');
    await ask.waitFor({ state: 'hidden' });
    await page.locator('#search').fill('');
    await ask.waitFor();
    await page.locator('#library-filter-menu > summary').click();
    await page.locator('#library-filter-panel label.library-filter-check input').check();
    await ask.waitFor({ state: 'hidden' });
    await page.locator('#library-filter-panel .library-filter-clear').click();
    await ask.waitFor();
    if (await page.locator('#library-filter-menu').evaluate((node) => node.open)) await page.locator('#library-filter-menu > summary').click();
  });

  await section('closing the panel while the answer request is in flight cancels the answer', async () => {
    runnerHold = {};
    await page.locator('#tag-nav [data-tag-key="public:Ecology"]').click();
    await ask.click();
    const panel = page.locator('.tag-ask');
    await panel.locator('textarea').fill('How does canopy cooling change under water stress?');
    // Hold the answers response in the browser after the server has queued the job.
    let release, held = new Promise((resolve) => { release = resolve; });
    const posted = new Promise((resolve) => page.route('**/api/research/answers', async (route) => {
      const response = await route.fetch();
      resolve();
      await held;
      await route.fulfill({ response });
    }));
    await panel.getByRole('button', { name: 'Ask · 1 Pi request' }).click();
    await posted;
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    const cancelled = page.waitForRequest((request) => /\/api\/research\/answers\/[a-f0-9-]+$/.test(request.url()) && request.method() === 'DELETE');
    release();
    await cancelled;
    await page.unroute('**/api/research/answers');
    await app.researchGraph.queue;
    assert.deepEqual([...app.researchGraph.jobs.values()].filter((job) => ['queued', 'running'].includes(job.status)), [], 'no answer keeps running unseen');
    runnerHold = null;
    const again = await apiJson(ctx, desk, 'POST', '/api/research/answers', { question: 'How does canopy cooling change under water stress?', scope: { tag: 'public:Ecology' } });
    assert.equal(again.status, 202, 'the next Ask is not a 409');
    await app.researchGraph.queue;
    await page.locator('#tag-nav [data-tag-key="public:Ecology"]').click();
  });

  await section('Ask these papers is only for accounts that can ask Pi', async () => {
    const plain = await ctx.browser.newContext({ viewport: { width: 1280, height: 800 } });
    await signIn(ctx, plain, 'plain-reader', 'plain-reader-password-1');
    const plainPage = await newPage(ctx, plain);
    await plainPage.goto(ctx.origin + '/');
    await plainPage.locator('#tag-nav [data-tag-key="public:Ecology"]').click();
    await plainPage.locator('#view-title', { hasText: 'Ecology' }).waitFor();
    assert.equal(await plainPage.locator('button.ask-these-papers').isVisible(), false);
    await plain.close();
  });

  await section('the Ask these papers panel fits 390px', async () => {
    const phone = await ctx.browser.newContext({ viewport: { width: 390, height: 780 }, reducedMotion: 'reduce' });
    await signIn(ctx, phone);
    const phonePage = await newPage(ctx, phone);
    await phonePage.goto(ctx.origin + '/');
    await phonePage.locator('button.ask-these-papers').click();
    await phonePage.locator('.tag-ask textarea').waitFor();
    const overflow = await phonePage.evaluate(() => {
      const panel = document.querySelector('.tag-ask'), box = panel.getBoundingClientRect();
      return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, panel: panel.scrollWidth - panel.clientWidth, left: box.left, right: Math.round(box.right) };
    });
    assert.deepEqual(overflow, { page: 0, panel: 0, left: 0, right: 390 });
    await phone.close();
  });
  await desk.close();
}

// ---- Task 9: themes ----------------------------------------------------------------------------------------------------
const THEME_CHOICES = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark'], ['sepia', 'Sepia'], ['dim', 'Dim'], ['contrast', 'High contrast']];
const channels = (color) => color.startsWith('#') ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) : color.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
const contrastRatio = (a, b) => {
  const luminance = (color) => {
    const [r, g, blue] = channels(color).map((value) => value / 255).map((value) => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};
async function themes(ctx) {
  const paper = await app.store.create({ title: 'Theme check paper', abstract: 'Any paper will do.' });
  await app.store.persist();
  const read = (page) => page.evaluate(() => {
    const style = getComputedStyle(document.documentElement), body = getComputedStyle(document.body);
    return { theme: document.documentElement.dataset.theme, preference: document.documentElement.dataset.themePreference, scheme: document.documentElement.style.colorScheme,
      canvas: style.getPropertyValue('--canvas').trim(), text: style.getPropertyValue('--text').trim(), secondary: style.getPropertyValue('--text-secondary').trim(), muted: style.getPropertyValue('--text-muted').trim(),
      bodyBackground: body.backgroundColor, bodyColor: body.color };
  });
  const expectedScheme = { light: 'light', dark: 'dark', sepia: 'light', dim: 'dark', contrast: 'light' };
  const palettes = {};

  await section('each theme applies on library, paper reader and weekly pages', async () => {
    for (const [value] of THEME_CHOICES.slice(1)) {
      const context = await ctx.browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await context.addInitScript((theme) => { try { if (location.protocol === 'http:') localStorage.setItem('paperlib-theme', theme); } catch {} }, value);
      await signIn(ctx, context);
      for (const [name, url] of [['library', '/'], ['paper reader', `/paper/${paper.id}?view=paper`], ['weekly', '/weekly'], ['research', '/research.html']]) {
        const page = await newPage(ctx, context);
        await page.goto(ctx.origin + url);
        await page.waitForFunction(() => document.documentElement.dataset.themePreference, null, { timeout: 5000 }).catch((error) => { throw new Error(`${value} on ${name} (${url}): ${error.message}; at ${page.url()}`); });
        const now = await read(page);
        assert.deepEqual([now.theme, now.preference, now.scheme], [value, value, expectedScheme[value]], `${value} on ${name}`);
        assert.notEqual(now.bodyBackground, 'rgba(0, 0, 0, 0)', `${value} on ${name}: the page paints its canvas`);
        palettes[`${value}:${name}`] = now;
        await page.close();
      }
      await context.close();
    }
    assert.notEqual(palettes['sepia:library'].canvas, palettes['light:library'].canvas, 'sepia differs from light');
    assert.notEqual(palettes['dim:library'].canvas, palettes['dark:library'].canvas, 'dim differs from dark');
    assert.equal(palettes['contrast:weekly'].canvas.toLowerCase(), '#ffffff');
    assert.equal(palettes['sepia:weekly'].canvas.toLowerCase(), '#f4ecd8');
    assert.equal(palettes['dim:weekly'].canvas.toLowerCase(), '#22252b');
  });

  await section('text vs canvas contrast >= 4.5 in every theme, >= 7 in contrast', async () => {
    for (const [key, now] of Object.entries(palettes)) {
      const [value] = key.split(':');
      const text = contrastRatio(now.text, now.canvas), secondary = contrastRatio(now.secondary, now.canvas), muted = contrastRatio(now.muted, now.canvas);
      assert.ok(text >= 4.5 && secondary >= 4.5 && muted >= 4.5, `${key}: text ${text.toFixed(2)}, secondary ${secondary.toFixed(2)}, muted ${muted.toFixed(2)}`);
      assert.ok(contrastRatio(now.bodyColor, now.bodyBackground) >= 4.5, `${key}: the painted body text`);
      if (value === 'contrast') assert.ok(text >= 7 && secondary >= 7 && muted >= 7, `${key}: AAA text ${text.toFixed(2)}, ${secondary.toFixed(2)}, ${muted.toFixed(2)}`);
    }
  });

  await section('the accent is the same in sepia and contrast as in light, and in dim as in dark', async () => {
    const accent = async (value) => {
      const context = await ctx.browser.newContext({ reducedMotion: 'reduce' });
      await context.addInitScript((theme) => { try { if (location.protocol === 'http:') localStorage.setItem('paperlib-theme', theme); } catch {} }, value);
      await signIn(ctx, context);
      const page = await newPage(ctx, context);
      await page.goto(ctx.origin + '/');
      await page.waitForFunction(() => document.documentElement.dataset.themePreference);
      const colors = await page.evaluate(() => ['--accent', '--accent-link', '--accent-contrast'].map((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()));
      await context.close();
      return colors;
    };
    const [light, dark, sepia, dim, high] = [await accent('light'), await accent('dark'), await accent('sepia'), await accent('dim'), await accent('contrast')];
    assert.deepEqual(sepia, light);
    assert.deepEqual(high, light);
    assert.deepEqual(dim, dark);
  });

  await section('Settings → Appearance offers all six and applies, saves and keeps the choice', async () => {
    const context = await ctx.browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await signIn(ctx, context);
    const page = await newPage(ctx, context);
    await page.goto(ctx.origin + '/');
    await page.locator('#settings-button').waitFor();
    const panel = await openSettingsTab(page, 'appearance');
    const select = panel.locator('#theme-select');
    assert.deepEqual(await select.locator('option').evaluateAll((nodes) => nodes.map((node) => [node.value, node.textContent])), THEME_CHOICES);
    assert.equal(await select.inputValue(), 'system');
    await select.selectOption('sepia');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'sepia');
    assert.equal(await page.evaluate(() => localStorage.getItem('paperlib-theme')), 'sepia');
    await page.locator('.toast', { hasText: 'Sepia theme selected' }).waitFor();
    await select.selectOption('contrast');
    await page.locator('.toast', { hasText: 'High contrast theme selected' }).waitFor();
    await select.selectOption('dim');
    await page.reload();
    await page.locator('#settings-button').waitFor();
    assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.style.colorScheme]), ['dim', 'dark']);
    const again = await openSettingsTab(page, 'appearance');
    assert.equal(await again.locator('#theme-select').inputValue(), 'dim');
    // Another tab of the same browser follows the change (storage event).
    const other = await newPage(ctx, context);
    await other.goto(ctx.origin + '/weekly');
    await other.waitForFunction(() => document.documentElement.dataset.theme === 'dim');
    await page.locator('#theme-select').selectOption('sepia');
    await other.waitForFunction(() => document.documentElement.dataset.theme === 'sepia');
    await context.close();
  });
}

// ---- run ---------------------------------------------------------------------------------------------------------------
try {
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const ctx = { origin, browser, errors: [] };
  await readingSettings(ctx);
  await tagAsk(ctx);
  await themes(ctx);
  assert.deepEqual(ctx.errors, []);
  console.log('READING FEATURES BROWSER PASSED');
} finally {
  await browser?.close();
  await new Promise((resolve) => app.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}
