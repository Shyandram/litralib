import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startLocalLibrary } from '../local-server.mjs';
import { readerTestPdf } from '../../web/tests/fixtures/reader-pdf.mjs';

test('Local PDF imports, byte ranges and private notes survive a complete service restart', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-desktop-'));
  let library;
  try {
    library = await startLocalLibrary({ dataDir, port: 0 });
    const call = (route, options = {}) => fetch(library.origin + route, {
      ...options, headers: { Origin: library.origin, Cookie: library.cookie, ...options.headers },
    });
    assert.ok(library.cookie);
    assert.equal(library.application.server.address().address, '127.0.0.1');
    assert.equal((await fetch(library.origin + '/api/papers')).status, 401);
    const pdf = readerTestPdf();
    let response = await call('/api/papers/upload', {
      method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-File-Name': 'Local-paper.pdf' }, body: pdf,
    });
    assert.equal(response.status, 201);
    const paper = (await response.json()).data;
    response = await call(`/api/papers/${paper.id}/pdf`, { headers: { Range: 'bytes=0-4' } });
    assert.equal(response.status, 206); assert.equal(await response.text(), '%PDF-');
    const fingerprint = 'a'.repeat(32);
    const route = `/api/papers/${paper.id}/annotations?document=pdf&fingerprint=${fingerprint}`;
    response = await call(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'pdf', fingerprint, kind: 'note', page: 2, quote: '', comment: 'Revisit the method section', color: 'yellow', rects: [] }) });
    assert.equal(response.status, 201);
    const credential = await fs.readFile(path.join(dataDir, 'desktop-password'), 'utf8');
    assert.equal((await fs.stat(path.join(dataDir, 'desktop-password'))).mode & 0o777, 0o600);
    await library.close(); library = await startLocalLibrary({ dataDir, port: 0 });
    assert.equal(await fs.readFile(path.join(dataDir, 'desktop-password'), 'utf8'), credential);
    response = await call(`/api/papers/${paper.id}/pdf`);
    assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf);
    response = await call(route); assert.equal(response.status, 200);
    assert.equal((await response.json()).data.annotations[0].comment, 'Revisit the method section');
    response = await call('/api/papers/upload', { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: 'not a PDF' });
    assert.equal(response.status, 400);
  } finally { await library?.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('An occupied port fails explicitly instead of attaching the desktop to another server', async () => {
  const firstDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-port-a-'));
  const secondDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-port-b-'));
  const first = await startLocalLibrary({ dataDir: firstDir, port: 0 });
  try {
    await assert.rejects(startLocalLibrary({ dataDir: secondDir, port: first.application.server.address().port }), { code: 'EADDRINUSE' });
    assert.equal((await fetch(first.origin + '/api/health')).status, 200);
  } finally { await first.close(); await fs.rm(firstDir, { recursive: true, force: true }); await fs.rm(secondDir, { recursive: true, force: true }); }
});
