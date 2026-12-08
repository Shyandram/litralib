// Finder-style tags in the browser: one "Tags" list (public, shared, private), per-person colours that pin a tag,
// drag to reorder the pinned tags, Admin's view of other people's shared tags, and the New tag dialog.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

const chromium = (await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium;
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-finder-tags-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'finder-tags-admin-password' });
const accounts = {};
for (const [username, role] of [['editor-f', 'editor'], ['user-f', 'user'], ['visitor-f', 'visitor']]) {
  accounts[username] = await app.settingsStore.createAccount({ username, role, password: `${username}-password` });
}
const userId = accounts['user-f'].id, editorId = accounts['editor-f'].id;
const vision = await app.store.create({ title: 'Seeing in the dark', authors: 'Ada', folders: ['vision'] });
const second = await app.store.create({ title: 'Reading list paper', authors: 'Lin' });
await app.store.setPrivateTags(second.id, userId, ['to-read']);
const team = await app.settingsStore.createSharedTag({ name: 'team', ownerId: editorId, memberIds: [userId], paperIds: [vision.id] });
const own = await app.store.create({ title: 'My own paper', authors: 'Kim' }, { ownerId: userId });
const closed = await app.settingsStore.createSharedTag({ name: 'editors only', ownerId: editorId, memberIds: [], paperIds: [] });
await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });

async function signIn(username, password, width = 1440, options = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + "/?signin=1");
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('#login-form button[type=submit]').click();
  await page.locator('#app').waitFor({ state: 'visible' });
  await page.locator('#tag-nav [data-tag-key]').first().waitFor({ state: 'attached' });
  return { context, page, errors };
}
const row = (page, key) => page.locator(`#tag-nav [data-tag-key="${key}"]`);
const card = (page, id) => page.locator(`.paper-card[data-paper-id="${id}"]`);
const privateTagsOf = (id) => app.store.get(id).privateTagsByOwner?.[userId] ?? [];
const until = async (check, message) => { for (let i = 0; i < 50; i += 1) { if (await check()) return; await new Promise((resolve) => setTimeout(resolve, 100)); } assert.fail(message); };

