// Browser check: the paper view at /paper/<id>?view=paper (the PDF beside Ask, Notes and Discussion). Sign-in
// return, Ask, notes and keeping evidence, quoted discussion, phones and tablets, and what User, Editor, User Pro
// and Visitor see. The rest about a paper is in the library (browser-paper-about.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { thumbnailFixtureJpeg } from './fixtures/thumbnail-jpeg.mjs';
import { kernelGanPages } from './fixtures/kernelgan-pages.mjs';

// The selection's "More" menu (slide-menu.js): open, then choose by name.
const selectionItem = async (page, name) => { await page.locator('.reader-selection-tools .slide-menu-trigger').click(); return page.getByRole('menuitem', { name }); };
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-paper-page-'));
const output = process.env.PAPER_PAGE_SCREENSHOTS || path.join(dir, 'screenshots');
await fs.mkdir(output, { recursive: true });
const piPrompts = [];
const SKILL_ANSWER = 'Limitations the paper names:\n\n| Limitation | Why it matters | Page |\n|---|---|---|\n| One training run per image | Slow on large photo sets <img src=x onerror="window.__askTableInjected=1"> | [p.3] |\n| Assumes a spatially uniform kernel | Breaks on motion blur | |';
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'paper-page-password', renderThumbnail: async () => thumbnailFixtureJpeg(),
  // The full-text index reads this text as the stored PDF's pages, for the overview's page markers.
  fulltext: { checkSandbox: async () => {}, extract: async () => ({ pages: kernelGanPages.map((item) => item.body), truncated: false }) },
  // Pi for the Ask tab: one paragraph that matches page 3 of the indexed text, one that matches nothing.
  piOptions: {
    sourceReader: async () => ({ text: kernelGanPages.map((item) => item.body).join('\n\n'), source: { kind: 'pdf' } }),
    // A question asked with a "/" skill gets a markdown table, one cell carrying markup that must stay text.
    runner: async ({ prompt }) => { piPrompts.push(prompt); if (prompt.includes('TASK (fixed LitraLib skill): ')) return { provider: 'fixture', model: 'fixture', answer: SKILL_ANSWER }; return { provider: 'fixture', model: 'fixture', answer: 'KernelGAN trains an image-specific GAN on the LR test image alone: a deep linear generator downscales the image while a fully convolutional discriminator judges 32x32 patches.\n\nIn short, this is a useful idea and worth reading carefully.' }; },
  },
  renderOverviewFigure: async () => ({ page: 3, label: 'Figure 2', caption: 'Figure 2: KernelGAN architecture: a fully convolutional generator and a patch discriminator.', jpeg: thumbnailFixtureJpeg() }) });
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
    equations: [{ title: 'KernelGAN objective', latex: 'G^* = \\arg\\min_G \\max_D \\mathbb{E}[|D(x) - 1| + |D(G(x))|] + R', reference: 'Eq. 1, Section 3', explanation: 'The generator downscales the image so the discriminator cannot tell its patches from real ones.', symbols: [{ symbol: 'G', meaning: 'the downscaling generator' }, { symbol: 'R', meaning: 'kernel regularization' }], steps: ['D scores patches.', 'G is trained to fool D.'], sourceQuote: 'The generator learns to downscale the LR image so that the discriminator cannot distinguish its patch distribution from the patch distribution of the LR image.' }],
    createdAt: '2026-11-01T00:00:00.000Z', fingerprint: paperFingerprint(app.store.get(kernel.id)),
  } } };
  await app.fulltext.refresh(kernel.id);
  await app.fulltext.idle();
  await app.settingsStore.createAccounts([{ username: 'page-user', role: 'user', password: 'page-user-pass-1' }, { username: 'page-visitor', role: 'visitor', password: 'page-visitor-pass-1' }, { username: 'page-editor', role: 'editor', password: 'page-editor-pass-1' }, { username: 'page-pro', role: 'user-pro', password: 'page-pro-pass-1' }]);
  const projectDestination = await app.projects.create('admin', { title: 'Kernel evidence review' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const errors = [];
  const watch = (page) => { page.on('pageerror', (error) => errors.push(error.message)); page.setDefaultTimeout(15000); return page; };
  const signInAt = async (page, url, username, password) => {
    await page.goto(url);
    await page.fill('#username', username);
    await page.fill('#password', password);
    await page.getByRole('button', { name: /Sign in/ }).click();
  };

  // Signed out: the paper view's address leads to sign-in and back to it.
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const admin = watch(await desk.newPage());
  const readerReady = (page, number) => page.waitForFunction((value) => document.querySelector('.reader-page-input')?.value === value && !document.querySelector('.reader-page-input').disabled, String(number), { timeout: 20000 });
  await signInAt(admin, `${origin}/paper/${kernel.id}?view=paper`, 'admin', 'paper-page-password');
  await admin.waitForURL(`${origin}/paper/${kernel.id}?view=paper`);
  await admin.locator('#paper-reader-host .reader-viewer-container canvas').first().waitFor({ timeout: 20000 });
  assert.equal(await admin.title(), 'Blind super-resolution kernel estimation using an internal GAN · Paper · LitraLib');
  // Ask comes first for accounts that may chat with Pi. Starters only fill the composer: no request is used.
  assert.deepEqual(await admin.locator('.paper-panel-tabs [role=tab]').allTextContents(), ['Ask', 'Notes', 'Discussion']);
  assert.equal(await admin.getByRole('tab', { name: 'Ask' }).getAttribute('aria-selected'), 'true');
  const askPanel = admin.getByRole('tabpanel', { name: 'Ask' });
  await askPanel.getByText(/of 50 left this week/).waitFor();
  assert.equal(await askPanel.getByRole('group', { name: 'Starter questions' }).getByRole('button').count(), 4);
  assert.equal(await askPanel.getByRole('button', { name: 'Send' }).isDisabled(), true, 'nothing to send yet');
  await askPanel.getByRole('button', { name: 'Explain the method step by step.' }).click();
  assert.equal(await askPanel.getByLabel('Your question').inputValue(), 'Explain the method step by step.');
  assert.equal(piPrompts.length, 0, 'a starter sends nothing');
  await askPanel.getByText('50 of 50 left this week').waitFor();
  // A passage selected in the PDF is quoted above the composer and sent with the question.
  await admin.locator('.page[data-page-number="1"] .textLayer span').first().waitFor();
  await admin.evaluate(() => {
    const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((node) => node.textContent.trim().length > 3);
    const range = document.createRange(); range.selectNodeContents(span);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
  });
  await admin.locator('.reader-selection-tools').waitFor({ state: 'visible' });
  assert.equal(await admin.locator('.reader-selection-tools > :is(button, select, .slide-menu):visible').count(), 3, 'selection bar: colour, Highlight, More');
  await (await selectionItem(admin, 'Ask Pi about the selected text')).click();
  await askPanel.getByText('Quoting p.1').waitFor();
  assert.equal(await askPanel.getByLabel('Your question').evaluate((node) => node === document.activeElement), true, 'focus moves to the question');
  // The personal model preference is offered here too and sent with the question.
  const picker = askPanel.getByLabel('Model for paper questions');
  await picker.selectOption('luna');
  const asked = admin.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith(`/api/papers/${kernel.id}/pi`));
  await askPanel.getByRole('button', { name: 'Send' }).click();
  assert.equal((await asked).postDataJSON().modelChoice, 'luna');
  const answer = askPanel.locator('.paper-ask-message.answer');
  await answer.waitFor();
  await askPanel.getByText('49 of 50 left this week').waitFor();
  assert.equal(piPrompts.length, 1);
  assert.match(piPrompts[0], /Passage from p\.1:\n> /);
  assert.equal(await askPanel.getByText('Quoting p.1').count(), 0, 'the quote is cleared after sending');
  assert.equal(await askPanel.locator('.paper-ask-message.question blockquote').count(), 1, 'the sent question shows its quote');
  assert.equal(await askPanel.getByRole('group', { name: 'Starter questions' }).isVisible(), false);
  // The answer's matching paragraph links to page 3; the generic one has no marker. The link moves the open reader.
  assert.deepEqual(await answer.locator('p').evaluateAll((nodes) => nodes.map((node) => node.querySelector('.paper-page-marker')?.textContent ?? '')), ['p.3', '']);
  await admin.screenshot({ path: path.join(output, 'paper-view-ask-1440.png') });
  await answer.getByRole('button', { name: 'Show page 3' }).click();
  await readerReady(admin, 3);
  assert.equal(admin.url(), `${origin}/paper/${kernel.id}?view=paper`, 'the marker moved the reader without reloading');
  // Save to notes: the answer opens as a page note on its cited page, marked as Pi's words, for the reader to save.
  await answer.getByRole('button', { name: 'Save this answer as a page note' }).click();
  const noteEditor = admin.getByRole('tabpanel', { name: 'Notes' }).locator('.reader-note-editor');
  await noteEditor.waitFor();
  assert.match(await noteEditor.locator('h4').innerText(), /page note · Page 3/);
  assert.match(await noteEditor.locator('textarea').inputValue(), /^Pi \(Ask\): KernelGAN trains an image-specific GAN/);
  await noteEditor.getByRole('button', { name: 'Cancel annotation editing' }).click();
  await admin.getByRole('tab', { name: 'Ask' }).click();
  // @ brings in another library paper: typing @ opens a search; the chosen paper goes with the question.
  const askInput = askPanel.getByLabel('Your question');
  await askInput.fill('Compare the two approaches ');
  await askInput.press('End');
  await askInput.pressSequentially('@');
  const paperSearch = askPanel.getByLabel('Find a library paper');
  await paperSearch.waitFor();
  assert.equal(await paperSearch.evaluate((node) => node === document.activeElement), true, 'focus moves to the search');
  assert.equal(await askInput.inputValue(), 'Compare the two approaches ', 'the typed @ is not kept');
  await paperSearch.fill('Zero-shot');
  await askPanel.getByRole('button', { name: /Zero-shot super-resolution using deep internal learning/ }).click();
  await askPanel.getByRole('group', { name: 'Library papers in this question' }).getByText('Zero-shot super-resolution using deep internal learning (2018)').waitFor();
  assert.equal(await askPanel.getByRole('button', { name: /^Blind super-resolution/ }).count(), 0, 'the open paper is not offered');
  const comparing = admin.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith(`/api/papers/${kernel.id}/pi`));
  await askPanel.getByRole('button', { name: 'Send' }).click();
  assert.deepEqual((await comparing).postDataJSON().contextPaperIds, [neighbour.id]);
  await askPanel.getByText('48 of 50 left this week').waitFor();
  assert.match(piPrompts.at(-1), /OTHER LIBRARY PAPERS JSON/);
  assert.match(piPrompts.at(-1), /Zero-shot super-resolution using deep internal learning/);
  await askPanel.locator('.paper-ask-message.question .paper-ask-with', { hasText: 'With Zero-shot super-resolution using deep internal learning' }).waitFor();
  assert.equal(await askPanel.getByRole('group', { name: 'Library papers in this question' }).isVisible(), false, 'chips are cleared after sending');
  // typing / opens the menu; Enter picks Critique; chip shows; send posts skill critique.
  const skillMenu = askPanel.getByRole('listbox', { name: 'Skills' });
  await askInput.fill('Why /not here');
  assert.equal(await skillMenu.isVisible(), false, '/ opens the menu only as the first character');
  await askInput.fill('');
  await askInput.pressSequentially('/');
  await skillMenu.waitFor();
  assert.deepEqual(await skillMenu.getByRole('option').locator('.ask-skill-label').allTextContents(), ['Critique the limitations', 'Map the lineage of prior work, as a table', 'Lay out the key gaps in a table', 'Explain it simply', 'Explain the hard terms', "What I'd need to reproduce it", 'Compare with the papers I brought in', 'Remember a preference']);
  const activeOption = () => askInput.evaluate((node) => document.getElementById(node.getAttribute('aria-activedescendant'))?.querySelector('.ask-skill-label').textContent);
  assert.equal(await activeOption(), 'Critique the limitations');
  await askInput.press('ArrowDown');
  assert.equal(await activeOption(), 'Map the lineage of prior work, as a table');
  assert.equal(await skillMenu.locator('[aria-selected="true"]').count(), 1);
  await askInput.press('ArrowUp');
  await askInput.press('Escape');
  assert.equal(await skillMenu.isVisible(), false, 'Esc closes the menu');
  assert.equal(await admin.locator('#paper-side').isVisible(), true, 'Esc closes only the menu');
  await askInput.fill('');
  await askInput.pressSequentially('/cri');
  assert.equal(await skillMenu.getByRole('option').count(), 1, 'what follows / filters the skills');
  await askInput.press('Enter');
  const skillChip = askPanel.locator('.ask-skill-chip');
  await skillChip.waitFor();
  assert.match(await skillChip.innerText(), /^Critique the limitations/);
  assert.equal(await skillMenu.isVisible(), false);
  assert.equal(await askInput.inputValue(), '', 'the typed /cri is replaced by the chip');
  assert.equal(await askPanel.getByRole('button', { name: 'Send' }).isDisabled(), false, 'a skill may go without text');
  await askPanel.getByRole('button', { name: 'Remove Critique the limitations' }).click();
  assert.equal(await skillChip.count(), 0, 'the × removes the chip');
  assert.equal(await askPanel.getByRole('button', { name: 'Send' }).isDisabled(), true);
  await askInput.pressSequentially('/');
  await skillMenu.getByRole('option', { name: /Critique the limitations/ }).click();
  await skillChip.waitFor();
  await askInput.fill('Where does it break?');
  const skilled = admin.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith(`/api/papers/${kernel.id}/pi`));
  await askPanel.getByRole('button', { name: 'Send' }).click();
  const skillBody = (await skilled).postDataJSON();
  assert.equal(skillBody.skill, 'critique');
  assert.equal(skillBody.message, '/critique Where does it break?');
  assert.equal(skillBody.instruction, undefined, 'only the id is sent');
  await askPanel.getByText('47 of 50 left this week').waitFor();
  assert.match(piPrompts.at(-1), /TASK \(fixed LitraLib skill\): Critique the paper's limitations[^\n]*\nUSER QUESTION:\nWhere does it break\?$/);
  assert.equal(await skillChip.count(), 0, 'the chip is cleared after sending');
  const skillQuestionShown = askPanel.locator('.paper-ask-message.question').last();
  assert.equal(await skillQuestionShown.locator('.paper-ask-skill-used').innerText(), 'Critique the limitations');
  assert.equal(await skillQuestionShown.locator('p:not(.paper-ask-skill-used)').innerText(), 'Where does it break?');
  // an answer with a markdown table renders a table element; its cells are text, never markup.
  const tableAnswer = askPanel.locator('.paper-ask-message.answer').last();
  const answerTable = tableAnswer.locator('table.paper-ask-table');
  await answerTable.waitFor();
  assert.deepEqual(await answerTable.locator('th').allTextContents(), ['Limitation', 'Why it matters', 'Page']);
  assert.equal(await answerTable.locator('tbody tr').count(), 2);
  assert.equal(await answerTable.locator('tbody tr').first().locator('td').last().innerText(), '[p.3]');
  assert.match(await answerTable.locator('tbody tr').first().locator('td').nth(1).innerText(), /<img src=x onerror=/);
  assert.equal(await tableAnswer.locator('img').count(), 0);
  assert.equal(await admin.evaluate(() => window.__askTableInjected), undefined);
  assert.equal(await tableAnswer.locator('p').first().innerText(), 'Limitations the paper names:');
  await admin.screenshot({ path: path.join(output, 'paper-view-ask-skill-1440.png') });
  // /remember always show equations saves memory and does not start a Pi job.
  const piPosts = [];
  const countPi = (request) => { if (request.method() === 'POST' && request.url().endsWith(`/api/papers/${kernel.id}/pi`)) piPosts.push(request.url()); };
  admin.on('request', countPi);
  const promptsBefore = piPrompts.length;
  // A skill id typed in full and sent straight away is still that skill: /remember alone only shows its chip.
  await askInput.fill('/remember');
  await askPanel.getByRole('button', { name: 'Send' }).click();
  await skillChip.waitFor();
  assert.match(await skillChip.innerText(), /^Remember a preference/);
  assert.equal(await askInput.inputValue(), '');
  await askPanel.getByRole('button', { name: 'Remove Remember a preference' }).click();
  await askInput.pressSequentially('/remember always show equations');
  assert.match(await skillChip.innerText(), /^Remember a preference/);
  assert.equal(await askInput.inputValue(), 'always show equations');
  await askPanel.getByText('Saved to your memory for your own answers · no Pi request').waitFor();
  const remembered = admin.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/reading-preferences/memory'));
  await askPanel.getByRole('button', { name: 'Send' }).click();
  assert.deepEqual((await remembered).postDataJSON(), { text: 'always show equations' });
  await admin.locator('#paper-toast', { hasText: 'Remembered' }).waitFor();
  await askPanel.getByText('47 of 50 left this week').waitFor();
  assert.equal(await skillChip.count(), 0);
  assert.equal(await askInput.inputValue(), '');
  admin.off('request', countPi);
  assert.deepEqual(piPosts, [], 'no Pi job');
  assert.equal(piPrompts.length, promptsBefore);
  const memory = (await (await admin.request.get(`${origin}/api/reading-preferences`)).json()).data.memory;
  assert.deepEqual(memory.map((item) => item.text), ['always show equations']);
  await admin.request.delete(`${origin}/api/reading-preferences/memory/${memory[0].id}`, { headers: { Origin: origin } });
  // A partial "/cri" is never sent to Pi as a question: Ctrl+Enter with the menu open picks the highlighted skill, and
  // Send (or Ctrl+Enter) with the menu closed reopens it filtered, or says "Pick a skill" when nothing matches.
  admin.on('request', countPi);
  const partialPrompts = piPrompts.length;
  await askInput.fill('');
  await askInput.pressSequentially('/cri');
  await skillMenu.waitFor();
  await askInput.press('Control+Enter');
  await skillChip.waitFor();
  assert.match(await skillChip.innerText(), /^Critique the limitations/, 'Ctrl+Enter picks the highlighted skill');
  assert.equal(await askInput.inputValue(), '');
  await askPanel.getByRole('button', { name: 'Remove Critique the limitations' }).click();
  await askInput.pressSequentially('/cri');
  await askInput.press('Escape');
  assert.equal(await skillMenu.isVisible(), false);
  await askInput.press('Control+Enter');
  await skillMenu.waitFor();
  assert.equal(await skillMenu.getByRole('option').count(), 1, 'the menu reopens filtered to /cri');
  assert.equal(await skillChip.count(), 0, 'Ctrl+Enter with the menu closed only reopens it');
  await askPanel.locator('.paper-ask-status', { hasText: 'Pick a skill' }).waitFor();
  await askInput.press('Escape');
  await askPanel.getByRole('button', { name: 'Send' }).click();
  await skillMenu.waitFor();
  assert.equal(await askInput.inputValue(), '/cri', 'the typed text stays');
  await askInput.fill('/zzz');
  await askPanel.getByRole('button', { name: 'Send' }).click();
  await askPanel.locator('.paper-ask-status', { hasText: 'Pick a skill' }).waitFor();
  assert.equal(await skillMenu.isVisible(), false, 'nothing matches /zzz');
  await askInput.fill('');
  // /remember longer than the 300-character memory limit says only the start was kept.
  await askInput.pressSequentially('/remember ');
  await askInput.fill('x'.repeat(350));
  const rememberedLong = admin.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/reading-preferences/memory'));
  await askPanel.getByRole('button', { name: 'Send' }).click();
  await rememberedLong;
  await admin.locator('#paper-toast', { hasText: 'Remembered (first 300 characters)' }).waitFor();
  admin.off('request', countPi);
  assert.deepEqual(piPosts, [], 'no Pi job for a partial skill or /remember');
  assert.equal(piPrompts.length, partialPrompts);
  const longMemory = (await (await admin.request.get(`${origin}/api/reading-preferences`)).json()).data.memory;
  assert.deepEqual(longMemory.map((item) => item.text.length), [300]);
  await admin.request.delete(`${origin}/api/reading-preferences/memory/${longMemory[0].id}`, { headers: { Origin: origin } });
  // Notes: the reader's private annotations, docked in the panel; a highlight is kept as evidence in a map.
  const mapResponse = await admin.request.post(`${origin}/api/research/workspaces`, { headers: { Origin: origin }, data: { question: 'Which kernels can KernelGAN estimate?', subquestions: [], paperIds: [], answer: '', nextSteps: '', findings: [] } });
  const map = (await mapResponse.json()).data;
  await admin.getByRole('tab', { name: 'Notes' }).click();
  const notesTab = admin.getByRole('tabpanel', { name: 'Notes' });
  await notesTab.getByText('No annotations on this PDF version yet.').waitFor();
  assert.equal(await admin.locator('#paper-reader-host .reader-notes-toggle').count(), 0, 'no second annotations button over the PDF');
  const highlighted = await admin.evaluate(() => {
    const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((node) => node.textContent.trim().length > 3);
    const range = document.createRange(); range.selectNodeContents(span);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    return span.textContent.trim();
  });
  await admin.getByRole('button', { name: 'Highlight selected text', exact: true }).click();
  await notesTab.locator('.reader-note-card').waitFor();
  assert.equal(await notesTab.locator('.reader-note-card blockquote').innerText(), highlighted);
  await notesTab.getByRole('button', { name: 'Keep this passage as evidence in a research map' }).click();
  const keepBox = notesTab.getByRole('region', { name: 'Keep as evidence' });
  await keepBox.getByText('Save to a research topic', { exact: true }).click();
  await keepBox.getByRole('button', { name: 'Save passage', exact: true }).click();
  await keepBox.getByText('Saved to the research topic.', { exact: true }).waitFor();
  const keptProjectEvidence = await (await admin.request.get(`${origin}/api/projects/${projectDestination.id}/topics/${projectDestination.rootId}/evidence`)).json();
  assert.equal(keptProjectEvidence.data[0].quote, highlighted);
  assert.equal(keptProjectEvidence.data[0].page, 1);
  await keepBox.getByLabel('Research map').waitFor();
  assert.equal(await keepBox.getByLabel('Research map').inputValue(), map.id);
  await keepBox.getByRole('button', { name: 'Keep', exact: true }).click();
  await keepBox.getByText(/Kept in “Which kernels can KernelGAN estimate\?” · 1 passage\./).waitFor();
  assert.equal(await keepBox.getByRole('link', { name: 'Open map' }).getAttribute('href'), `/research.html?id=${map.id}`);
  await admin.screenshot({ path: path.join(output, 'paper-view-notes-1440.png') });
  const keptMap = (await (await admin.request.get(`${origin}/api/research/workspaces/${map.id}`)).json()).data;
  assert.equal(keptMap.findings.length, 1);
  assert.equal(keptMap.findings[0].evidence.quote, highlighted);
  assert.equal(keptMap.findings[0].evidence.source.page, 1);
  assert.equal(keptMap.findings[0].evidence.state, 'current');
  // Keeping it again is refused with a reason.
  await notesTab.getByRole('button', { name: 'Keep this passage as evidence in a research map' }).click();
  await keepBox.getByRole('button', { name: 'Keep', exact: true }).click();
  await keepBox.getByText('This passage is already kept in that map.').waitFor();
  await keepBox.getByRole('button', { name: 'Cancel' }).click();
  // The highlight shows the map it is kept in, linked.
  const keptLine = notesTab.locator('.reader-note-kept', { hasText: 'On map “Which kernels can KernelGAN estimate?”' });
  await keptLine.waitFor();
  assert.equal(await keptLine.locator('a').getAttribute('href'), `/research.html?id=${map.id}`);
  // Keep from the selection: one step highlights the passage and opens the map choice.
  const secondQuote = await admin.evaluate((first) => {
    const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((node) => node.textContent.trim().length > 3 && node.textContent.trim() !== first);
    const range = document.createRange(); range.selectNodeContents(span);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    return span.textContent.trim();
  }, highlighted);
  await (await selectionItem(admin, 'Highlight and keep as evidence in a research map')).click();
  await keepBox.getByLabel('Research map').waitFor();
  await keepBox.getByRole('button', { name: 'Keep', exact: true }).click();
  await keepBox.getByText(/Kept in “Which kernels can KernelGAN estimate\?” · 2 passages\./).waitFor();
  await keepBox.getByRole('button', { name: 'Done' }).click();
  await notesTab.locator('.reader-note-card', { hasText: secondQuote }).locator('.reader-note-kept').waitFor();
  // The research page shows the kept passages in that map.
  const research = watch(await desk.newPage());
  await research.goto(`${origin}/research.html?id=${map.id}`);
  await research.getByText('2 saved passages').waitFor();
  assert.equal(await research.locator('option', { hasText: `evidence: ${highlighted}` }).count() > 0, true, 'the passage is an evidence node in the map');
  await research.close();
  // Quoted discussion: a passage selected in the PDF starts a Discussion comment that quotes it; the passage
  // is then marked in the PDF, and clicking the mark opens the comment.
  await admin.evaluate(() => {
    const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((node) => node.textContent.includes('Research reading'));
    const range = document.createRange(); range.selectNodeContents(span);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
  });
  await (await selectionItem(admin, 'Comment for the lab on the selected text')).click();
  const discussionPanel = admin.getByRole('tabpanel', { name: 'Discussion' });
  const composerQuote = discussionPanel.locator('.community-compose-context .community-quote');
  await composerQuote.waitFor();
  assert.match(await composerQuote.innerText(), /p\.1[\s\S]*Research reading/);
  assert.equal(await discussionPanel.getByLabel('Community comment', { exact: true }).evaluate((node) => node === document.activeElement), true, 'focus moves to the comment');
  await discussionPanel.getByLabel('Community comment', { exact: true }).fill('Does this hold on real photos?');
  await discussionPanel.getByRole('button', { name: 'Post comment' }).click();
  const quotedComment = discussionPanel.locator('.community-comment', { hasText: 'Does this hold on real photos?' });
  await quotedComment.locator('.community-quote').waitFor();
  assert.equal(await discussionPanel.locator('.community-compose-context .community-quote').count(), 0, 'the composer is cleared');
  const mark = admin.locator('.page[data-page-number="1"] .reader-discussion-mark').first();
  await mark.waitFor();
  await admin.getByRole('tab', { name: 'Ask' }).click();
  await mark.scrollIntoViewIfNeeded();
  const markBox = await mark.boundingBox();
  await admin.mouse.click(markBox.x + markBox.width / 2, markBox.y + markBox.height / 2);
  await quotedComment.and(admin.locator('.community-comment-focus')).waitFor();
  assert.equal(await admin.getByRole('tab', { name: 'Discussion' }).getAttribute('aria-selected'), 'true');
  await admin.screenshot({ path: path.join(output, 'paper-view-quoted-1440.png') });
  await admin.getByRole('tab', { name: 'Discussion' }).click();
  await admin.getByRole('tabpanel', { name: 'Discussion' }).locator('.community-block').waitFor();
  const deskReader = await admin.locator('#paper-reader-host').boundingBox();
  const deskPanel = await admin.locator('#paper-side').boundingBox();
  assert.ok(deskPanel.x >= deskReader.x + deskReader.width - 1 && deskPanel.width >= 380, 'the panel sits beside the reader');
  assert.equal(await admin.locator('.paper-panel-dock').isVisible(), false);
  await admin.screenshot({ path: path.join(output, 'paper-view-1440.png') });
  // The reader's speech bubble selects the Discussion tab; Abstract and the reader's close return to the paper's
  // details in the library.
  await admin.getByRole('button', { name: 'Open community discussion' }).click();
  assert.equal(await admin.getByRole('tab', { name: 'Discussion' }).getAttribute('aria-selected'), 'true');
  await admin.getByRole('button', { name: /^Close reader/ }).click();
  await admin.waitForURL(`${origin}/#paper=${kernel.id}`);
  await admin.locator('#detail-panel').getByRole('button', { name: 'About this paper' }).waitFor();

  // A page marker's address opens the paper view at that page.
  await admin.goto(`${origin}/paper/${kernel.id}?view=paper&page=3`);
  await readerReady(admin, 3);
  await admin.getByRole('link', { name: 'Abstract' }).click();
  await admin.waitForURL(`${origin}/#paper=${kernel.id}`);

  // The library's own read links still work: a hash change inside the library reopens at its page; this
  // used to race with revealing the paper row, which closes the reader.
  await admin.goto(`${origin}/#read=${kernel.id}&page=3`);
  await readerReady(admin, 3);
  // A link followed while the library is still loading its papers waits for them, instead of reporting the paper
  // as unavailable (the list is held back here so the change lands in that gap).
  let release; const held = new Promise((resolve) => { release = resolve; });
  await admin.route(`${origin}/api/papers`, async (route) => { await held; await route.continue(); }, { times: 1 });
  await admin.goto('about:blank');
  await admin.goto(`${origin}/#paper=${kernel.id}`, { waitUntil: 'load' });
  await admin.waitForFunction(() => !document.querySelector('#app').hidden);
  await admin.evaluate((id) => { location.hash = `#read=${id}&page=2`; }, kernel.id);
  release();
  await readerReady(admin, 2);
  await admin.goto(`${origin}/#read=${kernel.id}&page=3`);
  await readerReady(admin, 3);
  await admin.evaluate((id) => { location.hash = `#read=${id}&page=2`; }, kernel.id);
  await readerReady(admin, 2);

  // Phones and tablets: the reader takes the width; the tools open as a bottom sheet from the dock.
  for (const width of [390, 768]) {
    const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1024 }, reducedMotion: 'reduce', storageState: await desk.storageState() });
    const phone = watch(await context.newPage());
    await phone.goto(`${origin}/paper/${kernel.id}?view=paper`);
    await phone.locator('#paper-reader-host .reader-viewer-container canvas').first().waitFor({ timeout: 20000 });
    assert.equal(await phone.locator('#paper-side').isVisible(), false, `${width}px: sheet closed`);
    // Ask in the sheet: the saved answer's marker closes the sheet and moves the reader.
    await phone.locator('.paper-panel-dock').getByRole('button', { name: 'Ask' }).click();
    await phone.locator('#paper-side').getByRole('button', { name: 'Show page 3' }).first().click();
    await phone.waitForFunction(() => !document.body.classList.contains('paper-panel-open'));
    await readerReady(phone, 3);
    const dockButton = phone.locator('.paper-panel-dock').getByRole('button', { name: 'Discussion' });
    await dockButton.click();
    await phone.locator('#paper-side').getByRole('tabpanel', { name: 'Discussion' }).locator('.community-block').waitFor();
    assert.equal(await phone.locator('#paper-side').isVisible(), true, `${width}px: sheet open`);
    const sheet = await phone.locator('#paper-side').boundingBox();
    assert.ok(sheet.y > 100 && Math.abs(sheet.y + sheet.height - (width < 500 ? 844 : 1024)) <= 1, `${width}px: sheet at the bottom`);
    await phone.screenshot({ path: path.join(output, `paper-view-${width}-sheet.png`) });
    await phone.keyboard.press('Escape');
    await phone.waitForFunction(() => !document.body.classList.contains('paper-panel-open'));
    assert.equal(await dockButton.evaluate((node) => node === document.activeElement), true, `${width}px: focus returns to the dock`);
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${width}px paper view: horizontal overflow ${overflow}px`);
    await phone.screenshot({ path: path.join(output, `paper-view-${width}.png`) });
    // Notes in the sheet: commenting on a selection opens the sheet on Notes with the comment field focused;
    // going to that note's page closes the sheet again.
    await phone.locator('.page[data-page-number="3"] .textLayer span').first().waitFor();
    await phone.evaluate(() => {
      const span = [...document.querySelectorAll('.page[data-page-number="3"] .textLayer span')].find((node) => node.textContent.trim().length > 3);
      const range = document.createRange(); range.selectNodeContents(span);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    });
    await (await selectionItem(phone, 'Comment on selected text')).click();
    await phone.waitForFunction(() => document.body.classList.contains('paper-panel-open'));
    assert.equal(await phone.getByRole('tab', { name: 'Notes' }).getAttribute('aria-selected'), 'true', `${width}px: Notes selected`);
    assert.equal(await phone.locator('#paper-side .reader-note-editor textarea').evaluate((node) => node === document.activeElement), true, `${width}px: comment field focused`);
    await phone.locator('#paper-side .reader-note-editor textarea').fill(`Phone comment ${width}`);
    await phone.locator('#paper-side .reader-note-editor').getByRole('button', { name: 'Save annotation' }).click();
    const phoneNote = phone.locator('#paper-side .reader-note-card', { hasText: `Phone comment ${width}` });
    await phoneNote.waitFor();
    await phoneNote.getByRole('button', { name: 'Go to annotation on page 3' }).click();
    await phone.waitForFunction(() => !document.body.classList.contains('paper-panel-open'));
    await context.close();
  }

  // Unknown arXiv IDs say so; an unknown paper's view says it is not in the library.
  const missing = await admin.goto(`${origin}/abs/2401.99999`);
  assert.equal(missing.status(), 404);
  const unknownPaper = await admin.goto(`${origin}/paper/00000000-0000-4000-8000-00000000ffff?view=paper`);
  assert.equal(unknownPaper.status(), 200);
  await admin.getByRole('heading', { name: 'This paper is not in the library' }).waitFor();

  // A User without shared insights, an Editor, a User Pro and a Visitor.
  const userContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const user = watch(await userContext.newPage());
  await signInAt(user, `${origin}/paper/${kernel.id}?view=paper`, 'page-user', 'page-user-pass-1');
  await user.waitForURL(`${origin}/paper/${kernel.id}?view=paper`);
  // No Ask tab for accounts that cannot chat with Pi or cannot read insights here.
  const tabsFor = async (page) => {
    await page.goto(`${origin}/paper/${kernel.id}?view=paper`);
    await page.locator('#paper-tab-discussion').waitFor({ state: 'attached' });
    return page.locator('.paper-panel-tabs [role=tab]').allTextContents();
  };
  assert.deepEqual(await tabsFor(user), ['Notes', 'Discussion'], 'User: no Ask');
  // Another member sees the quoted passage marked on its page, and the quote in the discussion.
  await user.locator('.page[data-page-number="1"] .reader-discussion-mark').first().waitFor();
  await user.getByRole('tab', { name: 'Discussion' }).click();
  const userQuote = user.locator('.community-comment', { hasText: 'Does this hold on real photos?' }).locator('.community-quote');
  await userQuote.waitFor();
  assert.equal(await userQuote.locator('.community-quote-version').count(), 0, 'same PDF version');
  await userQuote.getByRole('button', { name: 'Show page 1' }).click();
  await readerReady(user, 1);
  // A replaced PDF: the passage is no longer marked, and its quote says it is from an earlier version.
  const uploadedAt = app.store.get(kernel.id).pdf.uploadedAt;
  app.store.get(kernel.id).pdf.uploadedAt = '2026-12-01T00:00:00.000Z';
  const anchorsLoaded = user.waitForResponse((response) => response.url().includes(`/api/papers/${kernel.id}/comments/anchors`));
  await user.reload();
  await anchorsLoaded;
  await user.locator('.page[data-page-number="1"] .textLayer span').first().waitFor();
  assert.equal(await user.locator('.reader-discussion-mark').count(), 0, 'no mark on a replaced PDF');
  await user.getByRole('tab', { name: 'Discussion' }).click();
  await user.locator('.community-comment', { hasText: 'Does this hold on real photos?' }).getByText('Earlier version of this PDF').waitFor();
  app.store.get(kernel.id).pdf.uploadedAt = uploadedAt;
  const others = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const editor = watch(await others.newPage());
  await signInAt(editor, `${origin}/paper/${kernel.id}?view=paper`, 'page-editor', 'page-editor-pass-1');
  await editor.waitForURL(`${origin}/paper/${kernel.id}?view=paper`);
  assert.deepEqual(await tabsFor(editor), ['Notes', 'Discussion'], 'Editor: insights but no Ask');
  await others.clearCookies();
  const pro = watch(await others.newPage());
  await signInAt(pro, `${origin}/paper/${kernel.id}?view=paper`, 'page-pro', 'page-pro-pass-1');
  await pro.waitForURL(`${origin}/paper/${kernel.id}?view=paper`);
  assert.deepEqual(await tabsFor(pro), ['Notes', 'Discussion'], 'User Pro while Admin does not share insights: no Ask');
  await others.close();
  const visitorContext = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const visitor = watch(await visitorContext.newPage());
  await signInAt(visitor, `${origin}/paper/${kernel.id}?view=paper`, 'page-visitor', 'page-visitor-pass-1');
  await visitor.waitForURL(`${origin}/paper/${kernel.id}?view=paper`);
  assert.deepEqual(await tabsFor(visitor), ['Discussion'], 'Visitor: no Ask and no Notes');
  // Visitors can open the uploaded PDF, so they see the quoted passage marked too, but cannot quote.
  await visitor.locator('.page[data-page-number="1"] .reader-discussion-mark').first().waitFor();
  assert.equal(await visitor.getByRole('button', { name: 'Comment for the lab on the selected text' }).count(), 0);
  await visitor.screenshot({ path: path.join(output, 'paper-view-visitor-390.png') });

  assert.deepEqual(errors, []);
  console.log(`PASS: paper view sign-in return, Ask, notes, quoted discussion, phones and tablets, User, Editor, User Pro and Visitor. Screenshots: ${output}`);
} finally {
  await browser?.close();
  await app.close?.();
  app.server.close();
}
