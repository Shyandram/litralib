// Browser check: there is no separate paper page any more. Clicking a paper opens its details beside the list;
// "About this paper" there shows the rest (key points beside the key figure, the overview, "In our library",
// related papers, Cite, facts) in the middle of the library, with the details still open. × or Esc returns to the
// list. Old /paper/<id> and /abs/ addresses, reply links and weekly links open the paper's details. The PDF reading
// view (/paper/<id>?view=paper) stays. Layout at 1440/1024/390 in light and dark. The Key points | Deep research
// switch (remembered), note lengths (Short derived locally; Long, Easy and other languages written on request with
// page markers), External research tables and labels, and who sees generate buttons (canned Pi answers only). The
// figures gallery and its lightbox (zoom, keyboard, Ask about this figure), with a fake figure renderer.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { thumbnailFixtureJpeg } from './fixtures/thumbnail-jpeg.mjs';
import { kernelGanPages } from './fixtures/kernelgan-pages.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-paper-about-'));
const output = process.env.PAPER_ABOUT_SCREENSHOTS || path.join(dir, 'screenshots');
await fs.mkdir(output, { recursive: true });
// Canned Pi answers (no model is called): a Long note and a 繁體中文 Default whose points and quotes come from the
// fixture's pages, so page markers are found, and external research with one quote per table.
const NOTE_LONG = { tldr: 'KernelGAN estimates the image-specific SR kernel by training a GAN on the LR test image alone.', sections: [
  { heading: 'Method', points: ['The generator learns to downscale the LR image so that the discriminator cannot distinguish its patch distribution from the patch distribution of the LR image.', 'A plain remark that no page matches.'] },
  { heading: 'Experiments', points: ['KernelGAN + ZSSR reaches 29.81 dB at x2, against 26.69 dB for bicubic-trained EDSR and 28.17 dB for the best blind baseline.'] },
] };
const NOTE_ZH = { tldr: '只用這張低解析度影像訓練 GAN，估計它的模糊核。', sections: [{ heading: '方法', points: ['生成器學習縮小影像，讓判別器分不出真假區塊。'] }, { heading: '結果', points: ['在 DIV2KRK 上勝過以 bicubic 訓練的方法。'] }] };
const RESEARCH = {
  priorWork: [
    { work: 'ZSSR', whatItDid: 'Trains an image-specific SR network on the test image.', difference: 'KernelGAN supplies the kernel ZSSR needs.', sourceQuote: 'Zero-shot super-resolution (ZSSR) trains an image-specific network on the test image itself and can take a given kernel.' },
    { work: 'Blind SR', whatItDid: 'Estimates the kernel with hand-made priors.', difference: 'Learns the kernel from internal patch recurrence.', sourceQuote: '' },
  ],
  gaps: [{ gap: 'Each image needs its own training run.', whyItMatters: 'Slow for large photo collections.', sourceQuote: 'Limitations: each image needs its own training run, and very small images do not contain enough patches.' }],
  background: [{ term: 'SR kernel', explanation: 'The blur applied before downscaling.' }],
  caveats: ['Synthetic kernels may differ from real camera blur.'],
};
const calls = [];
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'paper-about-password', renderThumbnail: async () => thumbnailFixtureJpeg(),
  fulltext: { checkSandbox: async () => {}, extract: async () => ({ pages: kernelGanPages.map((item) => item.body), truncated: false }) },
  piOptions: {
    sourceReader: async () => ({ text: kernelGanPages.map((item) => item.body).join('\n\n'), source: { kind: 'pdf' } }),
    runner: async ({ prompt, payload }) => {
      calls.push({ prompt, payload });
      const answer = prompt.startsWith('Write a paper reading note') ? (payload?.language === '繁體中文' ? NOTE_ZH : NOTE_LONG) : prompt.startsWith('Map the research context') ? RESEARCH : null;
      if (!answer) throw new Error(`unexpected prompt: ${prompt.slice(0, 60)}`);
      return { provider: 'fixture', model: 'fixture-model', answer: JSON.stringify(answer) };
    },
  },
  renderOverviewFigure: async () => ({ page: 3, label: 'Figure 2', caption: 'Figure 2: KernelGAN architecture: a fully convolutional generator and a patch discriminator.', jpeg: thumbnailFixtureJpeg() }),
  renderPaperFigures: async () => [
    { page: 2, label: 'Figure 1', caption: 'Figure 1: Blind SR with an estimated kernel.', jpeg: thumbnailFixtureJpeg() },
    { page: 3, label: 'Figure 2', caption: 'Figure 2: KernelGAN architecture: a fully convolutional generator and a patch discriminator.', jpeg: thumbnailFixtureJpeg() },
    { page: 5, label: 'Figure 3', caption: 'Figure 3: Results on DIV2KRK.', jpeg: thumbnailFixtureJpeg() },
  ] });
