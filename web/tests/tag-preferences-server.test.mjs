// /api/tag-preferences: per-account tag colours and order (Finder-style tags). Who may read and set them, that they
// follow renames, deletes and the tag curator, and that full backups carry them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

async function boot() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tag-preferences-server-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'tag-prefs-admin-password' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = (url, { cookie, method = 'GET', body } = {}) =>
    fetch(origin + url, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = async (response) => response.json();
  const login = async (username, password) => (await call('/api/session', { method: 'POST', body: { username, password } })).headers.get('set-cookie').split(';')[0];
  for (const [username, role] of [['editor-t', 'editor'], ['user-t', 'user'], ['user-u', 'user'], ['visitor-t', 'visitor']]) {
    await app.settingsStore.createAccount({ username, role, password: `${username}-password` });
  }
  const as = {
    admin: await login('admin', 'tag-prefs-admin-password'),
    editor: await login('editor-t', 'editor-t-password'),
    user: await login('user-t', 'user-t-password'),
    other: await login('user-u', 'user-u-password'),
    visitor: await login('visitor-t', 'visitor-t-password'),
  };
  const account = (username) => app.settingsStore.data.accounts.find((item) => item.username === username).id;
  const prefs = async (cookie) => (await json(await call('/api/tag-preferences', { cookie }))).data;
  const put = (cookie, body) => call('/api/tag-preferences', { cookie, method: 'PUT', body });
  const close = async () => { await new Promise((resolve) => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); };
  return { app, call, json, as, account, prefs, put, close };
}

test('a Visitor can neither read nor set tag colours', async () => {
  const s = await boot();
  try {
    assert.equal((await s.call('/api/tag-preferences', { cookie: s.as.visitor })).status, 403);
    assert.equal((await s.put(s.as.visitor, { colors: {}, order: [] })).status, 403);
    assert.equal((await s.call('/api/tag-preferences')).status, 401);
  } finally { await s.close(); }
});

test('a User colours their own private tag and a public tag', async () => {
  const s = await boot();
  try {
    await s.app.store.create({ title: 'Paper', authors: 'Ada', folders: ['vision'] });
    assert.equal((await s.call('/api/private-tags', { cookie: s.as.user, method: 'POST', body: { name: 'to-read' } })).status, 201);
    const response = await s.put(s.as.user, { colors: { 'private:to-read': 'red', 'public:vision': 'blue' }, order: ['private:to-read', 'public:vision'] });
    assert.equal(response.status, 200);
    assert.deepEqual(await s.prefs(s.as.user), { colors: { 'private:to-read': 'red', 'public:vision': 'blue' }, order: ['private:to-read', 'public:vision'] });
    assert.deepEqual(await s.prefs(s.as.other), { colors: {}, order: [] }, 'colours are per person');
  } finally { await s.close(); }
});

test('nobody can colour a tag they cannot see', async () => {
  const s = await boot();
  try {
    await s.call('/api/private-tags', { cookie: s.as.other, method: 'POST', body: { name: 'secret' } });
    const shared = (await s.json(await s.call('/api/shared-tags', { cookie: s.as.editor, method: 'POST', body: { name: 'team', memberIds: [] } }))).data;
    for (const colors of [{ 'private:secret': 'red' }, { [`shared:${shared.id}`]: 'red' }, { 'public:nonexistent': 'red' }]) {
      const response = await s.put(s.as.user, { colors, order: [] });
      assert.equal(response.status, 400);
      assert.equal((await s.json(response)).error.code, 'TAG_KEY_HIDDEN');
    }
    assert.deepEqual(await s.prefs(s.as.user), { colors: {}, order: [] });
    assert.equal((await s.json(await s.put(s.as.user, { colors: { 'private:x': 'pink' }, order: [] }))).error.code, 'TAG_COLOR_INVALID');
  } finally { await s.close(); }
});

