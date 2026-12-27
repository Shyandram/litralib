import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

const PASSWORD = 'fulltext-admin-password';
const pdfBytes = (marker) => Buffer.from(`%PDF-1.4 ${marker}`);

// The fake extractor reads the marker after "%PDF-1.4 " and splits pages on "|".
const fakeExtract = async (filename) => {
  const text = (await fs.readFile(filename, 'utf8')).replace(/^%PDF-1\.4 /, '');
  if (text.startsWith('SANDBOX')) throw Object.assign(new Error('no sandbox'), { reason: 'sandbox' });
  return { pages: text.split('|'), truncated: false };
};

async function boot(t, { fulltext = { extract: fakeExtract, checkSandbox: async () => {} } } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fulltext-server-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: PASSWORD, pdfUploadEnabled: true, fulltext });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => { await app.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const call = (url, { cookie, method = 'GET', body, headers = {}, origin: from = origin } = {}) => fetch(origin + url, {
    method,
    headers: { ...(from ? { Origin: from } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(body && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body ? { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) } : {}),
  });
  const login = async (username, password) => (await call('/api/session', { method: 'POST', body: { username, password } })).headers.get('set-cookie').split(';')[0];
  const admin = await login('admin', PASSWORD);
  const upload = async (paperId, marker) => {
    const response = await call(`/api/papers/${paperId}/pdf`, { cookie: admin, method: 'PUT', body: pdfBytes(marker), headers: { 'Content-Type': 'application/pdf', 'X-File-Name': 'paper.pdf' } });
    assert.equal(response.status, 200, await response.clone().text());
    await app.fulltext.idle();
  };
  return { app, dir, call, login, admin, upload };
}

test('uploading a PDF queues indexing', async (t) => {
  const s = await boot(t);
  const paper = await s.app.store.create({ title: 'Indexed paper' });
  await s.upload(paper.id, 'page one zebra');
  assert.equal(s.app.fulltext.index.docs()[0].status, 'indexed');
  assert.equal(s.app.fulltext.index.docs()[0].paperId, paper.id);
});

test('Project PDF search opens the indexed page within the selected topic, and is unavailable to guests', async t => {
  const s = await boot(t);
  const filed = await s.app.store.create({ title: 'Filed article' });
  const outside = await s.app.store.create({ title: 'Outside article' });
  await s.upload(filed.id, 'overview page|calibrated photon recovery');
  await s.upload(outside.id, 'calibrated photon recovery');
  const project = await s.app.projects.create('admin', { title: 'Exact PDF search' });
  await s.app.projects.addPapers('admin', project.id, project.rootId, [{ source: 'library', record: filed, libraryId: filed.id }]);
  const route = `/api/projects/${project.id}/topics/${project.rootId}/search`;
  const body = { q: 'photon recovery', exact: true, fulltext: true, sources: ['project'] };
  assert.equal((await s.call(route, { method: 'POST', body })).status, 401);
  const response = await s.call(route, { cookie: s.admin, method: 'POST', body });
  assert.equal(response.status, 200, await response.clone().text());
  const result = (await response.json()).data;
  assert.equal(result.total, 1);
  assert.equal(result.results[0].libraryId, filed.id);
  assert.equal(result.results[0].fulltextHit.page, 2);
  assert.match(result.results[0].fulltextHit.snippet.text, /photon recovery/);
});

test('local PDF ranges support suffixes and reject unsatisfiable requests', async t => {
  const s = await boot(t);
  const paper = await s.app.store.create({title:'Range requests'});
  await s.upload(paper.id, '0123456789');
  const suffix = await s.call(`/api/papers/${paper.id}/pdf`, {cookie:s.admin, headers:{Range:'bytes=-5'}});
  assert.equal(suffix.status, 206);
  assert.equal(await suffix.text(), '56789');
  assert.equal(suffix.headers.get('content-range'), 'bytes 14-18/19');
  const invalid = await s.call(`/api/papers/${paper.id}/pdf`, {cookie:s.admin, headers:{Range:'bytes=99-'}});
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */19');
});

test('application shutdown waits for active indexing before closing the database', async t => {
  let started, release;
  const entered = new Promise(resolve => { started = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  const s = await boot(t, {fulltext:{checkSandbox:async()=>{}, extract:async()=>{started(); await pending; return {pages:['finished'],truncated:false};}}});
  const paper = await s.app.store.create({title:'Shutdown'});
  const response = await s.call(`/api/papers/${paper.id}/pdf`, {cookie:s.admin, method:'PUT', body:pdfBytes('waiting'), headers:{'Content-Type':'application/pdf','X-File-Name':'paper.pdf'}});
  assert.equal(response.status, 200); await response.arrayBuffer(); await entered;
  let closed = false;
  const closing = s.app.close().then(() => { closed = true; });
  try { await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(closed, false); }
  finally { release(); await closing; }
  assert.equal(s.app.fulltext.index.db, null);
});

test('detaching a PDF or deleting the paper removes its text', async (t) => {
  const s = await boot(t);
  const first = await s.app.store.create({ title: 'Detached' });
  const second = await s.app.store.create({ title: 'Deleted' });
  await s.upload(first.id, 'alpha words');
  await s.upload(second.id, 'beta words');
  assert.equal((await s.call(`/api/papers/${first.id}/pdf`, { cookie: s.admin, method: 'DELETE' })).status, 200);
  assert.equal((await s.call(`/api/papers/${second.id}`, { cookie: s.admin, method: 'DELETE' })).status, 200);
  await s.app.fulltext.idle();
  assert.deepEqual(s.app.fulltext.index.docs(), []);
});

test('full backup never contains PDF text', async (t) => {
  const s = await boot(t);
  const paper = await s.app.store.create({ title: 'Backed up' });
  await s.upload(paper.id, 'zebrasecretword');
  const backup = await (await s.call('/api/admin/backup', { cookie: s.admin })).text();
  assert.ok(backup.length > 100);
  assert.doesNotMatch(backup, /zebrasecretword|fulltext\.sqlite/);
});

test('full-text indexing is off unless the server is asked for it', async (t) => {
  const s = await boot(t, { fulltext: null });
  assert.equal(s.app.fulltext, null);
  await assert.rejects(fs.stat(path.join(s.dir, 'fulltext.sqlite')), { code: 'ENOENT' });
});

test('a full restore rebuilds the PDF text index from the restored library', async (t) => {
  const s = await boot(t);
  const kept = await s.app.store.create({ title: 'Kept' });
  await s.upload(kept.id, 'keptword');
  const backup = await (await s.call('/api/admin/backup', { cookie: s.admin })).json();
  const later = await s.app.store.create({ title: 'Added after backup' });
  await s.upload(later.id, 'laterword');
  assert.equal(s.app.fulltext.index.docs().length, 2);
  const restored = await s.call('/api/admin/restore', { cookie: s.admin, method: 'POST', body: { confirm: 'RESTORE ALL DATA', backup } });
  assert.equal(restored.status, 200, await restored.clone().text());
  await new Promise((r) => setTimeout(r, 20));
  await s.app.fulltext.idle();
  assert.deepEqual(s.app.fulltext.index.docs().map((row) => row.paperId), [kept.id]);
  assert.deepEqual(s.app.fulltext.index.search('laterword').results, []);
  assert.equal(s.app.fulltext.index.search('keptword').results[0].paperId, kept.id);
});

const search = async (s, cookie, q) => {
  const response = await s.call('/api/papers/fulltext?q=' + encodeURIComponent(q), { cookie });
  assert.equal(response.status, 200, q);
  return (await response.json()).data;
};

test('fulltext search returns page and snippet', async (t) => {
  const s = await boot(t);
  const paper = await s.app.store.create({ title: 'Paged paper' });
  await s.upload(paper.id, 'intro text|deep residual zebra');
  const data = await search(s, s.admin, 'zebra');
  assert.equal(data.status, 'ready');
  assert.equal(data.indexed, 1);
  assert.equal(data.total, 1);
  assert.equal(data.results[0].paperId, paper.id);
  assert.equal(data.results[0].page, 2);
  assert.match(data.results[0].snippet.text, /zebra/);
  assert.equal(data.results[0].source, 'stored');
});

test('visitor can search full text', async (t) => {
  const s = await boot(t);
  const paper = await s.app.store.create({ title: 'Public paper' });
  await s.upload(paper.id, 'visible zebra');
  await s.app.settingsStore.createAccount({ username: 'visitor-a', role: 'visitor', password: 'visitor-a-password' });
  const visitor = await s.login('visitor-a', 'visitor-a-password');
  assert.equal((await search(s, visitor, 'zebra')).results[0].paperId, paper.id);
  assert.equal((await s.call('/api/papers/fulltext?q=zebra')).status, 401);
});

test('short query returns no results without error', async (t) => {
  const s = await boot(t);
  const paper = await s.app.store.create({ title: 'Short' });
  await s.upload(paper.id, 'ab 機制研究');
  assert.deepEqual((await search(s, s.admin, 'ab')).results, []);
  assert.equal((await search(s, s.admin, '機制')).results[0].paperId, paper.id);
  assert.deepEqual((await search(s, s.admin, '')).results, []);
  assert.deepEqual((await search(s, s.admin, 'NEAR( "x')).results, []);
  assert.equal((await search(s, s.admin, 'z'.repeat(5000))).results.length, 0);
});

test('fulltext without sandbox reports unavailable', async (t) => {
  const s = await boot(t, { fulltext: { extract: fakeExtract, checkSandbox: async () => { throw new Error('missing'); } } });
  const data = await search(s, s.admin, 'zebra');
  assert.equal(data.status, 'unavailable');
  assert.deepEqual(data.results, []);
});

test('fulltext on a server without indexing reports off', async (t) => {
  const s = await boot(t, { fulltext: null });
  const data = await search(s, s.admin, 'zebra');
  assert.equal(data.status, 'off');
  assert.deepEqual(data.results, []);
});

test('status is admin only and rebuild is admin only and requires Origin', async (t) => {
  const s = await boot(t);
  const paper = await s.app.store.create({ title: 'Rebuilt' });
  await s.upload(paper.id, 'rebuild words');
  const status = (await (await s.call('/api/index/status', { cookie: s.admin })).json()).data;
  assert.equal(status.metadata.documentCount, 1);
  assert.equal(status.fulltext.status, 'ready');
  assert.equal(status.fulltext.indexed, 1);
  await s.app.settingsStore.createAccount({ username: 'editor-a', role: 'editor', password: 'editor-a-password' });
  const editor = await s.login('editor-a', 'editor-a-password');
  assert.equal((await s.call('/api/index/status', { cookie: editor })).status, 403);
  assert.equal((await s.call('/api/index/fulltext/rebuild', { cookie: editor, method: 'POST' })).status, 403);
  assert.equal((await s.call('/api/index/fulltext/rebuild', { cookie: s.admin, method: 'POST', origin: null })).status, 403);
  const rebuilt = await s.call('/api/index/fulltext/rebuild', { cookie: s.admin, method: 'POST' });
  assert.equal(rebuilt.status, 202);
  assert.ok(['ready', 'indexing'].includes((await rebuilt.json()).data.fulltext.status));
  await s.app.fulltext.idle();
  assert.equal((await search(s, s.admin, 'rebuild')).results[0].paperId, paper.id);
});

test('deleted paper never appears', async (t) => {
  const s = await boot(t);
  const paper = await s.app.store.create({ title: 'Gone' });
  await s.upload(paper.id, 'vanishing words');
  s.app.store.data.papers = s.app.store.data.papers.filter((item) => item.id !== paper.id);
  assert.deepEqual((await search(s, s.admin, 'vanishing')).results, []);
});

// Online PDFs: the fake downloader serves "%PDF-1.4 <marker>" for each arXiv URL.
const onlineTexts = new Map([['https://arxiv.org/pdf/1706.03762', 'cover|attention onlineword']]);
const fakeDownload = async (url) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fulltext-download-'));
  const filename = path.join(dir, 'paper.pdf');
  await fs.writeFile(filename, `%PDF-1.4 ${onlineTexts.get(url) ?? ''}`);
  return { filename, release: () => fs.rm(dir, { recursive: true, force: true }) };
};
const withOnline = { extract: fakeExtract, checkSandbox: async () => {}, download: fakeDownload };

test('online PDFs are indexed by default and the admin switch turns them off', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fulltext-online-seed-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const s = await boot(t, { fulltext: withOnline });
  const paper = await s.app.store.create({ title: 'Attention', arxiv: '1706.03762' });
  await s.app.fulltext.reconcile();
  await s.app.fulltext.idle();
  const found = await search(s, s.admin, 'onlineword');
  assert.equal(found.results[0].paperId, paper.id);
  assert.equal(found.results[0].source, 'online');
  assert.equal(found.results[0].page, 2);
  let status = (await (await s.call('/api/index/status', { cookie: s.admin })).json()).data;
  assert.equal(status.fulltext.online, true);

  await s.app.settingsStore.createAccount({ username: 'editor-b', role: 'editor', password: 'editor-b-password' });
  const editor = await s.login('editor-b', 'editor-b-password');
  assert.equal((await s.call('/api/settings/fulltext-online', { cookie: editor, method: 'PUT', body: { enabled: false } })).status, 403);
  assert.equal((await s.call('/api/settings/fulltext-online', { cookie: s.admin, method: 'PUT', body: { enabled: false }, origin: null })).status, 403);
  const off = await s.call('/api/settings/fulltext-online', { cookie: s.admin, method: 'PUT', body: { enabled: false } });
  assert.equal(off.status, 200);
  assert.equal((await off.json()).data.enabled, false);
  assert.deepEqual((await search(s, s.admin, 'onlineword')).results, []);
  status = (await (await s.call('/api/index/status', { cookie: s.admin })).json()).data;
  assert.equal(status.fulltext.online, false);
  assert.equal(s.app.settingsStore.data.fulltextOnline, false);

  const on = await s.call('/api/settings/fulltext-online', { cookie: s.admin, method: 'PUT', body: { enabled: true } });
  assert.equal((await on.json()).data.enabled, true);
  await s.app.fulltext.idle();
  assert.equal((await search(s, s.admin, 'onlineword')).results[0].paperId, paper.id);
});

test('visitors do not get online PDF text, which they cannot open', async (t) => {
  const s = await boot(t, { fulltext: withOnline });
  await s.app.store.create({ title: 'Attention', arxiv: '1706.03762' });
  await s.app.fulltext.reconcile();
  await s.app.fulltext.idle();
  await s.app.settingsStore.createAccount({ username: 'visitor-b', role: 'visitor', password: 'visitor-b-password' });
  const visitor = await s.login('visitor-b', 'visitor-b-password');
  assert.deepEqual((await search(s, visitor, 'onlineword')).results, []);
  assert.equal((await search(s, s.admin, 'onlineword')).results.length, 1);
});

test('an arXiv paper added or re-linked through the API is indexed without waiting for the hourly pass', async (t) => {
  onlineTexts.set('https://arxiv.org/pdf/2401.00001', 'cover|freshlyadded words');
  let downloads = 0;
  const s = await boot(t, { fulltext: { ...withOnline, download: (url) => { downloads++; return fakeDownload(url); } } });
  const created = await s.call('/api/papers', { cookie: s.admin, method: 'POST', body: { title: 'Fresh', url: 'https://arxiv.org/abs/1706.03762' } });
  assert.equal(created.status, 201);
  const paper = (await created.json()).data;
  await s.app.fulltext.idle();
  assert.equal((await search(s, s.admin, 'onlineword')).results[0]?.paperId, paper.id);
  const starred = await s.call(`/api/papers/${paper.id}`, { cookie: s.admin, method: 'PATCH', body: { flagged: true } });
  assert.equal(starred.status, 200);
  await s.app.fulltext.idle();
  assert.equal(downloads, 1, 'an unrelated edit does not download again');
  const moved = await s.call(`/api/papers/${paper.id}`, { cookie: s.admin, method: 'PATCH', body: { url: 'https://arxiv.org/abs/2401.00001' } });
  assert.equal(moved.status, 200);
  await s.app.fulltext.idle();
  assert.deepEqual((await search(s, s.admin, 'onlineword')).results, []);
  assert.equal((await search(s, s.admin, 'freshlyadded')).results[0]?.paperId, paper.id);
});

test('the server starts with a corrupt PDF text index', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fulltext-corrupt-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'fulltext.sqlite'), 'garbage'.repeat(500));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: PASSWORD, fulltext: { extract: fakeExtract, checkSandbox: async () => {} } });
  t.after(() => app.close());
  assert.equal(app.fulltext.status().status, 'ready');
});

