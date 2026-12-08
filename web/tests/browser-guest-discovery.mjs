import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-guest-browser-'));
const password = 'fixture-guest-administrator';
const app = await createPaperlibServer({
  dataDir: directory, password,
  lookupMetadata: async provider => provider === 'arxiv'
    ? [{ title: 'External paper', arxiv: '2611.00001', authors: 'R. Researcher', abstract: 'A public abstract.' }]
    : [],
  openAlexFetch: async () => Response.json({ results: [{
    id: 'https://openalex.org/W20', title: 'Shared literature paper', cited_by_count: 0,
    doi: 'https://doi.org/10.48550/arXiv.2611.00002',
  }] }),
});
let browser;
try {
  const paper = await app.store.create({ title: 'Shared literature paper', authors: 'A. Writer', arxiv: '2611.00002', folders: ['Shared set'] });
  await app.store.create({ title: 'Private research metadata' });
  await app.projects.create('admin', { title: 'Member reading test' });
  await app.settingsStore.setGuestCatalog({ mode: 'all' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  browser = await chromium.launch({ headless: true, executablePath });
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    try {
      const page = await context.newPage();
      const details = page.getByRole('complementary', { name: 'Paper details' });
      const browserErrors = [];
      page.on('pageerror', error => browserErrors.push(error.message));
      await page.goto(url);
      await page.locator('#login-screen').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#discovery').isVisible(), false);
      assert.equal(await page.getByRole('button', { name: 'Back to Explore' }).count(), 0);
      assert.equal((await context.cookies()).length, 0);
      await page.goto(`${url}/?discover=1&q=2611.00001`);
      await page.locator('#login-screen').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#discovery').isVisible(), false);
      await page.locator('#username').fill('admin');
      await page.locator('#password').fill(password);
      await page.locator('#login-form button[type=submit]').click();
      await page.locator('#app').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#discovery').isVisible(), false);
      if (width < 760) await page.locator('#mobile-library-toggle').click();
      await page.locator('#open-discovery').click();
      await page.getByRole('heading', { name: 'Explore papers' }).waitFor();
      await page.getByRole('searchbox', { name: 'Search papers' }).fill('2611.00001');
      await page.locator('#discovery-source').selectOption('online');
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await page.getByRole('button', { name: 'External paper' }).click();
      await details.getByRole('heading', { name: 'External paper' }).waitFor();
      assert.equal(await page.getByRole('link', { name: 'PDF', exact: true }).isVisible(), true);
      assert.equal(await page.locator('.discovery-results-pane').isVisible(), width > 720);
      if (width === 1440) {
        await details.getByRole('button', { name: 'Add to research', exact: true }).click();
        const picker = page.getByRole('dialog', { name: 'Add to a research topic' });
        await picker.getByRole('button', { name: 'Add paper', exact: true }).click();
        await picker.waitFor({ state: 'hidden' });
        assert.ok(app.projects.snapshot().projects[0].papers.some(entry => entry.record.title === 'External paper'));
        await page.getByRole('button', { name: 'Save search to research' }).click();
        const save = page.getByRole('dialog', { name: 'Save search to a research topic' });
        await save.getByLabel('New subtopic name (optional)', { exact: true }).fill('Saved from Explore');
        await save.getByRole('button', { name: 'Save search', exact: true }).click();
        await save.waitFor({ state: 'hidden' });
        const stored = app.projects.snapshot().projects[0];
        assert.ok(stored.runs.some(run => run.q === '2611.00001' && run.topicId === stored.topics.find(topic => topic.title === 'Saved from Explore').id));
      }
      assert.equal(await page.locator('#discovery-query').inputValue(), '2611.00001');
      assert.equal(await page.locator('#discovery-source').inputValue(), 'online');
      await page.locator('#discovery-library').click();
      await page.locator('#app').waitFor({ state: 'visible' });
      if (width < 760 && !await page.locator('#logout-button').isVisible()) await page.locator('#mobile-library-toggle').click();
      await page.locator('#logout-button').click();
      await page.locator('#login-screen').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#discovery').isVisible(), false);
      await page.goto(`${url}/paper/${paper.id}`);
      await page.locator('#login-screen').waitFor({ state: 'visible' });
      await page.locator('#username').fill('admin');
      await page.locator('#password').fill(password);
      await page.locator('#login-form button[type=submit]').click();
      await page.waitForURL(`${url}/#paper=${paper.id}`);
      await page.locator('#detail-panel').getByText(paper.title, { exact: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.deepEqual(browserErrors, []);
      console.log(`Sign-in first and member discovery passed at ${width}px`);
    } finally { await context.close(); }
  }
} finally {
  await browser?.close();
  await app.close();
  await fs.rm(directory, { recursive: true, force: true });
}
