// The page's security policy lets the library reach desktop Paperlib's local socket (More, Export all to Paperlib;
// public/paperlib-desktop.js) and nothing else outside its own origin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { PAPERLIB_DESKTOP_SOCKET } from '../public/paperlib-desktop.js';

test('connect-src allows the library itself and desktop Paperlib only', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'security-headers-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'security-headers-admin-password' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  try {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/`);
    const policy = response.headers.get('content-security-policy');
    const connect = policy.split(';').map((part) => part.trim()).find((part) => part.startsWith('connect-src ')).split(/\s+/).slice(1);
    assert.deepEqual(connect, ["'self'", PAPERLIB_DESKTOP_SOCKET]);
    assert.equal(PAPERLIB_DESKTOP_SOCKET, 'ws://127.0.0.1:21992');
  } finally {
    await new Promise((r) => app.server.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
