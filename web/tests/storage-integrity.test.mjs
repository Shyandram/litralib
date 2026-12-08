import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { LibraryStore, MAX_LIBRARY_PAPERS } from '../src/store.mjs';

async function library(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-integrity-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const config = { databaseFile: path.join(dir, 'library.json'), pdfDir: path.join(dir, 'pdfs') };
  const store = new LibraryStore(config); await store.initialize();
  return { store, config, dir };
}

test('Library-wide tags and account stars are not truncated to the per-paper tag limit', async t => {
  const { store, config } = await library(t);
  const first = await store.create({ title: 'Many topics', folders: Array.from({length:100}, (_,i) => `Topic ${i}`) });
  await store.create({ title: 'Another topic', folders: ['Topic 100'] });
  for (let i = 0; i < 101; i++) await store.setStarred(first.id, `account-${i}`, true);
  assert.equal(store.data.folders.length, 101);
  assert.equal(store.get(first.id).starredBy.length, 101);
  await store.renameFolder('Topic 100', 'Last topic');
  assert.equal(store.data.folders.length, 101);
  const reopened = new LibraryStore(config); await reopened.initialize();
  assert.equal(reopened.data.folders.length, 101);
  assert.equal(reopened.get(first.id).starredBy.length, 101);
  await reopened.setStarred(first.id, 'account-100', false);
  assert.equal(reopened.get(first.id).starredBy.length, 100);
});

test('Capacity is checked before create or aggregate import; existing oversized libraries can still open', async t => {
  const { store, config } = await library(t);
  store.data.papers = Array.from({ length: MAX_LIBRARY_PAPERS - 1 }, (_, i) => ({ id: crypto.randomUUID(), title: `Existing ${i}`, authors: 'A', year: '2026', folders: [], updatedAt: new Date().toISOString() }));
  await store.persist();
  await assert.rejects(store.importPapers([{ title: 'New one', authors: 'A', year: '2026' }, { title: 'New two', authors: 'A', year: '2026' }]), { code: 'LIBRARY_LIMIT_REACHED' });
  assert.equal(store.data.papers.length, MAX_LIBRARY_PAPERS - 1);
  await store.create({ title: 'Last available record' });
  await assert.rejects(store.create({ title: 'Too many' }), { code: 'LIBRARY_LIMIT_REACHED' });
  const reopened = new LibraryStore(config); await reopened.initialize();
  assert.equal(reopened.data.papers.length, MAX_LIBRARY_PAPERS);
  const old = JSON.parse(await fs.readFile(config.databaseFile));
  old.papers.push({ ...old.papers[0], id: crypto.randomUUID() });
  await fs.writeFile(config.databaseFile, JSON.stringify(old));
  const oversized = new LibraryStore(config); await oversized.initialize();
  assert.equal(oversized.data.papers.length, MAX_LIBRARY_PAPERS + 1);
  await assert.rejects(oversized.create({ title: 'Still too many' }), { code: 'LIBRARY_LIMIT_REACHED' });
});

test('Failed create, update, delete and detach leave memory, disk and attachment contents unchanged', async t => {
  const { store, config, dir } = await library(t);
  const paper = await store.create({ title: 'Original' });
  await fs.writeFile(path.join(config.pdfDir, 'original.pdf'), '%PDF-original');
  await store.setAttachment(paper.id, 'pdf', { name: 'original.pdf', storedName: 'original.pdf', size: 13 });
  const before = store.snapshot(), bytes = await fs.readFile(config.databaseFile);
  store.databaseFile = path.join(dir, 'missing', 'library.json');
  for (const operation of [() => store.create({ title: 'Failed' }), () => store.update(paper.id, { title: 'Changed' }), () => store.remove(paper.id), () => store.detachPdf(paper.id)]) {
    await assert.rejects(operation(), { code: 'ENOENT' });
    assert.deepEqual(store.snapshot(), before);
    assert.deepEqual(await fs.readFile(config.databaseFile), bytes);
    assert.equal(await fs.readFile(path.join(config.pdfDir, 'original.pdf'), 'utf8'), '%PDF-original');
  }
  store.databaseFile = config.databaseFile;
  await store.remove(paper.id);
  await assert.rejects(fs.stat(path.join(config.pdfDir, 'original.pdf')), { code: 'ENOENT' });
  const reopened = new LibraryStore(config); await reopened.initialize(); assert.equal(reopened.get(paper.id), null);
});

test('Concurrent mutations are isolated and a failed write does not poison the next operation', async t => {
  const { store } = await library(t);
  const paper = await store.create({ title: 'Concurrent', authors: 'A' });
  const persist = store.persist.bind(store); let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  store.persist = async options => {
    store.persist = persist;
    entered(); await new Promise(resolve => { release = resolve; });
    throw new Error('Injected write failure');
  };
  const rejected = assert.rejects(store.update(paper.id, { title: 'Must not leak' }), /Injected/);
  await waiting;
  assert.equal(store.get(paper.id).title, 'Concurrent');
  const next = store.update(paper.id, { authors: 'B' }); release(); await rejected; await next;
  assert.equal(store.get(paper.id).title, 'Concurrent'); assert.equal(store.get(paper.id).authors, 'B');
});