let browser;
try {
  const kernel = await app.store.create({ title: 'Blind super-resolution kernel estimation using an internal GAN', authors: 'Sefi Bell-Kligler, Assaf Shocher, Michal Irani', year: '2019', arxiv: '1909.06581', abstract: 'Super-resolution methods assume a known downscaling kernel. We estimate the image-specific kernel from the low-resolution image alone.', folders: ['SR'] });
  await fs.mkdir(app.config.pdfDir, { recursive: true });
  await fs.writeFile(path.join(app.config.pdfDir, 'kernel.pdf'), readerTestPdf());
  app.store.get(kernel.id).pdf = { name: 'kernel.pdf', storedName: 'kernel.pdf', size: readerTestPdf().length };
  const neighbour = await app.store.create({ title: 'Zero-shot super-resolution using deep internal learning', authors: 'Assaf Shocher, Nadav Cohen, Michal Irani', year: '2018', abstract: 'Train a small network on the test image itself.', folders: ['SR'] });
  await app.store.persist();
  app.paperAssistant.data.sessions ??= {};
  app.paperAssistant.data.sessions[kernel.id] = { threadId: '', messages: [], updatedAt: '', pi: { summary: {
    tldr: 'KernelGAN learns the blur kernel \\(k\\) of one image by training a small GAN on that image alone.',
    problem: ['Super-resolution networks assume a fixed bicubic kernel, so real photos come out blurry.'],
    method: ['Crop patches from the low-resolution image.', 'Train a generator to downscale them so a discriminator cannot tell them from real patches.', 'Read the kernel \\(k = G \\ast \\delta\\) off the trained generator.'],
    results: ['Plugging the estimated kernel into ZSSR beats bicubic-trained methods on DIV2KRK.'],
    limitations: ['Each image needs its own training run of about a minute.'],
    takeaways: ['Estimate the kernel before upscaling real photos.'],
    keywords: ['kernel estimation'],
    readingGuide: ['Start with the KernelGAN section: the generator is a deep linear network and the discriminator judges 32x32 patches.', 'Then skim the related work.'],
    equations: [{ title: 'KernelGAN objective', latex: 'G^* = \\arg\\min_G \\max_D \\mathbb{E}[|D(x) - 1| + |D(G(x))|] + R', reference: 'Eq. 1, Section 3', explanation: 'The generator downscales the image so the discriminator cannot tell its patches from real ones.', symbols: [{ symbol: 'G', meaning: 'the downscaling generator' }], steps: ['D scores patches.'] }],
    createdAt: '2026-11-01T00:00:00.000Z', fingerprint: paperFingerprint(app.store.get(kernel.id)),
  } } };
  await app.fulltext.refresh(kernel.id);
  await app.fulltext.idle();
  // A plain User (reads insights only while Admin shares them) and an Editor who reads in 繁體中文.
  await app.settingsStore.createAccounts([{ username: 'plain-reader', role: 'user', password: 'plain-reader-password-1' }, { username: 'zh-reader', role: 'editor', password: 'zh-reader-password-1' }]);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const errors = [];
  const watch = (page) => { page.on('pageerror', (error) => errors.push(error.message)); page.setDefaultTimeout(15000); return page; };
  const signIn = async (context, username = 'admin', password = 'paper-about-password') => assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username, password } })).status(), 200);
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await signIn(desk);
  const page = watch(await desk.newPage());
  const details = page.locator('#detail-panel');
  const about = page.locator('#about-host');
  const list = page.locator('#library-list-view');

  // Clicking a paper's title opens its details beside the list; the address stays on the library.
  await page.goto(origin + '/');
  const title = page.locator('.paper-card', { hasText: 'Blind super-resolution' }).locator('a.paper-card-title-button');
  assert.equal(await title.getAttribute('href'), `/#paper=${kernel.id}`, 'a new tab opens the paper in the library');
  await title.click();
  await details.getByRole('heading', { name: /Blind super-resolution kernel estimation/ }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/');
  assert.equal(await details.getByRole('link', { name: /Open paper page/ }).count(), 0);

  // About this paper: the rest, in the middle; the details stay open beside it. Opening it leaves the details as
  // they were (an open discussion stays open).
  await details.locator('summary.community-heading').click();
  assert.equal(await details.locator('.community-block').evaluate((node) => node.open), true);
  const aboutButton = details.getByRole('button', { name: 'About this paper' });
  await aboutButton.click();
  await about.waitFor();
  assert.equal(await list.isVisible(), false);
  assert.equal(await details.isVisible(), true, 'the details stay open beside it');
  await about.getByRole('heading', { level: 2, name: /Blind super-resolution kernel estimation/ }).waitFor();
  assert.equal(await details.locator('.community-block').evaluate((node) => node.open), true, 'the details were not rebuilt');
  assert.equal(await aboutButton.getAttribute('aria-expanded'), 'true');
  const keyPoints = about.getByRole('region', { name: 'Key points' });
  await keyPoints.getByText('KernelGAN learns the blur kernel').waitFor();
  await keyPoints.getByRole('heading', { name: 'Main results' }).waitFor();
  const figure = about.locator('figure.paper-key-figure');
  await figure.locator('img').waitFor();
  assert.match(await figure.locator('figcaption').innerText(), /^Figure 2 · page 3\. KernelGAN architecture/);
  // Wide: the key figure sits beside the key points, tops aligned.
  const [pointsBox, figureBox] = [await keyPoints.boundingBox(), await figure.boundingBox()];
  assert.ok(figureBox.x >= pointsBox.x + pointsBox.width - 1 && Math.abs(figureBox.y - pointsBox.y) < 4, `beside: ${JSON.stringify([pointsBox, figureBox])}`);
  await keyPoints.locator('.paper-keypoints-lead .math-expression img').waitFor();
  // Key points | Deep research: Key points first, its length switch on Default (the English insight); the rest
  // ("In detail", equations, the reading guide) is under Deep research.
  const modeButton = (name) => about.locator(`.about-mode [data-mode="${name}"]`);
  assert.equal(await modeButton('keypoints').getAttribute('aria-pressed'), 'true');
  assert.equal(await keyPoints.locator('.note-length [data-length="default"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await about.locator('.paper-overview').isVisible(), false);
  await modeButton('deep').click();
  assert.equal(await modeButton('deep').getAttribute('aria-pressed'), 'true');
  assert.equal(await keyPoints.count(), 0, 'Key points are put away');
  assert.equal(await about.locator('.paper-overview .paper-overview-steps li').count(), 3);
  await about.getByRole('region', { name: 'Key equations' }).locator('.math-expression').first().waitFor();
  assert.equal(await about.getByRole('region', { name: 'How to read it' }).locator('li').count(), 2);
  assert.equal(await about.locator('.paper-overview .paper-overview-steps li').nth(1).locator('.paper-page-marker').getAttribute('href'), `/paper/${kernel.id}?view=paper&page=3`);
  const inLibrary = about.getByRole('region', { name: 'In our library' });
  await inLibrary.getByText('Added by you').waitFor();
  await inLibrary.getByRole('link', { name: /Zero-shot super-resolution/ }).waitFor();
  const related = about.getByRole('region', { name: 'Related in the library' });
  await related.getByRole('link', { name: /Zero-shot super-resolution/ }).waitFor();
  assert.match(await related.locator('.paper-related-meta').first().innerText(), /2018 · Both about SR/);
  await page.waitForFunction(() => document.querySelector('#about-host .paper-bibtex')?.textContent.startsWith('@'));
  const facts = about.getByRole('region', { name: 'At a glance' });
  const fact = async (term) => (await facts.locator('dt', { hasText: term }).locator('xpath=following-sibling::dd[1]').innerText()).trim();
  assert.equal(await fact('Length'), `${kernelGanPages.length} pages`);
  assert.equal(await fact('Code'), 'None found');
  assert.match(await fact('Data & benchmarks'), /DIV2KRK/);
  assert.match(await fact('Keywords'), /kernel estimation/);
  // Not repeated from the details: the abstract, the actions and the discussion.
  assert.equal(await about.getByRole('heading', { name: 'Abstract' }).count(), 0);
  assert.equal(await about.locator('.paper-actions, .community-block').count(), 0);
  await page.waitForFunction(() => !document.querySelector('#about-host .math-expression code:not([hidden])'));
  assert.doesNotMatch(await about.innerText(), /\\\(/, 'insight math renders');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: path.join(output, 'about-1440-light.png') });

  // A related paper opens its own details and about view; the about view stays up while it loads.
  let releaseNeighbour;
  await page.route(`**/api/papers/${neighbour.id}/page`, async (route) => { await new Promise((resolve) => { releaseNeighbour = resolve; }); await route.continue(); });
  await related.getByRole('link', { name: /Zero-shot super-resolution/ }).click();
  while (!releaseNeighbour) await page.waitForTimeout(20);
  assert.equal(await list.isVisible(), false, 'the list does not flash while the next paper loads');
  assert.equal(await about.isVisible(), true);
  releaseNeighbour();
  await about.getByRole('heading', { level: 2, name: /Zero-shot super-resolution/ }).waitFor();
  await details.getByRole('heading', { name: /Zero-shot super-resolution/ }).waitFor();
  await about.getByText('No overview yet.').filter({ visible: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/');

  await page.unroute(`**/api/papers/${neighbour.id}/page`);
  // Esc with focus in the details closes only the about view.
  await details.locator('.detail-title-button').focus();
  await page.keyboard.press('Escape');
  await list.waitFor();
  assert.equal(await details.isVisible(), true, 'the details stay open');
  await details.getByRole('button', { name: 'About this paper' }).click();
  await about.getByRole('heading', { level: 2, name: /Zero-shot super-resolution/ }).waitFor();
  await about.getByRole('heading', { level: 2 }).focus();
  // Esc (or ×) returns to the list, focus back on About this paper.
  await page.keyboard.press('Escape');
  await list.waitFor();
  assert.equal(await about.isVisible(), false);
  assert.equal(await details.getByRole('button', { name: 'About this paper' }).evaluate((node) => node === document.activeElement), true);
  await details.getByRole('button', { name: 'About this paper' }).click();
  await about.getByRole('button', { name: 'Close' }).click();
  await list.waitFor();
  // Choosing another paper while the about view is still loading wins: the about view does not open over it.
  let releaseKernel;
  await page.route(`**/api/papers/${kernel.id}/page`, async (route) => { await new Promise((resolve) => { releaseKernel = resolve; }); await route.continue(); });
  await page.locator('.paper-card', { hasText: 'Blind super-resolution' }).locator('a.paper-card-title-button').click();
  await details.getByRole('heading', { name: /Blind super-resolution kernel estimation/ }).waitFor();
  await details.getByRole('button', { name: 'About this paper' }).click();
  while (!releaseKernel) await page.waitForTimeout(20);
  await page.locator('.paper-card', { hasText: 'Zero-shot super-resolution' }).locator('a.paper-card-title-button').click();
  await details.getByRole('heading', { name: /Zero-shot super-resolution/ }).waitFor();
  releaseKernel();
  await page.waitForTimeout(400);
  assert.equal(await about.isVisible(), false, 'a stale about view does not open');
  await details.getByRole('heading', { name: /Zero-shot super-resolution/ }).waitFor();
  await page.unroute(`**/api/papers/${kernel.id}/page`);
  // Opening the reader or the graph closes it too.
  await details.getByRole('button', { name: 'About this paper' }).click();
  await about.waitFor();
  await page.locator('#paper-graph-button').click();
  await page.locator('#graph-host').waitFor();
  assert.equal(await about.isVisible(), false);

  // Old addresses open the paper's details in the library.
  await page.goto(`${origin}/paper/${kernel.id}`);
  await page.waitForURL(`${origin}/#paper=${kernel.id}`);
  await details.getByRole('heading', { name: /Blind super-resolution kernel estimation/ }).waitFor();
  assert.equal(await about.isVisible(), false);
  await page.goto(`${origin}/abs/1909.06581v2`);
  await page.waitForURL(`${origin}/#paper=${kernel.id}`);
  // A reply link opens the paper's details on that comment.
  const posted = await desk.request.post(`${origin}/api/papers/${kernel.id}/comments`, { headers: { Origin: origin }, data: { body: 'Does this hold for real photos?' } });
  assert.equal(posted.status(), 201);
  const commentId = (await posted.json()).data.comment?.id ?? (await posted.json()).data.id;
  await page.goto(`${origin}/paper/${neighbour.id}`);
  await page.waitForURL(`${origin}/#paper=${neighbour.id}`);
  await page.goto(`${origin}/paper/${kernel.id}?comment=${commentId}`);
  await details.locator(`.community-block[open] [data-comment-id="${commentId}"].community-comment-focus`).waitFor();
  assert.equal(new URL(page.url()).hash, `#paper=${kernel.id}`);
  // The PDF reading view stays; its "Abstract" goes back to the paper in the library.
  await page.goto(`${origin}/paper/${kernel.id}?view=paper`);
  await page.locator('#paper-reader-host .reader-viewer-container canvas').first().waitFor({ timeout: 20000 });
  assert.equal(await page.locator('.paper-view-toggle').getByRole('link', { name: 'Abstract' }).getAttribute('href'), `/#paper=${kernel.id}`);
  // The page file itself is not an abstract page either.
  await page.goto(`${origin}/paper.html`);
  await page.waitForURL(`${origin}/`);

  // Deep research is remembered (the last view above was Deep research). External research is written on request,
  // 1 AI request: lineage and gaps from the paper's own text with page markers, background terms and caveats
  // labelled as general knowledge. The figures gallery comes just before it.
  const openKernelAbout = async (target = page) => {
    await target.goto('about:blank');
    await target.goto(`${origin}/#paper=${kernel.id}`);
    await target.locator('#detail-panel').getByRole('button', { name: 'About this paper' }).click();
    await target.locator('#about-host').getByRole('heading', { level: 2, name: /Blind super-resolution kernel estimation/ }).waitFor();
    return target.locator('#about-host');
  };
  await openKernelAbout();
  assert.equal(await page.evaluate(() => localStorage.getItem('litralib-about-mode')), 'deep');
  assert.equal(await modeButton('deep').getAttribute('aria-pressed'), 'true');
  await about.getByRole('region', { name: 'Key equations' }).waitFor();
  const research = about.locator('.external-research');
  assert.equal(await about.locator('.paper-figures + .external-research').count(), 1, 'the figures gallery comes before External research');
  const writeResearch = research.locator('.research-generate');
  assert.equal(await writeResearch.innerText(), 'Write external research · 1 AI request');
  await writeResearch.click();
  const lineage = research.locator('table.lineage-table');
  await lineage.waitFor();
  assert.ok(calls.at(-1).prompt.startsWith('Map the research context') && !calls.at(-1).payload, 'English research, worker prompt unchanged');
  assert.deepEqual(await lineage.locator('thead th').allInnerTexts(), ['Prior work', 'What it did', 'How this paper differs', 'Page']);
  assert.equal(await lineage.locator('tbody tr').count(), 2);
  assert.match(await lineage.locator('tbody tr').first().innerText(), /ZSSR\s+Trains an image-specific SR network on the test image\.\s+KernelGAN supplies the kernel ZSSR needs\.\s+p\.2/);
  assert.equal(await lineage.locator('tbody tr').first().locator('.paper-page-marker').getAttribute('href'), `/paper/${kernel.id}?view=paper&page=2`);
  assert.equal(await lineage.locator('tbody tr').nth(1).locator('.paper-page-marker').count(), 0, 'no quote, no marker');
  const gaps = research.locator('table.gaps-table');
  assert.deepEqual(await gaps.locator('thead th').allInnerTexts(), ['Gap', 'Why it matters', 'Page']);
  assert.match(await gaps.locator('tbody tr').first().innerText(), /Each image needs its own training run\.\s+Slow for large photo collections\.\s+p\.5/);
  assert.equal(await research.getByText("From the paper's own related work", { exact: true }).count(), 1);
  assert.equal(await research.getByText('From general knowledge, not this paper; check before citing', { exact: true }).count(), 2, 'background terms and caveats');
  const term = research.locator('.background-terms details').first();
  assert.equal(await term.evaluate((node) => node.open), false);
  assert.equal(await term.getByText('The blur applied before downscaling.').isVisible(), false);
  await term.getByText('SR kernel').click();
  await term.getByText('The blur applied before downscaling.').waitFor();
  assert.deepEqual(await research.locator('ul.caveats li').allInnerTexts(), ['Synthetic kernels may differ from real camera blur.']);
  assert.equal(await research.locator('.research-generate').count(), 0, 'nothing to regenerate while current');

  // The figures gallery: a strip of the PDF's figures; one opens the lightbox with its caption. Zoom by buttons and the
  // wheel (1x to 6x), double-click resets, arrows move between figures, Esc closes only the lightbox.
  const gallery = about.locator('.paper-figures');
  const thumbs = gallery.locator('.paper-figure-thumb');
  await thumbs.first().locator('img').waitFor();
  assert.equal(await gallery.getByRole('heading', { name: 'Figures' }).count(), 1);
  assert.deepEqual(await thumbs.allInnerTexts(), ['Figure 1 · p.2', 'Figure 2 · p.3', 'Figure 3 · p.5']);
  await thumbs.nth(1).click();
  const lightbox = page.locator('dialog.figure-lightbox');
  await lightbox.waitFor();
  assert.equal(await lightbox.evaluate((node) => node.open && node.matches(':modal')), true);
  const lightboxCaption = lightbox.locator('.lightbox-caption');
  assert.match(await lightboxCaption.innerText(), /^Figure 2 · page 3\. KernelGAN architecture/);
  assert.equal(await lightbox.locator('.lightbox-count').innerText(), '2 / 3');
  const scale = async () => Number(await lightbox.locator('.lightbox-stage').getAttribute('data-scale'));
  assert.equal(await scale(), 1);
  await lightbox.locator('.lightbox-zoom-in').click();
  const zoomed = await scale();
  assert.ok(zoomed > 1, `zoom in: ${zoomed}`);
  await lightbox.locator('.lightbox-zoom-out').click();
  assert.equal(await scale(), 1);
  assert.equal(await lightbox.locator('.lightbox-zoom-out').isDisabled(), true, 'never below 1x');
  for (let step = 0; step < 12 && await lightbox.locator('.lightbox-zoom-in').isEnabled(); step++) await lightbox.locator('.lightbox-zoom-in').click();
  assert.equal(await scale(), 6, 'never above 6x');
  assert.equal(await lightbox.locator('.lightbox-zoom-in').isDisabled(), true);
  await lightbox.locator('.lightbox-reset').click();
  assert.equal(await scale(), 1);
  const stageBox = await lightbox.locator('.lightbox-stage').boundingBox();
  await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
  await page.mouse.wheel(0, -400);
  await page.waitForFunction(() => Number(document.querySelector('dialog.figure-lightbox .lightbox-stage').dataset.scale) > 1);
  // Drag pans the zoomed figure.
  const panned = await lightbox.locator('.lightbox-image').evaluate((node) => node.style.transform);
  await page.mouse.down();
  await page.mouse.move(stageBox.x + stageBox.width / 2 + 40, stageBox.y + stageBox.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  assert.notEqual(await lightbox.locator('.lightbox-image').evaluate((node) => node.style.transform), panned, 'dragging pans');
  await lightbox.locator('.lightbox-stage').dblclick();
  assert.equal(await scale(), 1, 'double-click resets');
  assert.equal(await lightbox.locator('.lightbox-open-page').innerText(), 'Open p.3');
  assert.equal(await lightbox.locator('.lightbox-open-page').getAttribute('href'), `/paper/${kernel.id}?view=paper&page=3`);
  assert.equal(await lightbox.locator('.lightbox-ask').innerText(), 'Ask about this figure');
  await page.screenshot({ path: path.join(output, 'lightbox-1440-light.png') });
  await page.keyboard.press('ArrowRight');
  assert.match(await lightboxCaption.innerText(), /^Figure 3 · page 5\. Results on DIV2KRK/);
  assert.equal(await lightbox.locator('.lightbox-open-page').innerText(), 'Open p.5');
  await page.keyboard.press('ArrowRight');
  assert.match(await lightboxCaption.innerText(), /^Figure 3/, 'the last figure stays');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  assert.match(await lightboxCaption.innerText(), /^Figure 1 · page 2/);
  await page.keyboard.press('Escape');
  await lightbox.waitFor({ state: 'detached' });
  assert.equal(await about.isVisible(), true, 'Esc closes only the lightbox');
  assert.equal(await thumbs.nth(1).evaluate((node) => node === document.activeElement), true, 'focus returns to the figure that opened it');

  // Ask about this figure opens the reader on its page with the figure quoted in Ask.
  const askPage = watch(await desk.newPage());
  const askAbout = await openKernelAbout(askPage);
  await askAbout.locator('.paper-figure-thumb').nth(1).click();
  await askPage.locator('dialog.figure-lightbox .lightbox-ask').click();
  await askPage.waitForURL(`${origin}/paper/${kernel.id}?view=paper&page=3&askFigure=2`);
  const askQuote = askPage.locator('#paper-tabpanel-ask .paper-ask-quote');
  await askQuote.locator('blockquote').waitFor();
  assert.equal(await askQuote.locator('blockquote').innerText(), 'Figure 2 (p.3): KernelGAN architecture: a fully convolutional generator and a patch discriminator.');
  assert.equal(await askQuote.locator('.paper-ask-quote-page').innerText(), 'Quoting p.3');
  assert.equal(await askPage.locator('#paper-tab-ask').getAttribute('aria-selected'), 'true');
  await askPage.close();

  // Note lengths (Key points): Short comes from the shown Default with no AI request; Long and Easy are written on
  // request and carry page markers.
  await modeButton('keypoints').click();
  assert.equal(await page.evaluate(() => localStorage.getItem('litralib-about-mode')), 'keypoints');
  // The key figure opens the same lightbox, on the matching gallery figure.
  await about.locator('figure.paper-key-figure img').click();
  await lightbox.waitFor();
  assert.equal(await lightbox.locator('.lightbox-count').innerText(), '2 / 3');
  assert.match(await lightboxCaption.innerText(), /^Figure 2 · page 3\./);
  await page.keyboard.press('ArrowRight');
  assert.match(await lightboxCaption.innerText(), /^Figure 3/);
  await lightbox.locator('.lightbox-close').click();
  await lightbox.waitFor({ state: 'detached' });
  assert.equal(await about.isVisible(), true);
  assert.equal(await research.isVisible(), false);
  const lengthButton = (name) => keyPoints.locator(`.note-length [data-length="${name}"]`);
  const before = calls.length;
  await lengthButton('short').click();
  assert.equal(await lengthButton('short').getAttribute('aria-pressed'), 'true');
  await keyPoints.getByText('KernelGAN learns the blur kernel').waitFor();
  assert.deepEqual(await keyPoints.locator('.note-body li').allInnerTexts(), ['Plugging the estimated kernel into ZSSR beats bicubic-trained methods on DIV2KRK.']);
  await lengthButton('long').click();
  const writeLong = keyPoints.locator('.note-generate');
  assert.equal(await writeLong.innerText(), 'Write the Long version · 1 AI request');
  assert.equal(calls.length, before, 'Short and the missing Long cost nothing');
  await writeLong.click();
  await keyPoints.getByRole('heading', { name: 'Experiments' }).waitFor();
  assert.ok(calls.at(-1).prompt.startsWith('Write a paper reading note') && !calls.at(-1).payload);
  assert.deepEqual(Object.keys(app.paperVariants.get(kernel.id)).sort(), ['note:long:en', 'research:en']);
  const longPoints = keyPoints.locator('.note-body li');
  assert.equal(await longPoints.count(), 3);
  assert.equal(await longPoints.nth(0).locator('.paper-page-marker').innerText(), 'p.3');
  assert.equal(await longPoints.nth(1).locator('.paper-page-marker').count(), 0);
  assert.equal(await longPoints.nth(2).locator('.paper-page-marker').getAttribute('href'), `/paper/${kernel.id}?view=paper&page=5`);
  assert.equal(await keyPoints.locator('.note-generate').count(), 0);
  await lengthButton('easy').click();
  assert.equal(await keyPoints.locator('.note-generate').innerText(), 'Write the Easy version · 1 AI request');
  await lengthButton('default').click();
  await keyPoints.getByRole('heading', { name: 'Main results' }).waitFor();
  assert.equal(await keyPoints.locator('.note-generate').count(), 0, 'Default in English is the insight');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

  // Narrower: 1024 keeps the details beside it as an overlay hidden while reading; phones cover the screen.
  for (const [width, height, theme] of [[1024, 900, 'dark'], [390, 844, 'light'], [390, 844, 'dark']]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', storageState: await desk.storageState() });
    await context.addInitScript((value) => { if (location.protocol === 'http:') localStorage.setItem('paperlib-theme', value); }, theme);
    const small = watch(await context.newPage());
    await small.goto(`${origin}/#paper=${kernel.id}`);
    const smallDetails = small.locator('#detail-panel');
    await smallDetails.getByRole('button', { name: 'About this paper' }).click();
    const smallAbout = small.locator('#about-host');
    await smallAbout.getByRole('region', { name: 'Key points' }).waitFor();
    assert.equal(await smallDetails.isVisible(), false, `${width}: the about view takes the room`);
    const box = await smallAbout.boundingBox();
    assert.ok(box.width >= Math.min(width, 1024) - 400, `${width}: wide enough ${box.width}`);
    assert.equal(await small.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}: no sideways scroll`);
    if (width < 500) {
      const [p, f] = [await smallAbout.getByRole('region', { name: 'Key points' }).boundingBox(), await smallAbout.locator('figure.paper-key-figure').boundingBox()];
      assert.ok(!f || f.y >= p.y + p.height - 1, `${width}: the figure goes under the key points`);
      // Deep research on a phone: the tables scroll inside their own frame; the page never scrolls sideways.
      await smallAbout.locator('.about-mode [data-mode="deep"]').click();
      const frame = smallAbout.locator('.external-research .variant-table-scroll').first();
      await frame.waitFor();
      assert.ok(await frame.evaluate((node) => node.scrollWidth > node.clientWidth), `${width}: the lineage table scrolls in its frame`);
      assert.equal(await small.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}: no sideways scroll in Deep research`);
      await small.screenshot({ path: path.join(output, `about-${width}-${theme}-deep.png`), fullPage: true });
      // The lightbox covers a phone screen; every control stays on it.
      await smallAbout.locator('.paper-figure-thumb').first().click();
      const smallBox = small.locator('dialog.figure-lightbox');
      await smallBox.locator('.lightbox-caption').waitFor();
      for (const control of ['.lightbox-close', '.lightbox-next', '.lightbox-zoom-in', '.lightbox-open-page', '.lightbox-ask']) {
        const bounds = await smallBox.locator(control).boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= height, `${width}: ${control} on screen ${JSON.stringify(bounds)}`);
      }
      await small.screenshot({ path: path.join(output, `lightbox-${width}-${theme}.png`) });
      await smallBox.locator('.lightbox-close').click();
      await smallBox.waitFor({ state: 'detached' });
      await smallAbout.locator('.about-mode [data-mode="keypoints"]').click();
    }
    const back = smallAbout.getByRole('button', { name: 'Close' });
    assert.ok((await back.boundingBox()).height >= 40, `${width}: a 44px target`);
    await small.screenshot({ path: path.join(output, `about-${width}-${theme}.png`) });
    await back.click();
    await smallDetails.getByRole('button', { name: 'About this paper' }).waitFor();
    assert.equal(await smallAbout.isVisible(), false);
    await context.close();
  }

  // A 繁體中文 reader: Default shows the English insight with "Write in 繁體中文", which writes the shared 繁體中文
  // Default; Long is offered in their language too.
  const zhContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await signIn(zhContext, 'zh-reader', 'zh-reader-password-1');
  assert.equal((await zhContext.request.put(origin + '/api/reading-preferences', { headers: { Origin: origin }, data: { language: 'zh-Hant' } })).status(), 200);
  const zhPage = watch(await zhContext.newPage());
  const zhAbout = await openKernelAbout(zhPage);
  const zhPoints = zhAbout.getByRole('region', { name: 'Key points' });
  await zhPoints.getByText('KernelGAN learns the blur kernel').waitFor();
  const writeZh = zhPoints.locator('.note-generate');
  assert.equal(await writeZh.innerText(), 'Write in 繁體中文 · 1 AI request');
  await writeZh.click();
  await zhPoints.getByText(NOTE_ZH.tldr).waitFor();
  assert.equal(calls.at(-1).payload?.language, '繁體中文');
  assert.ok(app.paperVariants.get(kernel.id)['note:default:zh-Hant']);
  assert.equal(await zhPoints.getByText('KernelGAN learns the blur kernel').count(), 0, 'the 繁體中文 Default replaces the English one');
  await zhPoints.locator('.note-length [data-length="short"]').click();
  assert.deepEqual(await zhPoints.locator('.note-body li').allInnerTexts(), [NOTE_ZH.sections[0].points[0], NOTE_ZH.sections[1].points[0]]);
  await zhPoints.locator('.note-length [data-length="long"]').click();
  assert.equal(await zhPoints.locator('.note-generate').innerText(), 'Write the Long version · 1 AI request', 'the English Long is not theirs');
  await zhContext.close();

  // A plain User while Admin shares insights: reads every version, but no generate button anywhere.
  app.settingsStore.data.piInsightsShared = true;
  await app.settingsStore.persist();
  const plainContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await signIn(plainContext, 'plain-reader', 'plain-reader-password-1');
  const plainPage = watch(await plainContext.newPage());
  const plainAbout = await openKernelAbout(plainPage);
  const plainPoints = plainAbout.getByRole('region', { name: 'Key points' });
  await plainPoints.getByText('KernelGAN learns the blur kernel').waitFor();
  await plainPoints.locator('.note-length [data-length="long"]').click();
  await plainPoints.getByRole('heading', { name: 'Experiments' }).waitFor();
  await plainPoints.locator('.note-length [data-length="easy"]').click();
  await plainPoints.getByText('Not written yet', { exact: true }).waitFor();
  assert.equal(await plainAbout.locator('.note-generate, .research-generate').count(), 0);
  await plainAbout.locator('.about-mode [data-mode="deep"]').click();
  await plainAbout.locator('.external-research table.lineage-table').waitFor();
  assert.equal(await plainAbout.locator('.note-generate, .research-generate').count(), 0, 'a plain user sees no generate buttons');
  // Not shared: no switch, no versions, and the variants are never asked for.
  app.settingsStore.data.piInsightsShared = false;
  await app.settingsStore.persist();
  const asked = [];
  plainPage.on('request', (request) => { if (request.url().includes('/variants')) asked.push(request.url()); });
  const hiddenAbout = await openKernelAbout(plainPage);
  await hiddenAbout.getByRole('region', { name: 'In our library' }).waitFor();
  assert.equal(await hiddenAbout.locator('.about-mode, .note-length, .external-research, .note-generate, .research-generate').count(), 0);
  // The figures are the PDF's own content: shown after the about content, with no switch; no Ask for this account.
  await hiddenAbout.locator('.about-pane[data-pane="deep"] + .paper-figures + .paper-in-library .section-label').waitFor();
  await hiddenAbout.locator('.paper-figure-thumb').first().click();
  await plainPage.locator('dialog.figure-lightbox .lightbox-caption').waitFor();
  assert.equal(await plainPage.locator('dialog.figure-lightbox .lightbox-ask').count(), 0, 'no Ask for an account that cannot ask');
  await plainPage.keyboard.press('Escape');
  await plainPage.locator('dialog.figure-lightbox').waitFor({ state: 'detached' });
  assert.doesNotMatch(await hiddenAbout.innerText(), /ZSSR supplies|KernelGAN supplies|Not written yet|Main results/);
  assert.deepEqual(asked, []);
  await plainContext.close();

  // Changed paper details: a version written for the old ones says so and offers Regenerate.
  await app.store.update(kernel.id, { abstract: 'We estimate the image-specific downscaling kernel from the low-resolution image alone, with an internal GAN.' });
  await openKernelAbout();
  await lengthButton('long').click();
  const outdated = keyPoints.locator('.variant-outdated');
  await outdated.waitFor();
  assert.equal((await outdated.textContent()).trim(), 'Outdated · Regenerate · 1 AI request');
  await outdated.locator('.note-generate').click();
  await keyPoints.getByRole('heading', { name: 'Experiments' }).waitFor();
  await keyPoints.locator('.variant-outdated').waitFor({ state: 'detached' });
  await modeButton('deep').click();
  assert.equal((await research.locator('.variant-outdated').textContent()).trim(), 'Outdated · Regenerate · 1 AI request');
  await modeButton('keypoints').click();

  assert.deepEqual(errors, []);
  console.log('PAPER ABOUT BROWSER PASSED');
} finally {
  await browser?.close();
  await new Promise((resolve) => app.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}
