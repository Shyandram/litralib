import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createReaderServer } from '../server.mjs';
const note = (kind = 'underline') => ({
  id: crypto.randomUUID(),
  kind,
  page: 2,
  color: 'purple',
  quote: 'A selected passage',
  comment: 'Compare this result.',
  rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.03 }],
  createdAt: Date.now(),
  updatedAt: Date.now(),
});
test('Annotation service isolates sync workspaces, validates marks, retains data across restart and rejects stale writes', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'reader-sync-api-'));
  let server, base;
  const start = async () => {
    server = createReaderServer({ dataDir });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  const keyA = crypto.randomBytes(32).toString('base64url'),
    keyB = crypto.randomBytes(32).toString('base64url'),
    document = 'a'.repeat(64);
  const request = (key, method = 'GET', data, origin = base) =>
    fetch(`${base}/api/annotations/${document}`, {
      method,
      headers: {
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
        Origin: origin,
        ...(data ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
  try {
    await start();
    assert.equal((await request(null)).status, 401);
    const mark = note();
    let response = await request(keyA, 'PUT', {
      revision: 0,
      annotations: [mark],
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).revision, 1);
    assert.deepEqual(
      await (await request(keyB)).json(),
      { revision: 0, annotations: [] },
      'A second workspace cannot read the first workspace',
    );
    response = await request(keyA);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).annotations[0].kind, 'underline');
    assert.equal(
      (
        await request(
          keyA,
          'PUT',
          { revision: 1, annotations: [mark] },
          'https://unrelated.example',
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(keyA, 'PUT', {
          revision: 1,
          annotations: [
            { ...mark, rects: [{ x: 0.9, y: 0, width: 0.5, height: 0.1 }] },
          ],
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await request(keyA, 'PUT', {
          revision: 1,
          annotations: [{ ...mark, kind: 'executable' }],
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await request(keyA, 'PUT', {
          revision: 1,
          annotations: [mark],
          pdf: '%PDF-1.4',
        })
      ).status,
      400,
      'No PDF field is accepted',
    );
    assert.equal(
      (
        await request(keyA, 'PUT', {
          revision: 1,
          annotations: [{ ...mark, quote: 'a'.repeat(6001) }],
        })
      ).status,
      400,
    );
    const concurrent = await Promise.all([
      request(keyA, 'PUT', {
        revision: 1,
        annotations: [{ ...mark, color: 'orange' }],
      }),
      request(keyA, 'PUT', { revision: 1, annotations: [] }),
    ]);
    assert.deepEqual(
      concurrent.map((result) => result.status).sort(),
      [200, 409],
    );
    const stored = await (await request(keyA)).json();
    assert.equal(stored.revision, 2);
    response = await request(keyA, 'PUT', { revision: 0, annotations: [] });
    assert.equal(response.status, 409);
    assert.deepEqual((await response.json()).annotations, stored.annotations);
    await stop();
    await start();
    assert.deepEqual(
      await (await request(keyA)).json(),
      stored,
      'Server restart retains the committed revision',
    );
    const workspace = crypto.createHash('sha256').update(keyA).digest('hex');
    const filename = path.join(dataDir, workspace, document + '.json');
    assert.equal((await fs.stat(filename)).mode & 0o777, 0o600);
    assert.equal((await fs.readFile(filename, 'utf8')).includes(keyA), false);
    assert.equal(
      (await fetch(`${base}/${workspace}/${document}.json`)).status,
      404,
      'Storage files are outside static roots',
    );
    const huge = await fetch(`${base}/api/annotations/${document}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${keyA}`,
        Origin: base,
        'Content-Type': 'application/json',
      },
      body: ' '.repeat(2 * 1024 * 1024 + 1),
    });
    assert.equal(huge.status, 413);
  } finally {
    if (server?.listening) await stop();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
test('Legacy highlights remain compatible, and server updates support each mark style and deletion', async () => {
  const dataDir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'reader-sync-legacy-'),
  );
  const server = createReaderServer({ dataDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`,
    key = crypto.randomBytes(32).toString('base64url');
  const send = (data) =>
    fetch(`${base}/api/annotations/${'b'.repeat(64)}`, {
      method: 'PUT',
      headers: {
        Origin: base,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
    });
  try {
    const legacy = note();
    delete legacy.kind;
    const response = await send({
      revision: 0,
      annotations: [
        legacy,
        note('strikeout'),
        { ...note('note'), rects: [], quote: '' },
      ],
    });
    assert.equal(response.status, 200);
    const record = await response.json();
    assert.deepEqual(
      record.annotations.map((item) => item.kind),
      ['highlight', 'strikeout', 'note'],
    );
    assert.equal((await send({ revision: 1, annotations: [] })).status, 200);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