test('Restart retries journaled cleanup without deleting files referenced by a live paper', async t => {
  const { store, config } = await library(t);
  const paper = await store.create({ title: 'Keep attachment' });
  await fs.writeFile(path.join(config.pdfDir, 'keep.pdf'), 'keep');
  await fs.writeFile(path.join(config.pdfDir, 'orphan.pdf'), 'orphan');
  await store.setAttachment(paper.id, 'pdf', { name: 'keep.pdf', storedName: 'keep.pdf', size: 4 });
  store.data.pendingFileDeletes = ['keep.pdf', 'orphan.pdf']; await store.persist();
  const reopened = new LibraryStore(config); await reopened.initialize();
  assert.equal(await fs.readFile(path.join(config.pdfDir, 'keep.pdf'), 'utf8'), 'keep');
  await assert.rejects(fs.stat(path.join(config.pdfDir, 'orphan.pdf')), { code: 'ENOENT' });
  assert.equal(reopened.data.pendingFileDeletes, undefined);
});

test('HTTP attachment replacements keep prior bytes and metadata when commit fails, even with the same filename', async t => {
  const { createPaperlibServer } = await import('../src/server.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-upload-failure-'));
  const app = await createPaperlibServer({ dataDir: dir, password: 'upload-failure-password', pdfUploadEnabled: true });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const login = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'upload-failure-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const upload = (route, bytes) => fetch(origin + route, { method: route === '/api/papers/upload' ? 'POST' : 'PUT', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/pdf', 'X-File-Name': 'same-name.pdf' }, body: bytes });
  const response = await upload('/api/papers/upload', '%PDF-original'); assert.equal(response.status, 201);
  const paper = (await response.json()).data, before = app.store.snapshot(), persist = app.store.persist;
  app.store.persist = async () => { throw new Error('Injected commit failure'); };
  assert.equal((await upload(`/api/papers/${paper.id}/pdf`, '%PDF-replacement')).status, 500);
  assert.deepEqual(app.store.snapshot(), before);
  assert.equal(await fs.readFile(path.join(app.config.pdfDir, paper.pdf.storedName), 'utf8'), '%PDF-original');
  assert.deepEqual(await fs.readdir(app.config.pdfDir), [paper.pdf.storedName]);
  app.store.persist = persist;
  const replacement = await upload(`/api/papers/${paper.id}/pdf`, '%PDF-replacement'); assert.equal(replacement.status, 200);
  const updated = (await replacement.json()).data;
  assert.notEqual(updated.pdf.storedName, paper.pdf.storedName);
  assert.equal(await fs.readFile(path.join(app.config.pdfDir, updated.pdf.storedName), 'utf8'), '%PDF-replacement');
  await assert.rejects(fs.stat(path.join(app.config.pdfDir, paper.pdf.storedName)), { code: 'ENOENT' });
});

test('Concurrent HTTP creates and PDF imports recheck duplicates at commit time', async t => {
  const { createPaperlibServer } = await import('../src/server.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-duplicate-race-'));
  const app = await createPaperlibServer({ dataDir: dir, password: 'duplicate-race-password', pdfUploadEnabled: true });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const login = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'duplicate-race-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  for (const pdf of [false, true]) {
    const persist = app.store.persist.bind(app.store), transaction = app.store.transaction.bind(app.store);
    let release, entered, queued, count = 0;
    const writing = new Promise(resolve => { entered = resolve; });
    const pending = new Promise(resolve => { queued = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    app.store.persist = async options => {
      app.store.persist = persist;
      entered(); await gate;
      return persist(options);
    };
    app.store.transaction = operation => {
      if (++count === 2) queued();
      return transaction(operation);
    };
    const send = () => fetch(origin + (pdf ? '/api/papers/upload' : '/api/papers'), {
      method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': pdf ? 'application/pdf' : 'application/json', ...(pdf ? { 'X-File-Name': 'concurrent-upload.pdf' } : {}) },
      body: pdf ? '%PDF-concurrent' : JSON.stringify({ title: 'Concurrent metadata import', flagged: true }),
    });
    const first = send(); await writing;
    const second = send();
    try { await pending; } finally { release(); }
    const results = await Promise.all([first, second]);
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
    const duplicate = await results.find(result => result.status === 409).json();
    assert.equal(duplicate.error.code, 'DUPLICATE_PAPER');
    assert.equal(app.store.data.papers.length, pdf ? 2 : 1);
    if (!pdf) assert.equal((await results.find(result => result.status === 201).json()).data.flagged, true);
    app.store.transaction = transaction;
  }
  assert.equal((await fs.readdir(app.config.pdfDir)).length, 1);
});
