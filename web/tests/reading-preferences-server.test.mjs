// /api/reading-preferences: per-account answer language and memory, and that full backups carry them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createPaperlibServer } from '../src/server.mjs';

async function boot() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-preferences-server-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'reading-prefs-admin-password' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = (url, { cookie, method = 'GET', body } = {}) =>
    fetch(origin + url, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = async (response) => response.json();
  const login = async (username, password) => (await call('/api/session', { method: 'POST', body: { username, password } })).headers.get('set-cookie').split(';')[0];
  for (const [username, role] of [['user-a', 'user'], ['user-b', 'user'], ['visitor-a', 'visitor']]) {
    await app.settingsStore.createAccount({ username, role, password: `${username}-password` });
  }
  const as = {
    admin: await login('admin', 'reading-prefs-admin-password'),
    a: await login('user-a', 'user-a-password'),
    b: await login('user-b', 'user-b-password'),
    visitor: await login('visitor-a', 'visitor-a-password'),
  };
  const account = (username) => app.settingsStore.data.accounts.find((item) => item.username === username).id;
  const prefs = async (cookie) => (await json(await call('/api/reading-preferences', { cookie }))).data;
  const close = async () => { await new Promise((resolve) => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); };
  return { app, call, json, as, account, prefs, close };
}

test('reading preferences routes are per account', async () => {
  const s = await boot();
  try {
    assert.equal((await s.call('/api/reading-preferences')).status, 401);
    const first = await s.prefs(s.as.a);
    assert.equal(first.language, 'en');
    assert.deepEqual(first.memory, []);
    assert.equal(first.languages.length, 8);
    assert.deepEqual(first.languages[1], { code: 'zh-Hant', label: '繁體中文' });

    assert.equal((await s.call('/api/reading-preferences', { cookie: s.as.a, method: 'PUT', body: { language: 'tlh' } })).status, 400);
    let response = await s.call('/api/reading-preferences', { cookie: s.as.a, method: 'PUT', body: { language: 'ja' } });
    assert.equal(response.status, 200);
    assert.equal((await s.json(response)).data.language, 'ja');

    response = await s.call('/api/reading-preferences/memory', { cookie: s.as.a, method: 'POST', body: { text: 'Explain like I know CNNs.' } });
    assert.equal(response.status, 201);
    const item = (await s.json(response)).data;
    assert.equal(item.text, 'Explain like I know CNNs.');
    assert.equal((await s.call('/api/reading-preferences/memory', { cookie: s.as.a, method: 'POST', body: { text: '  ' } })).status, 400);

    assert.deepEqual((await s.prefs(s.as.b)).memory, [], 'B does not see A memory');
    assert.equal((await s.prefs(s.as.b)).language, 'en');
    assert.equal((await s.call(`/api/reading-preferences/memory/${item.id}`, { cookie: s.as.b, method: 'DELETE' })).status, 404, 'B cannot touch A item');
    assert.equal((await s.call(`/api/reading-preferences/memory/${item.id}`, { cookie: s.as.b, method: 'PATCH', body: { text: 'hijack' } })).status, 404);

    response = await s.call(`/api/reading-preferences/memory/${item.id}`, { cookie: s.as.a, method: 'PATCH', body: { text: 'Shorter please.' } });
    assert.equal(response.status, 200);
    assert.equal((await s.json(response)).data.text, 'Shorter please.');
    assert.equal((await s.prefs(s.as.a)).memory[0].text, 'Shorter please.');

    assert.equal((await s.call(`/api/reading-preferences/memory/${item.id}`, { cookie: s.as.a, method: 'DELETE' })).status, 200);
    await s.call('/api/reading-preferences/memory', { cookie: s.as.a, method: 'POST', body: { text: 'one' } });
    await s.call('/api/reading-preferences/memory', { cookie: s.as.a, method: 'POST', body: { text: 'two' } });
    assert.equal((await s.call('/api/reading-preferences/memory', { cookie: s.as.a, method: 'DELETE' })).status, 200);
    assert.deepEqual((await s.prefs(s.as.a)).memory, []);
    assert.equal((await s.prefs(s.as.a)).language, 'ja', 'clearing memory keeps the language');

    // Any signed-in role, including a Visitor and Admin.
    assert.equal((await s.call('/api/reading-preferences', { cookie: s.as.visitor, method: 'PUT', body: { language: 'fr' } })).status, 200);
    assert.equal((await s.prefs(s.as.admin)).language, 'en');
  } finally { await s.close(); }
});

