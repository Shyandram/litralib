import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { writingOrigin } from '../src/writing-workspace.mjs';
import { createPaperlibServer } from '../src/server.mjs';

test('writing destinations are fixed HTTPS origins or local development origins', () => {
  assert.equal(writingOrigin(''), '');
  assert.equal(writingOrigin('https://writing.example/'), 'https://writing.example');
  assert.equal(writingOrigin('http://127.0.0.1:18320'), 'http://127.0.0.1:18320');
  for (const value of ['https://user:secret@writing.example', 'javascript:alert(1)', 'http://writing.example', 'https://writing.example/project', 'https://writing.example/?token=secret', 'https://writing.example/#x']) assert.throws(() => writingOrigin(value));
});

test('writing launch validates source access and forwards IDs without private content or credentials', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-launch-'));
  const app = await createPaperlibServer({ dataDir: dir, password: 'writing-admin-password', writingOrigin: 'https://writing.example' });
  try {
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const call = (route, cookie, body) => fetch(origin + route, { method: body ? 'POST' : 'GET', headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    async function login(username, role) {
      await app.settingsStore.createAccount({ username, role, password: username + '-password' });
      const response = await call('/api/session', '', { username, password: username + '-password' });
      return response.headers.get('set-cookie').split(';')[0];
    }
    const a = await login('writing-a', 'user'), b = await login('writing-b', 'user'), visitor = await login('writing-visitor', 'visitor');
    const paper = await app.store.create({ title: 'Writing source', note: 'DO_NOT_FORWARD_PRIVATE_NOTE' });
    const input = { question: 'Private question of A', paperIds: [], subquestions: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Private question of A' }], edges: [] } };
    const map = (await (await call('/api/research/workspaces', a, input)).json()).data;
    const response = await call(`/api/writing?paper=${paper.id}&map=${map.id}&origin=https://attacker.example`, a);
    assert.equal(response.status, 200);
    const data = (await response.json()).data;
    const launch = new URL(data.openUrl);
    assert.equal(launch.origin, 'https://writing.example');
    assert.equal(launch.pathname, '/litralib/open');
    assert.deepEqual([...launch.searchParams.keys()], ['paper', 'map']);
    assert.equal(launch.searchParams.get('map'), map.id);
    assert.doesNotMatch(JSON.stringify(data), /DO_NOT_FORWARD_PRIVATE_NOTE|password|llat_/);
    assert.equal((await call(`/api/writing?map=${map.id}`, b)).status, 404);
    assert.equal((await call('/api/writing?paper=../../settings', a)).status, 400);
    assert.equal((await call('/api/writing?paper=' + crypto.randomUUID(), a)).status, 404);
    assert.equal((await call('/api/writing', visitor)).status, 403);
    assert.equal((await call('/api/writing')).status, 401);
    assert.equal((await (await call('/api/settings', a)).json()).data.writingEnabled, true);
    assert.equal((await (await call('/api/settings', visitor)).json()).data.writingEnabled, false);
  } finally { await app.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
