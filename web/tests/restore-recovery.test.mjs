import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { createPaperlibServer } from '../src/server.mjs';
import { createSystemBackup } from '../src/system-backup.mjs';

const exec = promisify(execFile);
const serverUrl = new URL('../src/server.mjs', import.meta.url).href;
const password = 'fixture-backup-password';

test('startup rolls back an interrupted restore before loading any store', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-restore-crash-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const destination = path.join(dir, 'destination');
  const source = await createPaperlibServer({ dataDir: path.join(dir, 'source'), password });
  const original = await createPaperlibServer({ dataDir: destination, password });
  const storedName = 'shared-fixture.pdf';
  const oldPdf = Buffer.from('%PDF-1.7\noriginal');
  const newPdf = Buffer.from('%PDF-1.7\nincoming');
  let backup;
  try {
    for (const [app, title, content] of [[original, 'Original library', oldPdf], [source, 'Incoming library', newPdf]]) {
      const paper = await app.store.create({ title });
      await fs.writeFile(path.join(app.store.pdfDir, storedName), content);
      await app.store.attachPdf(paper.id, { storedName, name: 'fixture.pdf', size: content.length });
    }
    backup = await createSystemBackup(source, { includePdfFiles: true });
  } finally {
    await source.close();
    await original.close();
  }
  const backupFile = path.join(dir, 'backup.json');
  await fs.writeFile(backupFile, JSON.stringify(backup), { mode: 0o600 });

  const interrupted = `
    import fs from 'node:fs/promises';
    import { createPaperlibServer } from ${JSON.stringify(serverUrl)};
    const [dataDir, backupFile] = process.argv.slice(1);
    const app = await createPaperlibServer({ dataDir, password: ${JSON.stringify(password)} });
    app.settingsStore.replaceSnapshot = async () => process.exit(42);
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const signedIn = await fetch(origin + '/api/session', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password: ${JSON.stringify(password)} }) });
    headers.Cookie = signedIn.headers.get('set-cookie').split(';')[0];
    const backup = JSON.parse(await fs.readFile(backupFile, 'utf8'));
    await fetch(origin + '/api/admin/restore', { method: 'POST', headers, body: JSON.stringify({ confirm: 'RESTORE ALL DATA', backup }) });
  `;
  await assert.rejects(exec(process.execPath, ['--input-type=module', '-e', interrupted, destination, backupFile]), { code: 42 });
  const partiallyReplaced = JSON.parse(await fs.readFile(path.join(destination, 'library.json'), 'utf8'));
  assert.deepEqual(partiallyReplaced.papers.map(p => p.title), ['Incoming library'], 'the simulated exit occurred after the first replacement');
  assert.deepEqual(await fs.readFile(path.join(destination, 'pdfs', storedName)), newPdf);

  const recovered = await createPaperlibServer({ dataDir: destination, password });
  try {
    assert.deepEqual(recovered.store.list().map(p => p.title), ['Original library']);
    assert.deepEqual(await fs.readFile(path.join(recovered.store.pdfDir, storedName)), oldPdf);
  } finally { await recovered.close(); }
});

test('an attachment backup restores the weekly collection and the referenced PDF on a fresh server', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-bundle-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = await createPaperlibServer({
    dataDir: path.join(dir, 'source'), password,
    weekly: {
      now: () => Date.parse('2026-11-10T06:00:00Z'),
      search: async () => [{ arxiv: '2611.00001', title: 'Collected paper', authors: ['A. Writer'], published: '2026-11-07T08:00:00Z' }],
      preflight: async () => { throw new Error('Terra unavailable'); },
    },
  });
  const destination = await createPaperlibServer({ dataDir: path.join(dir, 'destination'), password });
  try {
    const contents = Buffer.from('%PDF-1.7\nsynthetic');
    const paper = await source.store.create({ title: 'Attached paper' });
    const storedName = `${paper.id}.pdf`;
    await fs.writeFile(path.join(source.store.pdfDir, storedName), contents);
    await source.store.attachPdf(paper.id, { storedName, name: 'attached.pdf', size: contents.length });
    await source.weekly.run().wait;
    const backup = await createSystemBackup(source, { includePdfFiles: true });
    assert.equal(backup.includesPdfFiles, true);
    assert.ok(backup.manifest.included.includes('weekly'));

    await new Promise(resolve => destination.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + destination.server.address().port;
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const signedIn = await fetch(origin + '/api/session', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password }) });
    headers.Cookie = signedIn.headers.get('set-cookie').split(';')[0];
    const result = await fetch(origin + '/api/admin/restore', { method: 'POST', headers, body: JSON.stringify({ confirm: 'RESTORE ALL DATA', backup }) });
    assert.equal(result.status, 200, await result.clone().text());
    assert.equal((await result.json()).data.pdfFilesChanged, true);
    assert.deepEqual(await fs.readFile(path.join(destination.store.pdfDir, storedName)), contents);
    assert.equal((await destination.weekly.collection('2026-W45')).total, 1);

    headers.Cookie = result.headers.get('set-cookie').split(';')[0];
    const inspected = await fetch(origin + '/api/admin/backup?includePdfFiles=true&inspect=true', { headers });
    assert.equal(inspected.status, 200);
    const { bytes, restoreBytes, exceedsLimit } = (await inspected.json()).data;
    assert.ok(restoreBytes > bytes);
    assert.equal(exceedsLimit, false);
    const download = await fetch(origin + '/api/admin/backup?includePdfFiles=true', { headers });
    assert.equal(download.status, 200);
    const archive = await download.json();
    assert.equal(archive.payload.attachments[0].name, storedName);
    archive.payload.attachments[0].sha256 = '0'.repeat(64);
    archive.checksum.value = createHash('sha256').update(JSON.stringify(archive.payload)).digest('hex');
    const rejection = await fetch(origin + '/api/admin/restore', { method: 'POST', headers, body: JSON.stringify({ confirm: 'RESTORE ALL DATA', backup: archive }) });
    assert.equal(rejection.status, 400);
    assert.match(await rejection.text(), /attachment checksum/);
    assert.deepEqual(await fs.readFile(path.join(destination.store.pdfDir, storedName)), contents);

    await fs.rm(path.join(destination.store.pdfDir, storedName));
    const missing = await fetch(origin + '/api/admin/backup?includePdfFiles=true', { headers });
    assert.equal(missing.status, 409);
    assert.match(await missing.text(), /missing or invalid attachment/);
  } finally {
    await destination.close();
    await source.close();
  }
});