test('a shared tag the person loses access to disappears from their colours', async () => {
  const s = await boot();
  try {
    const shared = (await s.json(await s.call('/api/shared-tags', { cookie: s.as.editor, method: 'POST', body: { name: 'team', memberIds: [s.account('user-t')] } }))).data;
    const key = `shared:${shared.id}`;
    assert.equal((await s.put(s.as.user, { colors: { [key]: 'green' }, order: [key] })).status, 200);
    await s.call(`/api/shared-tags/${shared.id}`, { cookie: s.as.editor, method: 'PATCH', body: { memberIds: [] } });
    assert.deepEqual(await s.prefs(s.as.user), { colors: {}, order: [] });
  } finally { await s.close(); }
});

test('renames and deletes carry or drop colours: public for everyone, private only for the owner, shared for everyone', async () => {
  const s = await boot();
  try {
    await s.app.store.create({ title: 'Paper', authors: 'Ada', folders: ['vision'] });
    await s.put(s.as.user, { colors: { 'public:vision': 'blue' }, order: ['public:vision'] });
    await s.put(s.as.editor, { colors: { 'public:vision': 'red' }, order: [] });
    assert.equal((await s.call('/api/folders', { cookie: s.as.editor, method: 'PATCH', body: { name: 'vision', newName: 'Vision' } })).status, 200);
    assert.deepEqual(await s.prefs(s.as.user), { colors: { 'public:Vision': 'blue' }, order: ['public:Vision'] });
    assert.deepEqual((await s.prefs(s.as.editor)).colors, { 'public:Vision': 'red' });
    assert.equal((await s.call('/api/folders', { cookie: s.as.editor, method: 'DELETE', body: { name: 'Vision' } })).status, 200);
    assert.deepEqual(await s.prefs(s.as.user), { colors: {}, order: [] });
    assert.deepEqual(s.app.tagPreferences.get(s.account('user-t')), { colors: {}, order: [] }, 'dropped, not only hidden');

    await s.call('/api/private-tags', { cookie: s.as.user, method: 'POST', body: { name: 'mine' } });
    await s.put(s.as.user, { colors: { 'private:mine': 'yellow' }, order: [] });
    await s.call('/api/private-tags', { cookie: s.as.user, method: 'PATCH', body: { name: 'mine', newName: 'ours' } });
    assert.deepEqual((await s.prefs(s.as.user)).colors, { 'private:ours': 'yellow' });
    await s.call('/api/private-tags', { cookie: s.as.user, method: 'DELETE', body: { name: 'ours' } });
    assert.deepEqual((await s.prefs(s.as.user)).colors, {});

    const shared = (await s.json(await s.call('/api/shared-tags', { cookie: s.as.editor, method: 'POST', body: { name: 'team', memberIds: [s.account('user-t')] } }))).data;
    await s.put(s.as.user, { colors: { [`shared:${shared.id}`]: 'purple' }, order: [] });
    assert.equal((await s.call(`/api/shared-tags/${shared.id}`, { cookie: s.as.editor, method: 'DELETE' })).status, 200);
    assert.deepEqual(s.app.tagPreferences.get(s.account('user-t')), { colors: {}, order: [] });
  } finally { await s.close(); }
});

