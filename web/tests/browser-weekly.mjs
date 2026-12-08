// Weekly papers page: a seeded week (fake arXiv and fake Terra) read by a member at 1440/390/320 in light and
// dark: topic tabs, the cited note, picks, sub-task and word filters, abstracts, Add to library, no sideways
// scroll; Editor Pro edits the search range; a Visitor is turned away.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { arxivTopicQuery, DEFAULT_WEEKLY_TOPICS } from '../src/weekly-topics.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const NOW = Date.parse('2026-11-10T06:00:00Z');
const titles = {
  restoration: ['UniRestorer++: Scalable Universal Image Restoration', 'Blind Face Restoration with Identity Priors', 'Real-World $4\\times$ Super-Resolution via Flow Matching', 'Event-Guided Deblurring for Fast Motion', 'A Lightweight Denoiser for Smartphone RAW', 'Generic Benchmarking of Vision Transformers'],
  enhancement: ['Retinex Diffusion for Low-Light Video', 'Exposure Correction without Paired Data'],
  generation: ['Few-Step Text-to-Image Distillation', 'Training-Free Region Editing for Diffusion Models', 'Consistent Long Video Generation with Memory'],
};
const subtask = { restoration: ['All-in-one restoration', 'Face restoration', 'Super-resolution', 'Deblurring', 'Denoising', 'Other'], enhancement: ['Low-light', 'Exposure and HDR'], generation: ['Text-to-image', 'Image editing', 'Video generation'] };
let n = 0;
const entries = Object.entries(titles).flatMap(([topic, list]) => list.map((title) => ({ topic, arxiv: `2611.${String(++n).padStart(5, '0')}`, title, authors: ['Mei Lin', 'Jun Park', 'Ana Silva', 'Kai Chen'], abstract: `${title}. We propose a method and evaluate it on standard benchmarks with a long abstract that keeps going to fill the space.`, published: `2026-11-0${(n % 6) + 2}T08:00:00Z`, categories: ['cs.CV'] })));
const search = async (query, { start, max }) => {
  const topic = DEFAULT_WEEKLY_TOPICS.find((item) => arxivTopicQuery(item) === query)?.id;
  return entries.filter((entry) => entry.topic === topic).slice(start, start + max).map(({ topic: _t, ...entry }) => entry);
};
const runModel = async ({ prompt }) => {
  const papers = JSON.parse(prompt.slice(prompt.lastIndexOf('\n[') + 1));
  if (prompt.startsWith('Rank research updates')) return JSON.stringify({ updates: [{ n: 1, topic: 'restoration', score: 5, summary: 'The lab published the denoising weights.' }] });
  if (prompt.startsWith('You sort')) {
    return JSON.stringify({ papers: papers.map((paper) => {
      const topic = paper.matched[0], index = titles[topic].indexOf(paper.title);
      if (paper.title.startsWith('Generic')) return { n: paper.n, topic: 'none' };
      return { n: paper.n, topic, subtask: subtask[topic][index], new: `It ${paper.title.toLowerCase().slice(0, 40)} with a simple new idea.`, why: 'Clear gains on real data.', score: 5 - (index % 4) };
    }) });
  }
  return JSON.stringify({ summary: 'Universal restorers keep growing [1], while face work leans on identity priors [2] and super-resolution moves to flow matching [3].', picks: [1, 2, 3] });
};

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-weekly-browser-'));
const readFeed = async (url) => ({
  url,
  xml: '<rss version="2.0"><channel><item><title>Image denoising weights</title><link>https://lab.example/release</link><description>Companion to https://arxiv.org/abs/2611.00001.</description><pubDate>Fri, 06 Nov 2026 08:00:00 GMT</pubDate></item></channel></rss>',
});
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'weekly-browser-password', weekly: { search, runModel, readFeed, preflight: async () => {}, now: () => NOW } });
let browser;
try {
  for (const [username, displayName, role] of [['mei', 'Mei', 'user'], ['pro', 'Pro', 'editor-pro'], ['guest', 'Guest', 'visitor']]) await app.settingsStore.createAccount({ username, displayName, role, password: 'weekly-member-password' });
  await app.store.create({ title: 'SLER-IR: Expert Routing for All-in-One Universal Image Restoration', abstract: 'A scalable universal image restoration model with expert routing for all-in-one restoration.' });
  // Term weights come from the whole library, so it needs some unrelated papers too.
  for (const [title, abstract] of [['Graph neural networks for molecules', 'Message passing over molecular graphs.'], ['Speech recognition with transformers', 'Acoustic models for speech.'], ['Reinforcement learning for robot arms', 'Policy learning for manipulation.'], ['Language model alignment', 'Preference optimization for chat models.'], ['Point cloud segmentation', 'Lidar point clouds for driving scenes.'], ['Federated learning on phones', 'Private training across devices.']]) await app.store.create({ title, abstract });
  await app.settingsStore.setWeeklyTopics(DEFAULT_WEEKLY_TOPICS, 'admin', [{ type: 'feed', name: 'Lab feed', url: 'https://lab.example/rss' }]);
  await app.weekly.run({ by: 'admin' }).wait;
  assert.equal(app.weekly.state().lastRun.status, 'completed');
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const signIn = async (context, username) => {
    const page = await context.newPage();
    await page.goto(origin + "/?signin=1");
    await page.locator('#username').fill(username);
    await page.locator('#password').fill('weekly-member-password');
    await page.locator('#login-form button[type=submit]').click();
    await page.locator('#app').waitFor({ state: 'visible' });
    return page;
  };
  for (const [width, scheme] of [[1440, 'light'], [390, 'dark'], [320, 'light']]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
    try {
      const page = await signIn(context, 'mei'), errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      if (width <= 760) await page.locator('#mobile-library-toggle').click();
      await page.getByRole('link', { name: 'Weekly papers', exact: true }).click();
      await page.waitForURL(`${origin}/weekly`);
      await page.getByRole('heading', { level: 1 }).filter({ hasText: 'New papers: Nov 2 – Nov 8 2026' }).waitFor();
      assert.match(await page.locator('.weekly-meta').textContent(), /^10 new papers on arXiv in 3 topics · sorted by Terra/);
      assert.equal(await page.getByRole('button', { name: 'Search range' }).count(), 0, 'members read; they do not configure');
      await page.getByRole('button', { name: 'All collected papers' }).click();
      const collection = page.getByRole('dialog', { name: 'All collected papers' });
      await collection.getByText('11 of 11 collected papers').waitFor();
      await collection.getByRole('searchbox').fill('UniRestorer++');
      await collection.getByRole('button', { name: 'Search', exact: true }).click();
      await collection.getByText('1 of 11 collected papers').waitFor();
      await collection.getByRole('button', { name: 'Close', exact: true }).click();

      const tabs = page.getByRole('tab');
      assert.deepEqual(await tabs.allTextContents(), ['Restoration5', 'Enhancement2', 'Generation3']);
      // The note cites papers; a citation shows that paper in the list.
      const note = page.locator('.weekly-note-text');
      assert.match(await note.textContent(), /Universal restorers keep growing1, while face work leans on identity priors2/);
      await note.getByRole('button', { name: /^Paper 3:/ }).click();
      const focused = page.locator('.weekly-focus');
      await focused.waitFor();
      // Numbers follow the list order (by Terra's score), the same order Terra cited from.
      assert.equal(await focused.locator('.weekly-paper-title').textContent(), 'Blind Face Restoration with Identity Priors');
      const math = await page.locator('.weekly-paper-title', { hasText: 'Super-Resolution' }).textContent();
      assert.equal(math.includes('$'), false, `math is shown as plain text: ${math}`);
      // Picks, with what is new, why to read and the close library paper.
      const picks = page.locator('.weekly-card');
      assert.equal(await picks.count(), 3);
      const universal = picks.filter({ hasText: 'UniRestorer++' });
      assert.match(await universal.textContent(), /All-in-one restoration.*Excellent.*UniRestorer\+\+.*Clear gains on real data/s);
      const updates = page.getByRole('region', { name: 'Research updates' });
      assert.equal(await updates.getByRole('link', { name: 'Image denoising weights' }).getAttribute('href'), 'https://lab.example/release');
      assert.match(await updates.textContent(), /Lab feed.*The lab published the denoising weights\./s);
      await universal.getByRole('button', { name: '1 research update' }).click();
      assert.equal(await page.locator(':focus').textContent(), 'Image denoising weights');
      await updates.getByRole('button', { name: 'Related paper' }).click();
      assert.match(await page.locator(':focus').textContent(), /UniRestorer/);
      assert.match(await universal.locator('.weekly-near').textContent(), /^Close to .*SLER-IR: Expert Routing.* in the library$/);
      // Filters: a sub-task chip, then words.
      // The picks are not repeated below: two more papers, by sub-task.
      assert.equal(await page.locator('.weekly-all .weekly-section-title').textContent(), '2 more papers');
      assert.equal(await page.locator('.weekly-list > li').count(), 2);
      await page.locator('.weekly-chip', { hasText: 'Super-resolution' }).click();
      assert.equal(await page.locator('.weekly-list > li').count(), 1);
      await page.locator('.weekly-chip').first().click();
      await page.getByRole('searchbox', { name: 'Filter papers by words' }).fill('deblurring');
      assert.equal(await page.locator('.weekly-list > li').count(), 1);
      assert.equal(await page.locator('.weekly-shown').textContent(), 'Showing 1 of 2');
      await page.getByRole('searchbox', { name: 'Filter papers by words' }).fill('');
      // Set aside by Terra.
      await page.locator('.weekly-aside summary').click();
      assert.match(await page.locator('.weekly-aside').textContent(), /Set aside by Terra \(1\).*Generic Benchmarking/s);
      // Another topic by keyboard.
      await tabs.first().focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.getByRole('tab', { name: /Enhancement/ }).getAttribute('aria-selected'), 'true');
      assert.equal(await page.locator('.weekly-list > li, .weekly-card').count(), 2);
      // An abstract opens; Add to library makes a library paper and links to it.
      const row = page.locator('.weekly-list > li, .weekly-card').first();
      await row.locator('.weekly-abstract summary').click();
      assert.equal(await row.locator('.weekly-abstract p').isVisible(), true);
      if (width === 1440) {
        await row.getByRole('button', { name: 'Add to library' }).click();
        await row.getByRole('link', { name: 'In the library →' }).waitFor();
        const added = app.store.data.papers.find((paper) => paper.arxiv === '2611.00008' || paper.arxiv === '2611.00007');
        assert.ok(added, 'the paper is in the library');
        assert.equal(added.type, 'preprint');
        // Next step from the week: put the added paper straight into a research map.
        const map = (await (await page.request.post(`${origin}/api/research/workspaces`, { headers: { Origin: origin }, data: { question: 'Which restoration routes generalize?', subquestions: [], paperIds: [], answer: '', nextSteps: '', findings: [] } })).json()).data;
        await row.getByRole('button', { name: 'Add to map' }).click();
        const chooser = page.getByRole('region', { name: 'Add to map' });
        await chooser.getByLabel('Research map').waitFor();
        await chooser.getByRole('button', { name: 'Add', exact: true }).click();
        await chooser.getByText(/Added to “Which restoration routes generalize\?”/).waitFor();
        const filed = (await (await page.request.get(`${origin}/api/research/workspaces/${map.id}`)).json()).data;
        assert.deepEqual(filed.paperIds, [added.id]);
        await chooser.getByRole('button', { name: 'Done' }).click();
        assert.equal(await chooser.count(), 0);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll');
      if (process.env.WEEKLY_SCREENSHOT_DIR) {
        await page.getByRole('tab', { name: /Restoration/ }).click();
        await page.screenshot({ path: `${process.env.WEEKLY_SCREENSHOT_DIR}/weekly-${width}-${scheme}.png`, fullPage: true });
      }
      assert.deepEqual(errors, []);
      console.log(`${width}px ${scheme} PASS: tabs, cited note, picks with library context, filters, set aside, keyboard tabs, abstract, add to library, fits`);
    } finally { await context.close(); }
  }
  // Editor Pro: the search range dialog saves and shows who changed it; the run button is offered.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const page = await signIn(context, 'pro');
    await page.goto(`${origin}/weekly`);
    await page.getByRole('button', { name: 'Prepare 2026-W45 again' }).waitFor();
    await page.getByRole('button', { name: 'Search range' }).click();
    const dialog = page.getByRole('dialog', { name: 'Weekly search range' });
    await dialog.waitFor();
    assert.equal(await dialog.locator('.weekly-topic-fields').count(), 3);
    await dialog.getByRole('button', { name: 'Add source' }).click();
    await dialog.locator('[name="source-type-1"]').selectOption('github');
    await dialog.locator('[name="source-name-1"]').fill('Deblur releases');
    await dialog.locator('[name="source-url-1"]').fill('https://github.com/lab/deblur');
    await dialog.locator('textarea[name="include-1"]').fill('low-light\nnight photography');
    await dialog.getByRole('button', { name: 'Add topic' }).click();
    await dialog.locator('input[name="name-3"]').fill('3D generation');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.locator('.weekly-settings-status', { hasText: 'search phrase' }).waitFor();
    await dialog.locator('textarea[name="include-3"]').fill('3D generation\ntext-to-3D');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(app.settingsStore.data.weekly.topics.map((topic) => topic.id), ['restoration', 'enhancement', 'generation', '3d-generation']);
    assert.deepEqual(app.settingsStore.data.weekly.topics[1].include, ['low-light', 'night photography']);
    assert.equal(app.settingsStore.data.weekly.sources[1].url, 'https://github.com/lab/deblur');
    await page.getByRole('button', { name: 'Search range' }).click();
    assert.match(await dialog.textContent(), /Last changed by Pro on/);
    console.log('Editor Pro PASS: search range dialog validates, saves and records who changed it; run button offered');
  } finally { await context.close(); }
  const visitor = await browser.newContext();
  try {
    const page = await signIn(visitor, 'guest');
    await page.goto(`${origin}/weekly`);
    await page.locator('.weekly-empty').filter({ hasText: 'for lab members' }).waitFor();
    console.log('Visitor PASS: turned away with a plain message');
  } finally { await visitor.close(); }
} finally {
  await browser?.close();
  app.server.closeAllConnections();
  if (app.server.listening) await new Promise((resolve) => app.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}