try {
  // A User sees one list: the public tag, their private tag (lock) and the shared tag they belong to (people).
  {
    const { context, page, errors } = await signIn('user-f', 'user-f-password');
    assert.equal(await page.locator('#tags-section').count(), 1);
    for (const old of ['#public-tags-section', '#shared-tags-section', '#private-tags-section']) assert.equal(await page.locator(old).count(), 0, old);
    await row(page, 'public:vision').waitFor({ state: 'visible' });
    assert.equal(await row(page, 'private:to-read').locator('.tag-kind-private').count(), 1);
    assert.equal(await row(page, `shared:${team.id}`).locator('.tag-kind-shared').count(), 1);
    assert.equal(await row(page, `shared:${closed.id}`).count(), 0, 'a User never sees a shared tag they are not in');

    // Colour from the context menu: the tag moves into the pinned group with a red dot, and stays after reload.
    await row(page, 'private:to-read').click({ button: 'right' });
    await page.locator('.tag-context-menu').waitFor({ state: 'visible' });
    await page.locator('.tag-context-menu button[data-color="red"]').click();
    await page.locator('.tag-pinned [data-tag-key="private:to-read"] .tag-dot[data-color="red"]').waitFor({ state: 'visible' });
    await page.reload(); await page.locator('#app').waitFor({ state: 'visible' });
    await page.locator('.tag-pinned [data-tag-key="private:to-read"] .tag-dot[data-color="red"]').waitFor({ state: 'visible' });

    // Colour a second tag, then drag it above the first: the new order is saved.
    await row(page, 'public:vision').click({ button: 'right' });
    await page.locator('.tag-context-menu button[data-color="blue"]').click();
    await page.locator('.tag-pinned [data-tag-key="public:vision"]').waitFor({ state: 'visible' });
    const pinnedKeys = () => page.locator('.tag-pinned [data-tag-key]').evaluateAll((items) => items.map((item) => item.dataset.tagKey));
    assert.deepEqual(await pinnedKeys(), ['private:to-read', 'public:vision']);
    await page.locator('.tag-pinned [data-tag-key="public:vision"]').dragTo(page.locator('.tag-pinned [data-tag-key="private:to-read"]'), { targetPosition: { x: 10, y: 2 } });
    await page.waitForFunction(() => [...document.querySelectorAll('.tag-pinned [data-tag-key]')].map((item) => item.dataset.tagKey).join() === 'public:vision,private:to-read');
    await page.waitForTimeout(300);
    await page.reload(); await page.locator('#app').waitFor({ state: 'visible' });
    await page.locator('.tag-pinned [data-tag-key]').first().waitFor({ state: 'visible' });
    assert.deepEqual(await pinnedKeys(), ['public:vision', 'private:to-read']);
    await page.locator('#library-sidebar').screenshot({ path: '/tmp/litralib-finder-tags-sidebar.png' });
    await row(page, 'public:vision').click({ button: 'right' });
    await page.locator('.tag-context-menu').screenshot({ path: '/tmp/litralib-finder-tags-menu.png' });
    await page.keyboard.press('Escape');

    // Clicking a tag still filters the library.
    await row(page, 'private:to-read').click();
    await page.getByText('Reading list paper').first().waitFor({ state: 'visible' });
    assert.equal(await page.getByText('Seeing in the dark').count(), 0);
    await row(page, 'private:to-read').click();

    // New tag… with nothing selected: Private or Shared only; typing an existing name offers that tag.
    await page.locator('#new-tag-button').click();
    const dialog = page.locator('#new-tag-dialog');
    await dialog.waitFor({ state: 'visible' });
    assert.deepEqual(await dialog.locator('input[name="kind"]').evaluateAll((inputs) => inputs.filter((input) => !input.closest('[hidden]')).map((input) => input.value)), ['private', 'shared']);
    await dialog.locator('input[name="name"]').fill('TO-READ ');
    await dialog.locator('.new-tag-existing').getByText('to-read').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log('User PASS: one list, colour pins, drag order, filter, New tag dialog');
    await context.close();
  }

  // A Visitor sees public tags only, and no ＋ or ⋯.
  {
    const { context, page, errors } = await signIn('visitor-f', 'visitor-f-password');
    assert.deepEqual(await page.locator('#tag-nav [data-tag-key]').evaluateAll((items) => items.map((item) => item.dataset.tagKey)), ['public:vision']);
    assert.equal(await page.locator('#new-tag-button').isVisible(), false);
    assert.equal(await page.locator('#tags-section .slide-menu-trigger').isVisible().catch(() => false), false);
    await row(page, 'public:vision').click({ button: 'right' });
    assert.equal(await page.locator('.tag-context-menu').isVisible().catch(() => false), false, 'nothing to change, so no menu');
    assert.deepEqual(errors, []);
    console.log('Visitor PASS: public tags only, no add or more');
    await context.close();
  }

  // Admin: another account's shared tag is only under "All tags (N)…", with the owner's name.
  {
    const { context, page, errors } = await signIn('admin', 'finder-tags-admin-password');
    assert.equal(await row(page, `shared:${closed.id}`).isVisible(), false);
    const all = page.locator('#tags-all-toggle');
    assert.match(await all.textContent(), /^All tags \(\d+\)…$/);
    await all.click();
    await row(page, `shared:${closed.id}`).waitFor({ state: 'visible' });
    assert.match(await row(page, `shared:${closed.id}`).textContent(), /editor-f/);
    assert.deepEqual(errors, []);
    console.log('Admin PASS: others\' shared tags under All tags with the owner');
    await context.close();
  }
  // The tag menu: right-click a card, colour circles toggle the coloured tag; the selection's "Tags…" shows ✓ / –.
  {
    const { context, page, errors } = await signIn('user-f', 'user-f-password');
    await card(page, vision.id).click({ button: 'right' });
    const menu = page.locator('.tag-menu');
    await menu.waitFor({ state: 'visible' });
    await menu.locator('button.tag-color-choice[data-color="red"]').click();
    await card(page, vision.id).locator('.paper-tag-dots .tag-dot[data-color="red"]').waitFor({ state: 'visible' });
    assert.deepEqual(privateTagsOf(vision.id), ['to-read']);
    await menu.locator('button.tag-color-choice[data-color="red"]').click();
    await until(async () => (await card(page, vision.id).locator('.paper-tag-dots .tag-dot[data-color="red"]').count()) === 0, 'red dot stays');
    assert.deepEqual(privateTagsOf(vision.id), []);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });

    // A User's selection never offers a public tag; typing its name offers Suggest or a private tag.
    await card(page, own.id).locator('.paper-card-summary').click({ modifiers: ['Control'] });
    await card(page, second.id).locator('.paper-card-summary').click({ modifiers: ['Control'] });
    await page.locator('#bulk-tags-button').click();
    await menu.waitFor({ state: 'visible' });
    assert.equal(await menu.locator('[data-tag-key="public:vision"]').count(), 0);
    assert.equal(await menu.locator('[data-tag-key="private:to-read"] .tag-menu-mark').textContent(), '–');
    await menu.locator('.tag-menu-input').fill('Vision');
    await menu.locator('.tag-menu-input').press('Enter');
    await menu.locator('.tag-menu-choice').first().waitFor({ state: 'visible' });
    assert.deepEqual(await menu.locator('.tag-menu-choice').allTextContents(), ['Suggest "vision" as a public tag for these papers', 'Create private tag "Vision"']);
    // A brand-new public tag: New tag… from the menu lets a User suggest it for these papers.
    await page.locator('.tag-menu-new').click();
    const dialog = page.locator('#new-tag-dialog');
    await dialog.waitFor({ state: 'visible' });
    await dialog.locator('input[name="name"]').fill('diffusion');
    await dialog.locator('[data-kind="public"]').click();
    assert.match(await dialog.locator('[data-kind="public"]').textContent(), /Suggest/);
    await dialog.locator('button[type="submit"]').click();
    await until(async () => app.settingsStore.listTagSuggestions('').filter((item) => item.name === 'diffusion').length === 2, 'diffusion not suggested for both papers');
    await page.locator('#clear-selection-button').click();

    // Details: one Tags field; × takes a private tag off.
    await card(page, second.id).locator('.paper-card-summary').click();
    const field = page.locator('#detail-panel .detail-tags');
    await field.waitFor({ state: 'visible' });
    assert.equal(await page.locator('#detail-panel .detail-tags').count(), 1);
    assert.equal(await field.locator('h3').textContent(), 'Tags');
    await field.locator('[data-tag-key="private:to-read"] .chip-remove').click();
    await until(async () => privateTagsOf(second.id).length === 0, 'to-read not removed');
    // Escape closes only the row menu, not the details panel behind it.
    await row(page, 'private:to-read').click({ button: 'right' });
    await page.locator('.tag-context-menu').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('.tag-context-menu').waitFor({ state: 'detached' });
    assert.equal(await field.isVisible(), true, 'details stay open');
    // The selection's Tags… opens a dialog, and says so.
    assert.equal(await page.locator('#bulk-tags-button').getAttribute('aria-haspopup'), 'dialog');
    // A busy menu still catches clicks (no click-through to the card underneath) and says it is busy.
    await page.route('**/api/papers/*/private-tags', async (route) => { await new Promise((resolve) => setTimeout(resolve, 600)); await route.continue(); });
    await card(page, vision.id).click({ button: 'right' });
    await menu.waitFor({ state: 'visible' });
    await menu.locator('[data-tag-key="private:to-read"]').click();
    await until(async () => (await menu.getAttribute('aria-busy')) === 'true', 'menu not marked busy');
    assert.notEqual(await menu.evaluate((element) => getComputedStyle(element).pointerEvents), 'none');
    await until(async () => (await menu.getAttribute('aria-busy')) !== 'true', 'menu stays busy');
    await page.unroute('**/api/papers/*/private-tags');
    await menu.locator('[data-tag-key="private:to-read"]').click();
    await until(async () => !privateTagsOf(vision.id).includes('to-read'), 'to-read not taken back off');
    await page.keyboard.press('Escape');

    // Drag a card onto a tag in the sidebar; a public tag does not take a User's drop.
    if (await page.locator('#close-detail').isVisible()) await page.locator('#close-detail').click();
    await card(page, second.id).dragTo(row(page, 'private:to-read'));
    await until(async () => privateTagsOf(second.id).includes('to-read'), 'drop did not tag');
    await card(page, own.id).dragTo(row(page, 'public:vision'));
    await page.waitForTimeout(300);
    assert.deepEqual(app.store.get(own.id).folders, []);

    // Touch: a long press on a sidebar row opens the same row menu as a right-click.
    const rowBox = await row(page, 'private:to-read').boundingBox();
    await row(page, 'private:to-read').dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, clientX: rowBox.x + 8, clientY: rowBox.y + 5, bubbles: true });
    await page.waitForTimeout(650);
    await page.locator('.tag-context-menu').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('.tag-context-menu').waitFor({ state: 'detached' });

    // Colour the shared tag; when its owner deletes it, the dot goes and nothing breaks.
    await row(page, `shared:${team.id}`).click({ button: 'right' });
    await page.locator('.tag-context-menu button[data-color="purple"]').click();

    await card(page, vision.id).locator('.paper-tag-dots .tag-dot[data-color="purple"]').waitFor({ state: 'visible' });
    const editor = await signIn('editor-f', 'editor-f-password');
    // Deleting a shared tag from its row menu: a failure is shown, not written into a closed dialog.
    await editor.page.route('**/api/shared-tags/*', (route) => route.request().method() === 'DELETE' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Delete failed on purpose' } }) }) : route.continue());
    editor.page.on('dialog', (dialog) => dialog.accept());
    await editor.page.locator('#tags-all-toggle').click().catch(() => {});
    await row(editor.page, `shared:${closed.id}`).click({ button: 'right' });
    await editor.page.locator('.tag-context-menu').getByRole('menuitem', { name: 'Delete…' }).click();
    await editor.page.locator('#toast.show.error').filter({ hasText: 'Delete failed on purpose' }).waitFor();
    await editor.page.unroute('**/api/shared-tags/*');
    const deleted = await editor.page.evaluate(async (id) => (await fetch(`/api/shared-tags/${id}`, { method: 'DELETE' })).status, team.id);
    assert.equal(deleted, 200);
    await page.reload(); await page.locator('#app').waitFor({ state: 'visible' });
    await card(page, vision.id).waitFor({ state: 'visible' });
    assert.equal(await card(page, vision.id).locator('.tag-dot[data-color="purple"]').count(), 0);
    assert.equal(await row(page, `shared:${team.id}`).count(), 0);

    // An Editor's two-paper selection: vision shows "–", one click puts it on both.
    await editor.page.locator('.paper-card').first().waitFor({ state: 'visible' });
    await card(editor.page, vision.id).locator('.paper-card-summary').click({ modifiers: ['Control'] });
    await card(editor.page, second.id).locator('.paper-card-summary').click({ modifiers: ['Control'] });
    await editor.page.locator('#bulk-tags-button').click();
    const editorItem = editor.page.locator('.tag-menu [data-tag-key="public:vision"]');
    assert.equal(await editorItem.locator('.tag-menu-mark').textContent(), '–');
    await editorItem.focus();
    await editor.page.keyboard.press('Enter');
    await until(async () => app.store.get(second.id).folders.includes('vision'), 'vision not applied');
    assert.equal(await editorItem.locator('.tag-menu-mark').textContent(), '✓');
    await until(async () => (await editor.page.evaluate(() => document.activeElement?.dataset?.tagKey)) === 'public:vision', 'focus left the toggled tag');
    assert.deepEqual(editor.errors, []);
    await editor.context.close();
    assert.deepEqual(errors, []);
    console.log('Tag menu PASS: circles, ✓/–, User choices, details field, drag, deleted shared tag');
    await context.close();
  }

  // A Visitor's details show tags without ×.
  {
    const { context, page, errors } = await signIn('visitor-f', 'visitor-f-password');
    await card(page, vision.id).locator('.paper-card-summary').click();
    await page.locator('#detail-panel .detail-tags .chip').first().waitFor({ state: 'visible' });
    assert.equal(await page.locator('#detail-panel .detail-tags .chip-remove').count(), 0);
    assert.equal(await page.locator('#detail-panel .detail-tag-add').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Phones: a long press opens the same menu; no sideways scroll; 44px targets; light and dark.
  for (const [width, colorScheme] of [[390, 'light'], [390, 'dark'], [320, 'light']]) {
    const { context, page, errors } = await signIn('user-f', 'user-f-password', width, { hasTouch: true, isMobile: true, colorScheme });
    const target = card(page, vision.id).locator('.paper-card-summary');
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    await target.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, clientX: box.x + 10, clientY: box.y + 5, bubbles: true });
    await page.waitForTimeout(650);
    const menu = page.locator('.tag-menu');
    await menu.waitFor({ state: 'visible' });
    const heights = await menu.locator('.tag-menu-item, .tag-menu-input').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
    assert.ok(heights.length && heights.every((height) => height >= 44), `targets ${heights}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    const menuBox = await menu.boundingBox();
    assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= width, 'menu fits');
    await page.screenshot({ path: `/tmp/litralib-finder-tags-${width}-${colorScheme}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Phone PASS: long press, 44px, no sideways scroll, light and dark');

  const manySubjects = await app.store.create({
    title: 'Paper with many subjects',
    folders: Array.from({ length: 12 }, (_, index) => `Topic ${String(index + 1).padStart(2, '0')}`),
  });
  for (const width of [1440, 320]) {
    const { context, page, errors } = await signIn('user-f', 'user-f-password', width);
    try {
      if (width === 320) await page.locator('#mobile-library-toggle').click();
      assert.equal(await row(page, 'public:Topic 12').isVisible(), true, 'the sidebar still lists regular tags when the count exceeds ten');
      await page.locator('#tags-toggle').click();
      assert.equal(await row(page, 'public:Topic 12').isVisible(), false, 'the sidebar can still be collapsed manually');
      if (width === 1440) {
        await page.reload();
        await page.locator('#app').waitFor({ state: 'visible' });
        assert.equal(await page.locator('#tags-toggle').getAttribute('aria-expanded'), 'false');
      }
      await page.locator('#tags-toggle').click();
      await row(page, 'public:Topic 12').waitFor({ state: 'visible' });
      await row(page, 'public:Topic 12').click();
      await card(page, manySubjects.id).waitFor({ state: 'visible' });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
  console.log('Tags stay visible past ten at desktop and mobile widths');
} finally {
  await browser.close(); app.piService.invalidate(); app.server.closeAllConnections();
  await new Promise((resolve) => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true });
}