test('the tag curator carries colours through renames and merges, and Undo brings them back', async () => {
  const s = await boot();
  try {
    await s.app.store.create({ title: 'One', authors: 'Ada', folders: ['sr'] });
    await s.app.store.create({ title: 'Two', authors: 'Lin', folders: ['Super-Resolution'] });
    const entries = [{ name: 'Super-Resolution', abbreviation: 'SR', definition: 'Recovering a high-resolution image.', aliases: ['sr'] }];
    assert.equal((await s.call('/api/tags/dictionary', { cookie: s.as.admin, method: 'PUT', body: { entries } })).status, 200);
    await s.put(s.as.user, { colors: { 'public:sr': 'red' }, order: ['public:sr'] });
    await s.put(s.as.editor, { colors: { 'public:sr': 'red', 'public:Super-Resolution': 'blue' }, order: [] });
    const review = (await s.json(await s.call('/api/tags/review', { cookie: s.as.admin }))).data;
    const rename = review.changes.find((change) => change.kind === 'rename' && change.from === 'sr');
    assert.ok(rename, 'the dictionary proposes sr -> Super-Resolution');
    assert.equal((await s.call('/api/tags/review', { cookie: s.as.admin, method: 'POST', body: { token: review.token, changeIds: [rename.id] } })).status, 200);
    assert.deepEqual(await s.prefs(s.as.user), { colors: { 'public:Super-Resolution': 'red' }, order: ['public:Super-Resolution'] });
    assert.deepEqual((await s.prefs(s.as.editor)).colors, { 'public:Super-Resolution': 'blue' }, 'a merge keeps the destination colour');
    assert.equal((await s.call('/api/tags/review/undo', { cookie: s.as.admin, method: 'POST', body: {} })).status, 200);
    assert.deepEqual(await s.prefs(s.as.user), { colors: { 'public:sr': 'red' }, order: ['public:sr'] });
    assert.deepEqual((await s.prefs(s.as.editor)).colors, { 'public:sr': 'red', 'public:Super-Resolution': 'blue' });
  } finally { await s.close(); }
});

test('a curator Undo after a restore keeps the restored colours', async () => {
  const s = await boot();
  try {
    await s.app.store.create({ title: 'One', authors: 'Ada', folders: ['sr'] });
    const entries = [{ name: 'Super-Resolution', abbreviation: 'SR', definition: 'Recovering a high-resolution image.', aliases: ['sr'] }];
    await s.call('/api/tags/dictionary', { cookie: s.as.admin, method: 'PUT', body: { entries } });
    await s.put(s.as.user, { colors: { 'public:sr': 'red' }, order: [] });
    const review = (await s.json(await s.call('/api/tags/review', { cookie: s.as.admin }))).data;
    const rename = review.changes.find((change) => change.kind === 'rename');
    await s.call('/api/tags/review', { cookie: s.as.admin, method: 'POST', body: { token: review.token, changeIds: [rename.id] } });
    await s.put(s.as.user, { colors: { 'public:Super-Resolution': 'purple' }, order: [] });
    const backup = await s.json(await s.call('/api/admin/backup', { cookie: s.as.admin }));
    const restored = await s.call('/api/admin/restore', { cookie: s.as.admin, method: 'POST', body: { confirm: 'RESTORE ALL DATA', backup } });
    const admin = restored.headers.get('set-cookie').split(';')[0];
    assert.equal((await s.call('/api/tags/review/undo', { cookie: admin, method: 'POST', body: {} })).status, 200);
    const colors = s.app.tagPreferences.get(s.account('user-t')).colors;
    assert.notEqual(colors['public:sr'], 'red', 'the pre-restore colours must not come back');
    assert.equal(colors['public:sr'] ?? colors['public:Super-Resolution'], 'purple');
  } finally { await s.close(); }
});

test('a stale key the person can no longer see is dropped, not a reason to refuse the save', async () => {
  const s = await boot();
  try {
    await s.call('/api/private-tags', { cookie: s.as.user, method: 'POST', body: { name: 'to-read' } });
    const shared = (await s.json(await s.call('/api/shared-tags', { cookie: s.as.editor, method: 'POST', body: { name: 'team', memberIds: [s.account('user-t')] } }))).data;
    const key = `shared:${shared.id}`;
    await s.put(s.as.user, { colors: { [key]: 'green' }, order: [key] });
    await s.call(`/api/shared-tags/${shared.id}`, { cookie: s.as.editor, method: 'PATCH', body: { memberIds: [] } });
    // The page still holds the old preferences and sends them back with one new colour.
    const response = await s.put(s.as.user, { colors: { [key]: 'green', 'private:to-read': 'red' }, order: [key, 'private:to-read'] });
    assert.equal(response.status, 200);
    assert.deepEqual(await s.prefs(s.as.user), { colors: { 'private:to-read': 'red' }, order: ['private:to-read'] });
    assert.equal(s.app.tagPreferences.get(s.account('user-t')).colors[key], undefined);
    const fresh = await s.put(s.as.other, { colors: { [key]: 'green' }, order: [] });
    assert.equal(fresh.status, 400, 'a key never stored and not visible is still refused');
  } finally { await s.close(); }
});