test('the 21st memory item is refused with MEMORY_FULL', async () => {
  const s = await boot();
  try {
    for (let i = 0; i < 20; i += 1) assert.equal((await s.call('/api/reading-preferences/memory', { cookie: s.as.a, method: 'POST', body: { text: `item ${i}` } })).status, 201);
    const response = await s.call('/api/reading-preferences/memory', { cookie: s.as.a, method: 'POST', body: { text: 'more' } });
    assert.equal(response.status, 409);
    assert.equal((await s.json(response)).error.code, 'MEMORY_FULL');
  } finally { await s.close(); }
});

test('deleting an account removes its reading preferences', async () => {
  const s = await boot();
  try {
    await s.call('/api/reading-preferences', { cookie: s.as.b, method: 'PUT', body: { language: 'de' } });
    const id = s.account('user-b');
    assert.equal(s.app.readingPreferences.get(id).language, 'de');
    assert.equal((await s.call(`/api/settings/accounts/${id}`, { cookie: s.as.admin, method: 'DELETE' })).status, 200);
    assert.deepEqual(s.app.readingPreferences.get(id), { language: 'en', memory: [] });
    assert.equal(s.app.readingPreferences.snapshot().accounts[id], undefined);
  } finally { await s.close(); }
});

test('bulk delete removes reading preferences too', async () => {
  const s = await boot();
  try {
    await s.call('/api/reading-preferences', { cookie: s.as.b, method: 'PUT', body: { language: 'de' } });
    const id = s.account('user-b');
    const response = await s.call('/api/settings/accounts/bulk', { cookie: s.as.admin, method: 'POST', body: { ids: [id], action: 'delete' } });
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    assert.equal(s.app.readingPreferences.snapshot().accounts[id], undefined);
  } finally { await s.close(); }
});

test('system backup includes readingPreferences and restores without it', async () => {
  const s = await boot();
  try {
    await s.call('/api/reading-preferences', { cookie: s.as.a, method: 'PUT', body: { language: 'ko' } });
    await s.call('/api/reading-preferences/memory', { cookie: s.as.a, method: 'POST', body: { text: 'Be brief.' } });
    const backup = await s.json(await s.call('/api/admin/backup', { cookie: s.as.admin }));
    assert.ok(backup.manifest.included.includes('readingPreferences'));
    assert.equal(backup.payload.readingPreferences.accounts[s.account('user-a')].language, 'ko');
    await s.call('/api/reading-preferences', { cookie: s.as.a, method: 'PUT', body: { language: 'en' } });
    await s.call('/api/reading-preferences/memory', { cookie: s.as.a, method: 'DELETE' });
    let response = await s.call('/api/admin/restore', { cookie: s.as.admin, method: 'POST', body: { confirm: 'RESTORE ALL DATA', backup } });
    assert.equal(response.status, 200);
    assert.equal(s.app.readingPreferences.get(s.account('user-a')).language, 'ko');
    assert.equal(s.app.readingPreferences.get(s.account('user-a')).memory[0].text, 'Be brief.');
    const admin = response.headers.get('set-cookie').split(';')[0];
    const older = structuredClone(backup);
    delete older.payload.readingPreferences;
    older.checksum.value = createHash('sha256').update(JSON.stringify(older.payload)).digest('hex');
    response = await s.call('/api/admin/restore', { cookie: admin, method: 'POST', body: { confirm: 'RESTORE ALL DATA', backup: older } });
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    assert.deepEqual(s.app.readingPreferences.get(s.account('user-a')), { language: 'en', memory: [] });
  } finally { await s.close(); }
});

test('a backup with bad reading or tag preferences is a 400 before any service pauses', async () => {
  const s = await boot();
  try {
    await s.call('/api/reading-preferences', { cookie: s.as.a, method: 'PUT', body: { language: 'ko' } });
    const backup = await s.json(await s.call('/api/admin/backup', { cookie: s.as.admin }));
    let paused = 0;
    const invalidate = s.app.piService.invalidate.bind(s.app.piService);
    s.app.piService.invalidate = (...args) => { paused += 1; return invalidate(...args); };
    for (const [field, value] of [['readingPreferences', { version: 1, accounts: { [s.account('user-a')]: { language: 'tlh', memory: [] } } }], ['tagPreferences', { version: 2, accounts: {} }]]) {
      const bad = structuredClone(backup);
      bad.payload[field] = value;
      bad.checksum.value = createHash('sha256').update(JSON.stringify(bad.payload)).digest('hex');
      const response = await s.call('/api/admin/restore', { cookie: s.as.admin, method: 'POST', body: { confirm: 'RESTORE ALL DATA', backup: bad } });
      const body = await response.json();
      assert.equal(response.status, 400, `${field}: ${JSON.stringify(body)}`);
      assert.equal(body.error?.code ?? body.code, 'INVALID_BACKUP', JSON.stringify(body));
    }
    assert.equal(paused, 0, 'no service paused');
    assert.equal(s.app.readingPreferences.get(s.account('user-a')).language, 'ko');
  } finally { await s.close(); }
});
