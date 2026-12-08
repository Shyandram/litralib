import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPaperlibServer } from '../src/server.mjs';

test('discovery requires a live session even with a previously public catalogue', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-member-discovery-'));
  const password = 'fixture-guest-admin';
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let providerCalls = 0;
  const app = await createPaperlibServer({
    dataDir: dir, password,
    lookupMetadata: async (provider, _settings, query) => {
      providerCalls++;
      if (query.title === 'Selected paper') {
        started.resolve();
        await release.promise;
        return [];
      }
      assert.equal(provider, 'arxiv');
      assert.equal(query.arxiv, '2611.00001');
      return [{ title: 'External paper', arxiv: query.arxiv, authors: 'External Author', year: '2026' }];
    },
  });
  t.after(async () => { release.resolve(); await app.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const selected = await app.store.create({ title: 'Selected paper', arxiv: '2611.00002', url: 'https://internal.example.com/file?token=secret', notes: 'Private notes' });
  await app.settingsStore.setGuestCatalog({ mode: 'all' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  const request = (url, options) => fetch(origin + url, options);
  const exportUrl = '/api/discover/export/bibtex?ids=' + selected.id;
  for (const path of ['/api/discover', '/api/discover?q=2611.00001&source=online', '/api/discover/papers/' + selected.id,
    '/api/discover/papers/' + selected.id + '/references', '/api/discover/works/W20/references',
    '/api/discover/authors/A1', exportUrl, '/api/papers/' + selected.id + '/pdf']) {
    const guest = await request(path);
    assert.equal(guest.status, 401, path);
    assert.equal(guest.headers.has('set-cookie'), false);
  }
  assert.equal(providerCalls, 0);
  for (const path of ['/paper/' + selected.id, '/abs/2611.00002']) {
    const response = await request(path, { redirect: 'manual' });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/#next=' + encodeURIComponent(path));
  }

  const login = await request('/api/session', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password }) });
  assert.equal(login.status, 200);
  headers.Cookie = login.headers.get('set-cookie').split(';')[0];
  const member = (path, options) => request(path, { headers, ...options });
  const catalogue = await member('/api/discover?source=library');
  assert.equal((await catalogue.json()).data.total, 1);
  const online = await member('/api/discover?q=2611.00001&source=online');
  assert.equal((await online.json()).data.results[0].title, 'External paper');
  const picked = await member('/api/discover/papers/' + selected.id);
  const projected = (await picked.json()).data;
  assert.equal(projected.title, 'Selected paper');
  assert.doesNotMatch(JSON.stringify(projected), /token=secret|Private notes|ownerId|storedName/);
  const exported = await member(exportUrl);
  assert.equal(exported.headers.get('cache-control'), 'private, no-store');
  assert.match(await exported.text(), /Selected paper/);
  assert.equal((await member('/api/admin/guest-catalog')).status, 404);

  const inFlight = member('/api/discover?q=Selected+paper');
  await started.promise;
  try { assert.equal((await member('/api/session', { method: 'DELETE' })).status, 200); }
  finally { release.resolve(); }
  assert.equal((await inFlight).status, 401);
  assert.equal((await member(exportUrl)).status, 401);
});
