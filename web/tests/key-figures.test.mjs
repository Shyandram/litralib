import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { extractKeyFigure, keyFigureOrder } from '../src/slides-figures.mjs';
import { jpegDimensions } from '../src/slides-pdf.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { thumbnailFixtureJpeg } from './fixtures/thumbnail-jpeg.mjs';

const exec = promisify(execFile);
const candidate = (label, page, caption) => ({ label, page, caption, width: 612, height: 792, cropTop: 0, cropBottom: 200 });

test('the overview figure is the one the reading guide names, otherwise the best ranked', () => {
  const candidates = [candidate('Figure 1', 1, 'Teaser.'), candidate('Figure 2', 3, 'Restoration network architecture overview.'), candidate('Figure 3', 5, 'Ablation results.')];
  const summary = { tldr: 'A restoration network.', method: ['The architecture has two stages.'], results: [] };
  assert.equal(keyFigureOrder(candidates, summary)[0].label, 'Figure 1', 'Figure 1 leads when nothing points elsewhere');
  assert.equal(keyFigureOrder(candidates, { ...summary, readingGuide: ['Start with Fig. 3 for the ablation.', 'Figure 2 shows the network.'] })[0].label, 'Figure 3');
  assert.equal(keyFigureOrder(candidates, { ...summary, readingGuide: ['Figure 9 is in the appendix.'] })[0].label, 'Figure 1', 'an unknown figure falls back to the ranking');
  assert.deepEqual(keyFigureOrder([], summary), []);
});

// Final fix F4: the slides' comparison bonus does not change the paper page's key figure.
test('a state-of-the-art comparison figure does not outrank Figure 1 for the key figure', () => {
  const candidates = [candidate('Figure 1', 1, 'Teaser.'), { ...candidate('Figure 3', 11, 'Qualitative comparison with state-of-the-art methods.'), role: 'comparison', supplementary: false }];
  const summary = { tldr: 'A restoration network.', method: ['The architecture has two stages.'], results: [] };
  assert.deepEqual(keyFigureOrder(candidates, summary).map(item => item.label), ['Figure 1', 'Figure 3']);
});

test('the overview figure is an original page region rendered offline in the sandbox', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-key-figure-'));
  try {
    const sandbox = path.join(dir, 'sandbox');
    await exec('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', sandbox]);
    const summary = { tldr: 'Research architecture.', method: ['Extract features.'], results: [], readingGuide: ['Figure 2 shows the architecture.'] };
    const figure = await extractKeyFigure(readerTestPdf({ figures: true }), summary, { piSandboxCommand: sandbox });
    assert.equal(figure.label, 'Figure 2');
    assert.equal(figure.page, 2);
    assert.match(figure.caption, /^Figure 2: Research architecture/);
    assert.ok(jpegDimensions(figure.jpeg).width > 500);
    assert.equal(await extractKeyFigure(readerTestPdf(), summary, { piSandboxCommand: sandbox }), null, 'a PDF without figure captions has no overview figure');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('overview figures follow insight access, are cached per insight version, and remember papers without figures', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-key-figure-server-'));
  const renders = [];
  let nextFigure = { page: 3, label: 'Figure 2', caption: 'Figure 2: The network.', jpeg: thumbnailFixtureJpeg() };
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'key-figure-password', renderThumbnail: async () => thumbnailFixtureJpeg(),
    renderOverviewFigure: async (bytes, summary) => { renders.push(summary.tldr); return nextFigure; } });
  try {
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const login = async (username, password) => (await fetch(`${origin}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
    const get = (session, url) => fetch(`${origin}${url}`, { headers: { Cookie: session } });
    const paper = await app.store.create({ title: 'Key figure fixture', authors: 'Fixture', abstract: 'Abstract.' });
    await fs.mkdir(app.config.pdfDir, { recursive: true });
    await fs.writeFile(path.join(app.config.pdfDir, 'key.pdf'), readerTestPdf({ figures: true }));
    app.store.get(paper.id).pdf = { name: 'key.pdf', storedName: 'key.pdf', size: 1 };
    const bare = await app.store.create({ title: 'No PDF fixture', authors: 'Fixture' });
    await app.store.persist();
    const summary = { tldr: 'First insight.', method: ['Step.'], fingerprint: paperFingerprint(app.store.get(paper.id)), createdAt: '2026-11-01T00:00:00.000Z' };
    app.paperAssistant.data.sessions ??= {};
    app.paperAssistant.data.sessions[paper.id] = { pi: { summary } };
    app.paperAssistant.data.sessions[bare.id] = { pi: { summary: { ...summary } } };
    await app.settingsStore.createAccounts([{ username: 'fig-user', role: 'user', password: 'fig-user-pass-1' }, { username: 'fig-visitor', role: 'visitor', password: 'fig-visitor-pass-1' }]);
    const admin = await login('admin', 'key-figure-password'), user = await login('fig-user', 'fig-user-pass-1'), visitor = await login('fig-visitor', 'fig-visitor-pass-1');

    // Users without shared insights and Visitors are refused before any PDF is read or rendered.
    for (const session of [user, visitor]) {
      const refused = await get(session, `/api/papers/${paper.id}/key-figure`);
      assert.equal(refused.status, 403);
      assert.equal((await get(session, `/api/papers/${paper.id}/key-figure/image?v=0`)).status, 403);
      assert.equal((await (await get(session, `/api/papers/${paper.id}/page`)).json()).data.figure.available, false);
    }
    assert.deepEqual(renders, []);

    const page = (await (await get(admin, `/api/papers/${paper.id}/page`)).json()).data;
    assert.equal(page.figure.available, true);
    assert.equal((await (await get(admin, `/api/papers/${bare.id}/page`)).json()).data.figure.available, false, 'no PDF, no figure request');
    assert.equal((await get(admin, `/api/papers/${bare.id}/key-figure`)).status, 404);

    const ready = (await (await get(admin, `/api/papers/${paper.id}/key-figure`)).json()).data;
    assert.equal(ready.status, 'ready');
    assert.deepEqual(ready.figure, { page: 3, label: 'Figure 2', caption: 'Figure 2: The network.' });
    const image = await get(admin, ready.image);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/jpeg');
    assert.equal((await get(admin, `/api/papers/${paper.id}/key-figure/image?v=${'0'.repeat(32)}`)).status, 404, 'only the current figure is served');
    assert.equal((await (await get(admin, `/api/papers/${paper.id}/key-figure`)).json()).data.status, 'ready');
    assert.deepEqual(renders, ['First insight.'], 'cached after the first render');

    // A regenerated insight gets its own figure; the old image address stops working.
    summary.tldr = 'Second insight.';
    nextFigure = null;
    assert.equal((await (await get(admin, `/api/papers/${paper.id}/key-figure`)).json()).data.status, 'none');
    assert.equal((await get(admin, ready.image)).status, 404);
    assert.equal((await (await get(admin, `/api/papers/${paper.id}/key-figure`)).json()).data.status, 'none');
    assert.deepEqual(renders, ['First insight.', 'Second insight.'], 'a paper without figures is remembered, not re-rendered');

    // Once Admin shares insights, Users get the figure too; Visitors never.
    await app.settingsStore.setPiInsightsShared(true);
    assert.equal((await get(user, `/api/papers/${paper.id}/key-figure`)).status, 200);
    assert.equal((await get(visitor, `/api/papers/${paper.id}/key-figure`)).status, 403);
  } finally {
    await app.close?.();
    app.server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
