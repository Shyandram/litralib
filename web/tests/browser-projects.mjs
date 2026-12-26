import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-project-browser-'));
const password = 'fixture-project-browser';
const surveyQuote = 'In 2012, paired observations became a common training setup for denoising.';
const app = await createPaperlibServer({ dataDir, password, piOptions: {
  runner: async ({ prompt }) => ({ answer: JSON.stringify(prompt.startsWith('Investigate')
    ? { points: [{ year: 2012, title: 'Paired observations', description: 'The survey records the training setup.',
      citations: [{ paper: 'P1', excerpt: 'E1', quote: surveyQuote }] }] }
    : { branches: [{ title: 'Exposure correction' }, { title: 'Clinical validation' }] }) }),
} });
let browser;
try {
  await app.settingsStore.createAccount({ username: 'reader', role: 'user', password });
  await app.store.create({ title: 'Optical study', authors: 'A. Author', year: '2025', abstract: 'A fixture with an available abstract.' });
  const survey = await app.store.create({ title: 'Survey of image restoration and denoising', year: '2024', abstract: `${surveyQuote} The paper also discusses real camera noise.` });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: width === 390 ? "dark" : "light", reducedMotion: width === 1440 ? "no-preference" : "reduce" });
    if (width === 320) await context.addInitScript(() => localStorage.setItem('paperlib-theme', 'contrast'));
    try {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + '/projects');
      await page.locator('#username').fill('admin');
      await page.locator('#password').fill(password);
      await page.locator('#login-form [type=submit]').click();
      await page.getByRole('heading', { name: 'Research areas' }).waitFor();
      await page.getByRole('link', { name: 'Field Survey', exact: true }).click();
      if (width !== 1440) await page.locator('#survey-existing').getByRole('link', { name: 'Image restoration private' }).first().waitFor();
      await page.getByLabel('Research field').fill('Image restoration');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.getByRole('button', { name: 'Start survey' }).click();
      const setup = page.getByRole('dialog', { name: 'Draft timeline from surveys' });
      await setup.getByRole('button', { name: 'Close' }).click();
      await page.getByRole('heading', { name: 'Reading path' }).waitFor();
      await page.getByRole('button', { name: 'Find papers', exact: true }).click();
      assert.ok(await page.getByRole('checkbox', { name: 'Online indexes' }).isChecked());
      assert.ok(await page.getByRole('checkbox', { name: 'arXiv titles' }).isChecked());
      await page.locator('#open-survey').click();
      await page.getByRole('button', { name: 'Find a question' }).click();
      await page.getByRole('heading', { name: 'Limitations to investigate' }).waitFor();
      await page.getByRole('button', { name: 'Write a review' }).click();
      await page.getByRole('heading', { name: 'Methods and benchmarks' }).waitFor();
      await page.reload();
      await page.getByRole('heading', { name: 'Methods and benchmarks' }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.goto(origin + '/projects');
      const group = page.locator('.project-area-group').filter({ hasText: 'Computer vision' });
      const trigger = group.getByRole('button', { name: 'Restoration', exact: true });
      const other = group.getByRole('button', { name: 'Enhancement', exact: true });
      assert.equal((await trigger.boundingBox()).y, (await other.boundingBox()).y);
      await other.click();
      await trigger.click();
      assert.equal(await other.getAttribute('aria-expanded'), 'false');
      const restoration = group.locator('.project-area-body:visible');
      await restoration.getByRole('button', { name: 'Denoising', exact: true }).click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await restoration.getByRole('button', { name: 'Denoising real photographs' }).click();
      await restoration.getByText('Computer vision / Restoration / Denoising / Denoising real photographs', { exact: true }).waitFor();
      await restoration.getByRole('link', { name: 'Survey of image restoration and denoising' }).waitFor();
      if (width >= 390) {
        await restoration.getByRole('button', { name: 'All subtopics', exact: true }).click();
        await restoration.getByRole('button', { name: 'Open private topic' }).click();
        await page.getByRole('heading', { name: 'Restoration', exact: true }).waitFor();
        await page.locator('#open-survey').click();
        await page.getByRole('heading', { name: 'Reading path' }).waitFor();
        await page.getByRole('button', { name: 'Draft timeline from surveys', exact: true }).click();
        const timeline = page.getByRole('dialog', { name: 'Draft timeline from surveys' });
        await timeline.getByText(/requests left this week/).waitFor();
        await timeline.getByRole('checkbox', { name: 'Search OpenAlex' }).uncheck();
        await timeline.getByRole('button', { name: 'Generate proposal' }).click();
        await timeline.getByRole('checkbox', { name: '2012 · Paired observations' }).check();
        await timeline.getByLabel('Why this is a key milestone (optional)').fill('Introduced paired training.');
        await timeline.getByText(surveyQuote, { exact: true }).waitFor();
        const source = timeline.getByRole('link', { name: survey.title });
        assert.equal(await source.getAttribute('href'), `${origin}/paper/${survey.id}`);
        assert.equal(await source.getAttribute('target'), '_blank');
        await timeline.getByRole('button', { name: 'Save selected milestones' }).click();
        await page.locator('.chron-impact').filter({ hasText: 'Introduced paired training.' }).waitFor();
        await page.getByRole('heading', { name: '2012 · Paired observations' }).waitFor();
        await page.getByRole('heading', { name: 'Reading path' }).waitFor();
        await page.locator('.chron-reference summary').first().click();
        await page.locator('.survey-line').getByRole('link', { name: 'Survey of image restoration and denoising' }).waitFor();
      }
      if (width >= 390) {
        await page.goto(origin + '/projects');
        const catalog = page.locator('#research-topic-catalog');
        const toggle = catalog.getByRole('button', { name: 'Subtopics of Restoration' }).first();
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        await catalog.getByRole('link', { name: 'Restoration', exact: true }).first().click();
        await page.getByRole('heading', { name: 'Reading path' }).waitFor();
      }
      if (width !== 320) {
        const count = app.projects.snapshot().projects.length;
        await page.getByRole('button', { name: 'Draft with Agent' }).click();
        const agent = page.getByRole('dialog', { name: 'Draft a research topic' });
        await agent.getByRole('textbox', { name: 'Title' }).fill(`Agent optics ${width}`);
        await agent.getByRole('button', { name: 'Generate proposal' }).click();
        await agent.getByRole('checkbox', { name: 'Exposure correction' }).waitFor();
        assert.equal(app.projects.snapshot().projects.length, count);
        await page.reload();
        await page.getByRole('button', { name: 'Draft with Agent' }).click();
        await agent.getByText('Proposal inbox (1)', { exact: true }).click();
        await agent.getByRole('button', { name: `Agent optics ${width}`, exact: true }).click();
        await agent.getByRole('checkbox', { name: 'Exposure correction' }).check();
        await agent.getByRole('button', { name: 'Apply selected proposals' }).click();
        await page.getByRole('heading', { name: `Agent optics ${width}` }).waitFor();
        const accepted = app.projects.snapshot().projects.find(item => item.topics[0].title === `Agent optics ${width}`);
        assert.deepEqual(accepted.topics.slice(1).map(item => item.title), ['Exposure correction']);
      }
      await page.getByRole('button', { name: 'New root topic', exact: true }).click();
      await page.getByRole('textbox', { name: 'Title', exact: true }).fill(`Optics ${width}`);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByRole('heading', { name: `Optics ${width}` }).waitFor();
      const topicTree = page.getByRole('complementary', { name: 'Research topic tree' });
      assert.equal(await topicTree.isVisible(), width > 720);
      if (width <= 720) await page.getByRole('button', { name: 'Topic tree', exact: true }).click();
      await page.getByRole('button', { name: 'New subtopic', exact: true }).click();
      await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Imaging');
      await page.getByLabel('Visibility', { exact: true }).selectOption('public');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByRole('heading', { name: 'Imaging', exact: true }).waitFor();
      await page.getByText('Public topic', { exact: true }).waitFor();
      await page.getByLabel('View', { exact: true }).selectOption('search');
      await page.getByRole('searchbox', { name: 'Search literature' }).fill('Optical study');
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await page.getByRole('heading', { name: 'Optical study' }).waitFor();
      const title = page.getByRole('button', { name: 'Optical study', exact: true });
      await title.click();
      const preview = page.getByRole('complementary', { name: 'Paper details' });
      await preview.getByRole('heading', { name: 'Optical study', exact: true }).waitFor();
      if (width === 1440) {
        const divider = page.getByRole('separator', { name: 'Paper preview width' });
        await divider.press('ArrowLeft');
        assert.equal(await divider.getAttribute('aria-valuenow'), '45');
        await preview.getByRole('button', { name: 'Change preview width' }).click();
        assert.equal(await divider.getAttribute('aria-valuenow'), '60');
      } else assert.equal(await page.locator('#project-view-content').isVisible(), false);
      await preview.getByRole('button', { name: 'Back to results' }).click();
      assert.equal(await title.evaluate(control => control === document.activeElement), true);
      await page.getByRole('checkbox', { name: 'Select paper' }).check();
      await page.getByRole('button', { name: 'Add 1 selected' }).click();
      await page.getByText('1 selected papers added to Imaging.').waitFor();
      await page.getByLabel('View', { exact: true }).selectOption('papers');
      await page.getByText('Imaging · Candidate').click();
      await page.getByLabel('Screening status', { exact: true }).selectOption('included');
      const longLabel = '跨相機顏色校正與多來源驗證'.repeat(5);
      await page.getByRole('textbox', { name: 'Classification labels', exact: true }).fill(`method: microscopy\ntask: ${longLabel}`);
      await page.getByRole('checkbox', { name: 'Milestone' }).check();
      await page.getByText('Comparison fields', { exact: true }).click();
      await page.getByLabel('Limitations', { exact: true }).fill('Only one microscope was evaluated.');
      await page.getByLabel('Datasets', { exact: true }).fill('Fictional optics collection');
      await page.getByRole('button', { name: 'Save screening' }).click();
      await page.getByText('Imaging · Included').waitFor();
      const visibleLabel = page.locator('#project-view-content .project-paper-labels').getByText('microscopy', { exact: true });
      assert.equal(await visibleLabel.isVisible(), true, 'the row reflects a saved label immediately');
      await page.getByText('Imaging · Included').click();
      assert.equal(await visibleLabel.isVisible(), true, 'saved labels are visible in the row with the editor closed');
      await title.click();
      await preview.getByText('microscopy', { exact: true }).waitFor();
      await preview.getByText(longLabel, { exact: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await preview.getByRole('button', { name: 'Back to results' }).click();
      await page.getByLabel('View', { exact: true }).selectOption('overview');
      await page.locator('#open-survey').click();
      await page.getByRole('button', { name: 'Find a question' }).click();
      await page.locator('.survey-bar').filter({ hasText: '2025' }).waitFor();
      await page.getByText('Only one microscope was evaluated.').waitFor();
      await page.getByRole('button', { name: 'Write a review' }).click();
      await page.getByText('Fictional optics collection').waitFor();
      await page.getByLabel('View', { exact: true }).selectOption('overview');
      await page.getByText('Publication years and classification', { exact: true }).click();
      await page.getByRole('button', { name: '2025 · 1' }).waitFor();
      await page.getByLabel('Group by').selectOption('labels');
      await page.getByText('microscopy · 1').waitFor();
      await page.getByLabel('View', { exact: true }).selectOption('outline');
      await page.getByRole('button', { name: 'Add outline item', exact: true }).click();
      await page.getByLabel('Outline item').fill('The literature uses optical controls.');
      await page.getByRole('button', { name: 'Save outline', exact: true }).click();
      await page.getByText('Outline saved.', { exact: true }).waitFor();
      const download = page.waitForEvent('download');
      await page.getByRole('link', { name: 'Download Markdown', exact: true }).click();
      assert.match(await fs.readFile(await (await download).path(), 'utf8'), /The literature uses optical controls/);
      await page.getByLabel('View', { exact: true }).selectOption('history');
      await page.getByRole('button', { name: 'Optical study', exact: true }).click();
      await page.getByRole('heading', { name: 'Optical study' }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.equal(await page.locator('html').getAttribute('data-theme'), width === 320 ? 'contrast' : width === 390 ? 'dark' : 'light');
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `text at 200% fits at ${width}px`);
      if (width === 1440) {
        await page.getByLabel('View', { exact: true }).selectOption('papers');
        await page.getByRole('button', { name: 'Add a paper' }).click();
        const manual = page.locator('#manual-paper-editor');
        await manual.getByLabel('Title').fill('Synthetic camera study');
        await manual.getByLabel('Year').fill('2025');
        await manual.getByRole('button', { name: 'Add paper' }).click();
        await page.getByRole('button', { name: 'Synthetic camera study' }).waitFor();
      }
      assert.deepEqual(errors, []);
      console.log(`Project review passed at ${width}px`);
    } finally { await context.close(); }
  }
  await app.projects.create('admin', { title: 'Optics milestones', visibility: 'public' }, (project, topicId) => {
    project.surveyTimelines = [{ topicId, points: Array.from({ length: 16 }, (_, i) => ({
      id: 'event-' + i, year: 2000 + Math.floor(i / 2), track: i % 2 ? 'Glass' : 'Light',
      title: 'Lens ' + i, impact: i === 15 ? 'Made glass measurable.' : '', description: 'An optical test was introduced. Details follow here.',
      citations: [{ title: 'Synthetic optics review', page: 4, quote: 'Test ' + i }],
    })) }];
  });
  const sharedContext = await browser.newContext({ viewport: { width: 390, height: 900 } });
  try {
    const page = await sharedContext.newPage();
    await page.goto(origin + '/projects');
    await page.locator('#username').fill('reader');
    await page.locator('#password').fill(password);
    await page.locator('#login-form [type=submit]').click();
    const catalog = page.locator('#research-topic-catalog');
    await catalog.getByText('No private topics yet.').waitFor();
    await catalog.getByRole('link', { name: 'Optics milestones', exact: true }).first().click();
    await page.locator('.survey-line').waitFor();
    assert.equal(await page.locator('.chron-start').count(), 8);
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await page.locator('.chron-marker').first().click();
    await page.locator('.chron-jump').click();
    assert.equal(await page.locator('.chron-focus').evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator('.chron-marker').last().getAttribute('aria-pressed'), 'true');
    await page.locator('.chron-reference summary').click();
    await page.getByText('Test 15', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.getByLabel('Research direction', { exact: true }).selectOption('Light');
    assert.equal(await page.locator('.chron-marker').count(), 8);
    await page.getByPlaceholder('Search milestones').fill('Lens 15');
    await page.getByText(/No matching milestones/).waitFor();
    await page.goto(origin + '/projects');
    const sharedTopic = catalog.getByRole('link', { name: 'Imaging', exact: true }).first();
    await sharedTopic.click();
    await page.getByRole('heading', { name: 'Imaging', exact: true }).waitFor();
    await page.getByText('Public topic', { exact: true }).waitFor();
    await page.locator('#open-survey').click();
    await page.getByText(/Read-only topic/).waitFor();
    await page.getByRole('button', { name: 'Review papers for Library' }).click();
    await page.getByRole('checkbox', { name: 'Select for Library: Synthetic camera study' }).check();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Add 1 to Library' }).click();
    await page.getByText(/1 added to Library/).waitFor();
    await page.getByLabel('Library', { exact: true }).selectOption('library');
    await page.getByRole('button', { name: 'Synthetic camera study' }).waitFor();
    await page.locator('#open-survey').click();
    await page.getByRole('button', { name: 'Write a review' }).click();
    await page.getByText(/private to the topic owner/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Review evidence' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Edit topic', exact: true }).count(), 0);
    assert.equal(await page.getByLabel('View', { exact: true }).locator('option[value=outline]').isDisabled(), true);
    await page.getByLabel('View', { exact: true }).selectOption('papers');
    await page.getByRole('button', { name: 'Optical study', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Add a paper', exact: true }).count(), 0);
    assert.equal(await page.getByText('Optics 1440', { exact: true }).isVisible(), false);
    console.log('Signed-in public topic browsing passed with a different account');
  } finally { await sharedContext.close(); }
} finally {
  await browser?.close();
  await app.close();
  await fs.rm(dataDir, { recursive: true, force: true });
}
