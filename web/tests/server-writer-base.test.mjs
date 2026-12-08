// Writer handoffs from the shared server wiring (config.writingBase): a base with a mount path keeps it,
// the older origin-only setting still works, and an unset base disables Writer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

test('a Writer base with a mount path gives handoffs under that path; the origin-only setting still works', async () => {
  const run = async (options, check) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-base-'));
    const app = await createPaperlibServer({ dataDir: dir, password: 'writing-admin-password', ...options });
    try {
      await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
      const origin = `http://127.0.0.1:${app.server.address().port}`;
      const call = (route, cookie, body) => fetch(origin + route, { method: body ? 'POST' : 'GET', headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      await app.settingsStore.createAccount({ username: 'writer-user', role: 'user', password: 'writer-user-password' });
      const cookie = (await call('/api/session', '', { username: 'writer-user', password: 'writer-user-password' })).headers.get('set-cookie').split(';')[0];
      const paper = await app.store.create({ title: 'Writer source' });
      await check({ app, call, cookie, paper });
    } finally { await app.close(); await fs.rm(dir, { recursive: true, force: true }); }
  };
  await run({ writingBase: 'http://127.0.0.1:18320/writer/' }, async ({ app, call, cookie, paper }) => {
    assert.equal(app.config.writingBase, 'http://127.0.0.1:18320/writer/');
    const data = (await (await call(`/api/writing?paper=${paper.id}`, cookie)).json()).data;
    assert.deepEqual(Object.keys(data), ['enabled', 'openUrl', 'context']);
    assert.equal(data.openUrl, `http://127.0.0.1:18320/writer/litralib/open?paper=${paper.id}`);
    assert.equal((await (await call('/api/writing', cookie)).json()).data.openUrl, 'http://127.0.0.1:18320/writer/litralib/open');
    assert.equal((await (await call('/api/settings', cookie)).json()).data.writingEnabled, true);
  });
  // No trailing slash: normalised, still under the mount.
  await run({ writingBase: 'http://127.0.0.1:18320/writer' }, async ({ call, cookie }) => {
    assert.equal((await (await call('/api/writing', cookie)).json()).data.openUrl, 'http://127.0.0.1:18320/writer/litralib/open');
  });
  // Older origin-only setting.
  await run({ writingOrigin: 'https://writing.example' }, async ({ app, call, cookie }) => {
    assert.equal(app.config.writingBase, 'https://writing.example/');
    assert.equal((await (await call('/api/writing', cookie)).json()).data.openUrl, 'https://writing.example/litralib/open');
  });
  // Not configured.
  await run({}, async ({ call, cookie }) => {
    assert.deepEqual((await (await call('/api/writing', cookie)).json()).data, { enabled: false });
    assert.equal((await (await call('/api/settings', cookie)).json()).data.writingEnabled, false);
  });
  await assert.rejects(createPaperlibServer({ dataDir: os.tmpdir(), writingBase: 'https://paperlib.example/writer/../settings/' }), /PAPERLIB_WRITING_URL/);
});
