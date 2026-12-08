import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { searchLibrary } from '../public/library-search.js';

async function boot(prepare) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'library-search-server-'));
  if (prepare) await prepare(dir);
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'library-search-admin-password' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = (url, { cookie, bearer, method = 'GET', body } = {}) =>
    fetch(origin + url, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = async (response) => (await response.json()).data;
  const login = async (username, password) => (await call('/api/session', { method: 'POST', body: { username, password } })).headers.get('set-cookie').split(';')[0];
  const close = async () => { await new Promise((r) => app.server.close(r)); await fs.rm(dir, { recursive: true, force: true }); };
  return { app, dir, call, data, login, close };
}

const seed = async (store) => ({
  resnet: await store.create({ title: 'Deep Residual Learning for Image Recognition', authors: 'Kaiming He; Xiangyu Zhang', year: '2016', booktitle: 'CVPR', folders: ['vision'] }),
  gan: await store.create({ title: 'Generative Adversarial Networks', authors: 'Ian Goodfellow', year: '2014' }),
  transformer: await store.create({ title: 'Attention Is All You Need', titleAbbr: 'Transformer', authors: 'Ashish Vaswani', year: '2017', arxiv: '1706.03762', note: 'residual connections everywhere' }),
});

test('server search accepts scopes, acronyms and typos like the browser', async () => {
  const s = await boot();
  try {
    const papers = await seed(s.app.store);
    const admin = await s.login('admin', 'library-search-admin-password');
    const ids = async (q) => (await s.data(await s.call('/api/papers?search=' + encodeURIComponent(q), { cookie: admin }))).map((paper) => paper.id);
    assert.deepEqual(await ids('author:He year:2016'), [papers.resnet.id]);
    assert.deepEqual(await ids('gan'), [papers.gan.id]);
    assert.deepEqual(await ids('transfomer'), [papers.transformer.id]);
  } finally { await s.close(); }
});

test('server and browser match the same papers', async () => {
  const s = await boot();
  try {
    await seed(s.app.store);
    await s.app.settingsStore.createAccount({ username: 'editor-a', role: 'editor', password: 'editor-a-password' });
    const editor = await s.login('editor-a', 'editor-a-password');
    const editorId = s.app.settingsStore.data.accounts.find((account) => account.username === 'editor-a').id;
    const target = s.app.store.data.papers.find((paper) => paper.title.startsWith('Generative'));
    await s.app.settingsStore.createSharedTag({ name: 'reading-group', ownerId: editorId, memberIds: [], paperIds: [target.id] });
    const presented = await s.data(await s.call('/api/papers', { cookie: editor }));
    for (const q of ['residual', 'author:He', 'transfomer', 'gan', 'reading-group', 'tag:reading', 'year:2017 attention', 'quantum']) {
      const server = (await s.data(await s.call('/api/papers?search=' + encodeURIComponent(q), { cookie: editor }))).map((paper) => paper.id).sort();
      const browser = searchLibrary(presented, q).map((paper) => paper.id).sort();
      assert.deepEqual(server, browser, q);
    }
  } finally { await s.close(); }
});

test('visitor does not match private or shared tags', async () => {
  const s = await boot();
  try {
    const { gan } = await seed(s.app.store);
    await s.app.settingsStore.createAccount({ username: 'owner-a', role: 'editor', password: 'owner-a-password' });
    await s.app.settingsStore.createAccount({ username: 'visitor-a', role: 'visitor', password: 'visitor-a-password' });
    const ownerId = s.app.settingsStore.data.accounts.find((account) => account.username === 'owner-a').id;
    s.app.store.get(gan.id).privateTagsByOwner = { [ownerId]: ['secretproj'] };
    await s.app.settingsStore.createSharedTag({ name: 'teamx', ownerId, memberIds: [], paperIds: [gan.id] });
    const owner = await s.login('owner-a', 'owner-a-password');
    const visitor = await s.login('visitor-a', 'visitor-a-password');
    const ids = async (cookie, q) => (await s.data(await s.call('/api/papers?search=' + q, { cookie }))).map((paper) => paper.id);
    assert.deepEqual(await ids(owner, 'secretproj'), [gan.id]);
    assert.deepEqual(await ids(owner, 'teamx'), [gan.id]);
    assert.deepEqual(await ids(visitor, 'secretproj'), []);
    assert.deepEqual(await ids(visitor, 'teamx'), []);
  } finally { await s.close(); }
});

test('research picker and agent search rank by match', async () => {
  const s = await boot();
  try {
    const { resnet, transformer } = await seed(s.app.store);
    s.app.store.get(resnet.id).updatedAt = '2000-01-01T00:00:00.000Z';
    const admin = await s.login('admin', 'library-search-admin-password');
    const picked = await s.data(await s.call('/api/research/papers?search=residual', { cookie: admin }));
    assert.deepEqual(picked.papers.map((paper) => paper.id), [resnet.id, transformer.id]);
    const token = (await s.data(await s.call('/api/settings/agent-tokens', { cookie: admin, method: 'POST', body: { name: 'search', scopes: ['library:read'] } }))).token;
    const agent = await s.data(await s.call('/api/agent/v1/papers?search=transfomer', { bearer: token }));
    assert.equal(agent.papers[0].id, transformer.id);
    const agentRanked = await s.data(await s.call('/api/agent/v1/papers?search=residual', { bearer: token }));
    assert.deepEqual(agentRanked.papers.map((paper) => paper.id), [resnet.id, transformer.id]);
  } finally { await s.close(); }
});

test('stale search-index.json is removed at startup and status reports metadata', async () => {
  const s = await boot(async (dir) => fs.writeFile(path.join(dir, 'search-index.json'), '{"version":4}', { mode: 0o600 }));
  try {
    await assert.rejects(fs.stat(path.join(s.dir, 'search-index.json')), { code: 'ENOENT' });
    await s.app.store.create({ title: 'One paper' });
    const admin = await s.login('admin', 'library-search-admin-password');
    const status = await s.data(await s.call('/api/index/status', { cookie: admin }));
    assert.equal(status.metadata.documentCount, 1);
  } finally { await s.close(); }
});