test('visitors still get stored-PDF hits when online hits fill the limit', async (t) => {
  for (const id of ['2401.10001', '2401.10002', '2401.10003']) onlineTexts.set(`https://arxiv.org/pdf/${id}`, 'cover|crowdword crowdword crowdword');
  const s = await boot(t, { fulltext: withOnline });
  for (const id of ['2401.10001', '2401.10002', '2401.10003']) await s.app.store.create({ title: id, arxiv: id });
  await s.app.fulltext.reconcile();
  await s.app.fulltext.idle();
  const stored = await s.app.store.create({ title: 'Stored one' });
  await s.upload(stored.id, 'cover|a long page that mentions crowdword once among many other ordinary words of text');
  await s.app.settingsStore.createAccount({ username: 'visitor-c', role: 'visitor', password: 'visitor-c-password' });
  const visitor = await s.login('visitor-c', 'visitor-c-password');
  assert.equal((await search(s, s.admin, 'crowdword')).results.at(-1).paperId, stored.id, 'the stored hit ranks last');
  const response = await s.call('/api/papers/fulltext?limit=2&q=crowdword', { cookie: visitor });
  assert.deepEqual((await response.json()).data.results.map((item) => item.paperId), [stored.id]);
});

test('opt-in DOI lookup indexes a working alternate edition, checks reader access and removes stale text', async t => {
  let lookups = 0;
  const url = 'https://arxiv.org/pdf/2501.12345';
  const doi = '10.1234/forest.42';
  const s = await boot(t, { fulltext: { ...withOnline, metadataFetch: async () => {
    lookups++;
    return Response.json({ doi, locations: [
      { is_oa: true, pdf_url: 'https://openaccess.thecvf.com/papers/forest.pdf' },
      { is_oa: true, pdf_url: url },
    ] });
  }, download: async candidate => {
    if (candidate !== url) throw new Error('Unavailable');
    onlineTexts.set(url, 'first|forestcanopy');
    return fakeDownload(url);
  } } });
  const paper = await s.app.store.create({ title: 'Forest example', doi });
  await s.app.fulltext.reconcile();
  await s.app.fulltext.idle();
  assert.equal(lookups, 0);
  const setDoi = doi => s.call('/api/settings/fulltext-online', { cookie: s.admin, method: 'PUT', body: { enabled: true, doi } });
  assert.equal((await setDoi('yes')).status, 400);
  assert.equal((await setDoi(true)).status, 200);
  await s.app.fulltext.idle();
  await s.app.fulltext.reconcile();
  await s.app.fulltext.idle();
  assert.equal(lookups, 1);
  assert.equal((await search(s, s.admin, 'forestcanopy')).results[0].page, 2);
  const list = async cookie => (await (await s.call('/api/papers', { cookie })).json()).data[0];
  assert.equal((await list(s.admin)).resolvedPdfUrl, url);
  assert.equal(s.app.store.get(paper.id).resolvedPdfUrl, undefined);
  await s.app.settingsStore.createAccount({ username: 'visitor-c', role: 'visitor', password: 'visitor-c-password' });
  assert.equal((await list(await s.login('visitor-c', 'visitor-c-password'))).resolvedPdfUrl, undefined);
  await setDoi(false);
  assert.deepEqual((await search(s, s.admin, 'forestcanopy')).results, []);
  assert.equal((await list(s.admin)).resolvedPdfUrl, undefined);
});
