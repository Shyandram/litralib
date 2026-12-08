import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPaperlibServer } from '../src/server.mjs';
import { PaperFigures } from '../src/paper-figures.mjs';
import { collectPaperFigures, paperFigureList } from '../src/slides-figures.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { thumbnailFixtureJpeg } from './fixtures/thumbnail-jpeg.mjs';

const candidate = (label, page, caption = `${label}: caption.`) => ({ label, page, caption, width: 612, height: 792, cropTop: 0, cropBottom: 200 });
const rendered = (page, label) => ({ page, label, caption: `${label}: on page ${page}.`, jpeg: thumbnailFixtureJpeg() });

test('PaperFigures caches figures and none, and a new PDF fingerprint gives a new digest', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-paper-figures-'));
  try {
    const renders = [];
    let next = [rendered(2, 'Figure 1'), rendered(5, 'Figure 3')];
    const figures = new PaperFigures({ dir, render: async (bytes) => { renders.push(bytes.toString()); return next; } });
    const source = (fingerprint) => ({ fingerprint, load: async () => Buffer.from(fingerprint) });
    const first = await figures.get('paper-1', source('pdf:a.pdf:10'), { waitMs: 2000 });
    assert.equal(first.status, 'ready');
    assert.equal(first.digest, figures.digest('paper-1', 'pdf:a.pdf:10'));
    assert.deepEqual(first.figures, [{ n: 1, page: 2, label: 'Figure 1', caption: 'Figure 1: on page 2.' }, { n: 2, page: 5, label: 'Figure 3', caption: 'Figure 3: on page 5.' }]);
    assert.deepEqual(await figures.image(first.digest, 2), thumbnailFixtureJpeg());
    for (const bad of [0, 3, '1/../x', 1.5]) assert.equal(await figures.image(first.digest, bad), null, `no image ${bad}`);
    assert.equal(await figures.image('../etc', 1), null);
    // Cached on disk: a new instance (a restart) reads it without rendering.
    const again = new PaperFigures({ dir, render: async () => { throw new Error('must not render'); } });
    assert.deepEqual((await again.get('paper-1', source('pdf:a.pdf:10'))).figures, first.figures);
    assert.deepEqual(renders, ['pdf:a.pdf:10']);

    // A new PDF: a new digest, rendered again; the old digest's images are another address.
    next = [];
    const replaced = await figures.get('paper-1', source('pdf:b.pdf:20'), { waitMs: 2000 });
    assert.deepEqual(replaced, { status: 'none' });
    assert.notEqual(figures.digest('paper-1', 'pdf:b.pdf:20'), first.digest);
    assert.deepEqual(await figures.get('paper-1', source('pdf:b.pdf:20'), { waitMs: 2000 }), { status: 'none' });
    assert.deepEqual(renders, ['pdf:a.pdf:10', 'pdf:b.pdf:20'], 'a PDF without figures is remembered, not re-rendered');
    assert.notEqual(figures.digest('paper-2', 'pdf:a.pdf:10'), first.digest, 'the digest covers the paper too');

    // A failure is not cached on disk and is retried after the wait.
    let now = 1000;
    const failing = new PaperFigures({ dir, now: () => now, render: async () => { throw new Error('broken PDF'); } });
    assert.deepEqual(await failing.get('paper-3', source('pdf:c.pdf:1'), { waitMs: 2000 }), { status: 'unavailable' });
    assert.deepEqual(await failing.get('paper-3', source('pdf:c.pdf:1'), { waitMs: 2000 }), { status: 'unavailable' });
    failing.render = async () => [rendered(1, 'Figure 1')];
    now += 7 * 60 * 60_000;
    assert.equal((await failing.get('paper-3', source('pdf:c.pdf:1'), { waitMs: 2000 })).status, 'ready');
    assert.deepEqual(await figures.get('paper-4', source('pdf:d.pdf:1')), { status: 'pending' }, 'no wait: pending while it renders');
    await figures.queue;
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('extractPaperFigures keeps one figure per page+label in page order', () => {
  const list = paperFigureList([
    candidate('Figure 3', 5), candidate('Figure 1', 1), candidate('Figure 2', 3, 'Figure 2: first.'),
    candidate('Figure 2', 3, 'Figure 2: repeated caption block.'), candidate('Figure 4', 5), candidate('Figure 2', 9),
  ]);
  assert.deepEqual(list.map((item) => `${item.label}@${item.page}`), ['Figure 1@1', 'Figure 2@3', 'Figure 3@5', 'Figure 4@5', 'Figure 2@9']);
  assert.equal(list[1].caption, 'Figure 2: first.', 'the first caption of a page+label is kept');
  assert.deepEqual(paperFigureList([]), []);
});

test('figures route refuses a person who cannot read the PDF', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-paper-figures-server-'));
  const renders = [];
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'figures-admin-password', renderThumbnail: async () => thumbnailFixtureJpeg(),
    onlinePdfReader: { get: async () => readerTestPdf(), close() {} },
    renderPaperFigures: async (bytes) => { renders.push(bytes.length); return [rendered(2, 'Figure 1'), rendered(4, 'Figure 2')]; } });
  try {
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const login = async (username, password) => (await fetch(`${origin}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
    const get = (session, url) => fetch(`${origin}${url}`, { headers: session ? { Cookie: session } : {} });
    const stored = await app.store.create({ title: 'Stored PDF fixture', authors: 'Fixture' });
    await fs.mkdir(app.config.pdfDir, { recursive: true });
    await fs.writeFile(path.join(app.config.pdfDir, 'stored.pdf'), readerTestPdf({ figures: true }));
    app.store.get(stored.id).pdf = { name: 'stored.pdf', storedName: 'stored.pdf', size: 1 };
    const online = await app.store.create({ title: 'Online PDF fixture', authors: 'Fixture', arxiv: '1909.06581' });
    const bare = await app.store.create({ title: 'No PDF fixture', authors: 'Fixture' });
    await app.store.persist();
    await app.settingsStore.createAccounts([{ username: 'fig-user', role: 'user', password: 'fig-user-pass-1' }, { username: 'fig-visitor', role: 'visitor', password: 'fig-visitor-pass-1' }]);
    const user = await login('fig-user', 'fig-user-pass-1'), visitor = await login('fig-visitor', 'fig-visitor-pass-1');
    assert.equal(app.settingsStore.data.piInsightsShared, false, 'insights are not shared: figures do not follow insight access');

    // Signed out, a Visitor on a paper whose only PDF is online (the reader refuses them too), and a paper without a
    // PDF: refused before any PDF is read or rendered.
    assert.equal((await get('', `/api/papers/${stored.id}/figures`)).status, 401);
    assert.equal((await get(visitor, `/api/papers/${online.id}/figures`)).status, 404);
    assert.equal((await get(visitor, `/api/papers/${online.id}/figures/1/image?v=${'0'.repeat(32)}`)).status, 404);
    assert.equal((await get(user, `/api/papers/${bare.id}/figures`)).status, 404);
    assert.equal((await get(user, `/api/papers/${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}/figures`)).status, 404);
    assert.deepEqual(renders, []);

    // Whoever may read the PDF gets its figures: a Visitor on the stored PDF, a plain User on the online one.
    const ready = (await (await get(visitor, `/api/papers/${stored.id}/figures`)).json()).data;
    assert.equal(ready.status, 'ready');
    const digest = app.paperFigures.digest(stored.id, 'pdf:stored.pdf:1');
    assert.deepEqual(ready.figures, [
      { n: 1, page: 2, label: 'Figure 1', caption: 'Figure 1: on page 2.', image: `/api/papers/${stored.id}/figures/1/image?v=${digest}` },
      { n: 2, page: 4, label: 'Figure 2', caption: 'Figure 2: on page 4.', image: `/api/papers/${stored.id}/figures/2/image?v=${digest}` },
    ]);
    const image = await get(visitor, ready.figures[1].image);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/jpeg');
    assert.equal((await get(visitor, `/api/papers/${stored.id}/figures/3/image?v=${digest}`)).status, 404);
    assert.equal((await get(visitor, `/api/papers/${stored.id}/figures/1/image?v=${'0'.repeat(32)}`)).status, 404, 'only the current figures are served');
    // An online PDF is made in the background (no wait in the request).
    let onlineStatus = (await (await get(user, `/api/papers/${online.id}/figures`)).json()).data.status;
    assert.equal(onlineStatus, 'pending');
    await app.paperFigures.queue;
    onlineStatus = (await (await get(user, `/api/papers/${online.id}/figures`)).json()).data.status;
    assert.equal(onlineStatus, 'ready');
    assert.equal(renders.length, 2);

    // A new PDF for the paper: the old image addresses stop working and the new PDF is rendered.
    app.store.get(stored.id).pdf = { name: 'stored.pdf', storedName: 'stored.pdf', size: 2 };
    assert.equal((await get(visitor, ready.figures[0].image)).status, 404, 'old figures are not served for a new PDF');
    const fresh = (await (await get(visitor, `/api/papers/${stored.id}/figures`)).json()).data;
    assert.notEqual(fresh.figures[0].image, ready.figures[0].image);
    assert.equal(renders.length, 3);
    assert.equal((await get(visitor, fresh.figures[0].image)).status, 200);
  } finally {
    await app.paperFigures.queue;
    app.server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a crop that throws makes the gallery unavailable and retried, never a cached none', async () => {
  const candidates = [candidate('Figure 1', 1), candidate('Figure 2', 3), candidate('Figure 3', 5)];
  const signal = AbortSignal.timeout(10_000);
  // A crop with no figure region (null) is skipped; that is not an error.
  assert.deepEqual((await collectPaperFigures(candidates, async (item) => item.page === 3 ? null : rendered(item.page, item.label), signal)).map((item) => item.label), ['Figure 1', 'Figure 3']);
  assert.deepEqual(await collectPaperFigures(candidates, async () => null, signal), []);
  // Any crop error (sandbox limit, timeout, crash, size limit) fails the whole gallery, even after good crops.
  const broken = (item) => { if (item.page === 5) throw new Error('The paper PDF could not be processed safely.'); return rendered(item.page, item.label); };
  await assert.rejects(collectPaperFigures(candidates, async (item) => broken(item), signal), /processed safely/);
  // Up to 12, in order.
  const many = Array.from({ length: 15 }, (_, index) => candidate(`Figure ${index + 1}`, index + 1));
  assert.equal((await collectPaperFigures(many, async (item) => rendered(item.page, item.label), signal)).length, 12);

  // Through the route: the failure reads unavailable (retried later), not none; nothing is written for it.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-paper-figures-fail-'));
  let crop = async (item) => broken(item);
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'figures-admin-password', renderThumbnail: async () => thumbnailFixtureJpeg(),
    renderPaperFigures: async () => collectPaperFigures(candidates, (item) => crop(item), AbortSignal.timeout(10_000)) });
  try {
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const session = (await fetch(`${origin}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'figures-admin-password' }) })).headers.get('set-cookie').split(';')[0];
    const status = async () => (await (await fetch(`${origin}/api/papers/${paper.id}/figures`, { headers: { Cookie: session } })).json()).data;
    const paper = await app.store.create({ title: 'Crop failure fixture', authors: 'Fixture' });
    await fs.mkdir(app.config.pdfDir, { recursive: true });
    await fs.writeFile(path.join(app.config.pdfDir, 'fail.pdf'), readerTestPdf({ figures: true }));
    app.store.get(paper.id).pdf = { name: 'fail.pdf', storedName: 'fail.pdf', size: 1 };
    assert.deepEqual(await status(), { status: 'unavailable', figures: [] });
    crop = async (item) => rendered(item.page, item.label);
    assert.deepEqual(await status(), { status: 'unavailable', figures: [] }, 'waits for the retry instead of rendering on every visit');
    assert.deepEqual(await fs.readdir(path.join(dir, 'paper-figures')).catch(() => []), [], 'no none and no partial gallery is stored');
    app.paperFigures.failed.clear();
    assert.equal((await status()).figures.length, 3, 'the retry renders the gallery');
  } finally {
    await app.paperFigures.queue;
    app.server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