test('curator Undo puts back only the colours of the renamed tags; other colours made since stay', async () => {
  const s = await boot();
  try {
    await s.app.store.create({ title: 'One', authors: 'Ada', folders: ['sr'] });
    const entries = [{ name: 'Super-Resolution', abbreviation: 'SR', definition: 'Recovering a high-resolution image.', aliases: ['sr'] }];
    await s.call('/api/tags/dictionary', { cookie: s.as.admin, method: 'PUT', body: { entries } });
    await s.put(s.as.user, { colors: { 'public:sr': 'red' }, order: ['public:sr'] });
    const review = (await s.json(await s.call('/api/tags/review', { cookie: s.as.admin }))).data;
    const rename = review.changes.find((change) => change.kind === 'rename');
    await s.call('/api/tags/review', { cookie: s.as.admin, method: 'POST', body: { token: review.token, changeIds: [rename.id] } });
    await s.call('/api/private-tags', { cookie: s.as.other, method: 'POST', body: { name: 'later' } });
    await s.put(s.as.other, { colors: { 'private:later': 'purple' }, order: ['private:later'] });
    await s.call('/api/private-tags', { cookie: s.as.user, method: 'POST', body: { name: 'mine' } });
    await s.put(s.as.user, { colors: { 'public:Super-Resolution': 'red', 'private:mine': 'blue' }, order: ['public:Super-Resolution', 'private:mine'] });
    assert.equal((await s.call('/api/tags/review/undo', { cookie: s.as.admin, method: 'POST', body: {} })).status, 200);
    assert.deepEqual(await s.prefs(s.as.other), { colors: { 'private:later': 'purple' }, order: ['private:later'] });
    assert.deepEqual(await s.prefs(s.as.user), { colors: { 'public:sr': 'red', 'private:mine': 'blue' }, order: ['public:sr', 'private:mine'] });
  } finally { await s.close(); }
});

test('a full backup carries tag colours, and an older backup without them restores to none', async () => {
  const s = await boot();
  try {
    await s.call('/api/private-tags', { cookie: s.as.user, method: 'POST', body: { name: 'to-read' } });
    await s.put(s.as.user, { colors: { 'private:to-read': 'orange' }, order: ['private:to-read'] });
    const backup = await s.json(await s.call('/api/admin/backup', { cookie: s.as.admin }));
    assert.deepEqual(backup.payload.tagPreferences.accounts[s.account('user-t')].colors, { 'private:to-read': 'orange' });
    await s.put(s.as.user, { colors: {}, order: [] });
    let response = await s.call('/api/admin/restore', { cookie: s.as.admin, method: 'POST', body: { confirm: 'RESTORE ALL DATA', backup } });
    assert.equal(response.status, 200);
    assert.deepEqual(s.app.tagPreferences.get(s.account('user-t')).colors, { 'private:to-read': 'orange' });
    const admin = response.headers.get('set-cookie').split(';')[0];
    const older = structuredClone(backup);
    delete older.payload.tagPreferences;
    const { createHash } = await import('node:crypto');
    older.checksum.value = createHash('sha256').update(JSON.stringify(older.payload)).digest('hex');
    response = await s.call('/api/admin/restore', { cookie: admin, method: 'POST', body: { confirm: 'RESTORE ALL DATA', backup: older } });
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    assert.deepEqual(s.app.tagPreferences.get(s.account('user-t')), { colors: {}, order: [] });
  } finally { await s.close(); }
});
