import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

const workspace = () => ({
  question: 'Q',
  subquestions: [],
  paperIds: [],
  findings: [],
  answer: '',
  nextSteps: '',
  canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Q', details: '', interpretation: '', origin: 'user' }], edges: [] },
});

test('Cookie-authenticated mutations require a same-origin request; logins and reads do not', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'origin-policy-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'origin-policy-password' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const login = await fetch(origin + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'origin-policy-password' }) });
    assert.equal(login.status, 200, 'scripted login without Origin still works');
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const create = (headers) => fetch(origin + '/api/research/workspaces', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(workspace()) });

    const missing = await create({});
    assert.equal(missing.status, 403);
    assert.equal((await missing.json()).error.code, 'ORIGIN_REQUIRED');
    assert.equal((await create({ 'Sec-Fetch-Site': 'same-origin' })).status, 201);
    assert.equal((await create({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    const foreign = await create({ Origin: 'http://evil.example' });
    assert.equal(foreign.status, 403);
    assert.equal((await foreign.json()).error.code, 'INVALID_ORIGIN');
    assert.equal((await create({ Origin: origin })).status, 201);
    assert.equal((await fetch(origin + '/api/papers', { headers: { Cookie: cookie } })).status, 200, 'reads need no Origin');
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});