test('a failed rollback blocks data access until startup recovery', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-rollback-failure-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const app = await createPaperlibServer({ dataDir, password });
  try {
    await app.store.create({ title: 'Backup edition' });
    const backup = await createSystemBackup(app);
    await app.store.create({ title: 'Current edition' });
    app.settingsStore.replaceSnapshot = async () => { throw new Error('Fixture: settings write failed'); };
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const signedIn = await fetch(origin + '/api/session', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password }) });
    headers.Cookie = signedIn.headers.get('set-cookie').split(';')[0];
    const result = await fetch(origin + '/api/admin/restore', { method: 'POST', headers, body: JSON.stringify({ confirm: 'RESTORE ALL DATA', backup }) });
    assert.equal(result.status, 500);
    assert.equal((await fetch(origin + '/api/papers', { headers })).status, 503);
    const status = await fetch(origin + '/api/admin/restore-status', { headers });
    assert.equal((await status.json()).data.recoveryRequired, true);
  } finally { await app.close(); }
  const recovered = await createPaperlibServer({ dataDir, password });
  try {
    assert.deepEqual(recovered.store.list().map(paper => paper.title).sort(), ['Backup edition', 'Current edition']);
  } finally { await recovered.close(); }
});

test('restore waits for a Project mutation whose client disconnects before the handler finishes', async t => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-restore-disconnected-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const app = await createPaperlibServer({ dataDir, password });
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  try {
    const project = await app.projects.create('admin', { title: 'Before restore' });
    const backup = await createSystemBackup(app);
    const originalPersist = app.projects.persist.bind(app.projects);
    const persisted = [];
    app.projects.persist = async snapshot => {
      await originalPersist(snapshot);
      persisted.push(snapshot.projects.find(item => item.id === project.id)?.papers.length);
    };
    const originalRead = app.weekly.intake.read.bind(app.weekly.intake);
    let blockCandidate = true;
    app.weekly.intake.read = async week => {
      if (!blockCandidate) return originalRead(week);
      blockCandidate = false;
      entered.resolve();
      await release.promise;
      return { papers: [{ arxiv: '2611.00001', title: 'Arrived before restore', version: 'v1', authors: [],
        published: '2026-11-07T08:00:00.000Z', url: 'https://arxiv.org/abs/2611.00001', pdfUrl: 'https://arxiv.org/pdf/2611.00001', matches: [] }] };
    };
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const signedIn = await fetch(origin + '/api/session', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password }) });
    headers.Cookie = signedIn.headers.get('set-cookie').split(';')[0];
    const request = new AbortController();
    const file = fetch(`${origin}/api/projects/${project.id}/topics/${project.rootId}/papers`, {
      method: 'POST', headers, signal: request.signal, body: JSON.stringify({ candidates: [{ week: '2026-W45', arxiv: '2611.00001' }] }),
    }).catch(error => error);
    await entered.promise;
    request.abort();
    assert.equal((await file).name, 'AbortError');
    const restore = fetch(origin + '/api/admin/restore', { method: 'POST', headers, body: JSON.stringify({ confirm: 'RESTORE ALL DATA', backup }) });
    let busy = false;
    for (let attempt = 0; attempt < 30 && !busy; attempt++) {
      const response = await fetch(origin + '/api/admin/restore-status', { headers });
      busy = (await response.json()).data?.restoring === true;
      if (!busy) await new Promise(resolve => setTimeout(resolve, 10));
    }
    release.resolve();
    const restored = await restore;
    assert.equal(restored.status, 200, await restored.clone().text());
    assert.equal(busy, true);
    assert.deepEqual(persisted, [1, 0], 'the disconnected mutation commits before the backup replaces it');
    assert.equal(app.projects.summary(app.projects.get('admin', project.id)).paperCount, 0);
  } finally {
    release.resolve();
    await app.close();
  }
});
