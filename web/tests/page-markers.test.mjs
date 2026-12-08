import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createPaperlibServer } from '../src/server.mjs';
import { FullTextIndex } from '../src/fulltext-index.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { matchPages, overviewPageMarkers, pageTerms } from '../src/page-markers.mjs';
import { kernelGanPages as pages } from './fixtures/kernelgan-pages.mjs';

test('page terms fold plurals, drop stopwords and keep decimal numbers', () => {
  const terms = pageTerms('The patches recur across scales; PSNR is 29.81 dB with the proposed method.');
  for (const term of ['patche', 'recur', 'scale', 'psnr', '29.81']) assert.ok(terms.has(term), term);
  for (const term of ['the', 'proposed', 'method', 'across', 'is']) assert.ok(!terms.has(term), term);
});

test('a paragraph gets a page only when that page clearly wins', () => {
  const found = matchPages([
    // Method paraphrases → page 3.
    'Train a GAN on the low-resolution test image alone: a deep linear generator downscales it while a fully convolutional patch discriminator tries to tell the patch distributions apart.',
    'After training, convolve the generator\'s linear layers into a single 13x13 kernel.',
    // Results with numbers → page 5.
    'On DIV2KRK, KernelGAN with ZSSR reaches 29.81 dB PSNR at x2, well above bicubic-trained EDSR (26.69 dB).',
    // Regularization → page 4.
    'A regularization loss keeps the kernel summing to one, centered, non-negative and with sparse boundaries.',
    // Too general to place.
    'This is a useful idea for practitioners who work on images.',
    // Spread across pages 3 and 5 evenly: no clear winner.
    'The discriminator, generator, DIV2KRK and PSNR all matter.',
  ], pages);
  assert.deepEqual(found, [3, 3, 5, 4, 0, 0]);
});

test('no pages or too few known words give no markers', () => {
  assert.deepEqual(matchPages(['A deep linear generator downscales the image.'], []), [0]);
  assert.deepEqual(matchPages(['Kernel.'], pages), [0]);
});

test('markers line up with the overview paragraphs the page shows', () => {
  const summary = {
    tldr: 'KernelGAN estimates the SR kernel of one image.',
    problem: ['  ', 'Deep SR networks trained on a fixed bicubic kernel perform poorly on real images whose downscaling kernel differs.'],
    method: ['Train a GAN on the low-resolution test image alone: a deep linear generator downscales it while a fully convolutional patch discriminator tries to tell the patch distributions apart.', 'Something general.'],
    results: 'On DIV2KRK, KernelGAN with ZSSR reaches 29.81 dB PSNR at x2, well above bicubic-trained EDSR (26.69 dB).',
  };
  assert.deepEqual(overviewPageMarkers(summary, pages), { problem: [1], method: [3, 0], results: [5] });
});

const summaryFixture = {
  tldr: 'KernelGAN estimates the SR kernel of one image.',
  problem: ['Deep SR networks trained on a fixed bicubic kernel perform poorly on real images whose downscaling kernel differs.'],
  method: ['Train a GAN on the low-resolution test image alone: a deep linear generator downscales it while a fully convolutional patch discriminator tries to tell the patch distributions apart.', 'Something general.'],
};

test('the paper page carries markers for insight readers when the PDF text is indexed', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-page-markers-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'page-marker-password',
    fulltext: { checkSandbox: async () => {}, extract: async () => ({ pages: pages.map((item) => item.body), truncated: false }) } });
  try {
    const paper = await app.store.create({ title: 'Marker fixture', authors: 'Fixture' });
    await fs.mkdir(app.config.pdfDir, { recursive: true });
    await fs.writeFile(path.join(app.config.pdfDir, 'm.pdf'), '%PDF-1.4\n%%EOF\n');
    app.store.get(paper.id).pdf = { name: 'm.pdf', storedName: 'm.pdf', size: 15 };
    const bare = await app.store.create({ title: 'Not indexed fixture', authors: 'Fixture' });
    await app.store.persist();
    await app.fulltext.refresh(paper.id);
    await app.fulltext.idle();
    app.paperAssistant.data.sessions ??= {};
    for (const item of [paper, bare]) app.paperAssistant.data.sessions[item.id] = { pi: { summary: { ...summaryFixture, fingerprint: paperFingerprint(app.store.get(item.id)) } } };
    await app.settingsStore.createAccounts([{ username: 'marker-user', role: 'user', password: 'marker-user-pass-1' }]);
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const login = async (username, password) => (await fetch(`${origin}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
    const pageData = async (session, id) => (await (await fetch(`${origin}/api/papers/${id}/page`, { headers: { Cookie: session } })).json()).data;
    const admin = await login('admin', 'page-marker-password');
    assert.deepEqual((await pageData(admin, paper.id)).insight.pages, { problem: [1], method: [3, 0], equations: [], readingGuide: [] });
    assert.deepEqual((await pageData(admin, bare.id)).insight.pages, {}, 'no indexed text, no markers');
    // A newly attached PDF that is not indexed yet: the old text's pages would point into the wrong document.
    app.store.get(paper.id).pdf = { name: 'other.pdf', storedName: 'other.pdf', size: 15 };
    assert.deepEqual((await pageData(admin, paper.id)).insight.pages, {});
    app.store.get(paper.id).pdf = { name: 'm.pdf', storedName: 'm.pdf', size: 15 };
    const user = await (await pageData(await login('marker-user', 'marker-user-pass-1'), paper.id)).insight;
    assert.equal(user.status, 'restricted');
    assert.equal(user.pages, undefined, 'markers follow insight access');
  } finally {
    await app.close?.();
    app.server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('the coverage script reports marked paragraphs from a data directory without changing it', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-marker-coverage-'));
  try {
    const index = new FullTextIndex({ file: path.join(dir, 'fulltext.sqlite') });
    await index.open();
    const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
    index.replace(ids[0], { source: 'stored', key: 'k1', pages: pages.map((item) => item.body) });
    index.replace(ids[1], { source: 'stored', key: 'k2', pages: pages.map((item) => item.body) });
    index.close();
    await fs.writeFile(path.join(dir, 'codex-sessions.json'), JSON.stringify({ sessions: {
      [ids[0]]: { pi: { summary: summaryFixture } },
      [ids[1]]: { pi: { summary: { problem: ['Something general about images.'] } } },
      [ids[2]]: { pi: { summary: summaryFixture } },
    } }));
    const before = await fs.readFile(path.join(dir, 'fulltext.sqlite'));
    const { stdout } = await promisify(execFile)(process.execPath, [new URL('../scripts/page-marker-coverage.mjs', import.meta.url).pathname, dir]);
    const report = JSON.parse(stdout);
    assert.equal(report.papersWithInsightAndText, 2);
    assert.equal(report.papersWithInsightButNoIndexedText, 1);
    assert.equal(report.papersWithAtLeastOneMarker, 1);
    assert.equal(report.paragraphs, 4);
    assert.equal(report.markedParagraphs, 2);
    assert.equal(report.markedParagraphPercent, 50);
    assert.deepEqual(report.byField.method, { paragraphs: 2, marked: 1, percent: 50 });
    assert.ok(before.equals(await fs.readFile(path.join(dir, 'fulltext.sqlite'))), 'the index file is unchanged');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
