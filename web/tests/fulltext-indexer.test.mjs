import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FullTextIndex } from '../src/fulltext-index.mjs';
import { FullTextIndexer } from '../src/fulltext-indexer.mjs';

// A fake extractor whose calls the test resolves by hand; `auto` answers at once from the file text.
function fakeExtract({ auto = true } = {}) {
  const calls = [];
  const extract = async (filename) => {
    const text = await fs.readFile(filename, 'utf8');
    if (auto) {
      if (text.startsWith('SANDBOX')) throw Object.assign(new Error('no sandbox'), { reason: 'sandbox' });
      if (text.startsWith('BROKEN')) throw Object.assign(new Error('broken'), { reason: 'failed' });
      return { pages: text.split('|'), truncated: false };
    }
    return new Promise((resolve, reject) => calls.push({ filename, text, resolve, reject }));
  };
  return { extract, calls };
}

async function setup(t, { auto = true, checkSandbox = async () => {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fulltext-indexer-'));
  const pdfDir = path.join(dir, 'pdfs');
  await fs.mkdir(pdfDir);
  const papers = [];
  const fake = fakeExtract({ auto });
  const index = new FullTextIndex({ file: path.join(dir, 'fulltext.sqlite') });
  const indexer = new FullTextIndexer({ index, papers: () => papers, pdfDir, config: {}, extract: fake.extract, checkSandbox });
  t.after(async () => { await indexer.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const addPaper = async (id, text, storedName = `${id}.pdf`) => {
    await fs.writeFile(path.join(pdfDir, storedName), text);
    const existing = papers.find((paper) => paper.id === id);
    if (existing) existing.pdf = { storedName };
    else papers.push({ id, title: id, pdf: { storedName } });
  };
  const found = (q) => index.search(q).results.map((item) => item.paperId);
  const until = async (predicate) => { for (let i = 0; i < 200 && !predicate(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(predicate(), 'condition never became true'); };
  return { dir, pdfDir, papers, index, indexer, fake, addPaper, found, until };
}

test('indexes new stored PDFs on start', async (t) => {
  const s = await setup(t);
  await s.addPaper('a', 'first page|zebra second page');
  await s.indexer.start();
  await s.indexer.idle();
  assert.deepEqual(s.found('zebra'), ['a']);
  assert.equal(s.indexer.status().status, 'ready');
  assert.equal(s.indexer.status().indexed, 1);
});

test('skips files of 10 MB and up as too-large', async (t) => {
  const s = await setup(t);
  await s.addPaper('big', 'x');
  await fs.truncate(path.join(s.pdfDir, 'big.pdf'), 10 * 1024 * 1024);
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(s.index.docs()[0].status, 'too-large');
  assert.equal(s.indexer.status().tooLarge, 1);
});

test('extract failures are recorded with their reason', async (t) => {
  const s = await setup(t);
  await s.addPaper('bad', 'BROKEN');
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(s.index.docs()[0].status, 'failed');
  assert.equal(s.index.docs()[0].error, 'failed');
});

test('stale extraction result is discarded', async (t) => {
  const s = await setup(t, { auto: false });
  await s.addPaper('a', 'OLD words');
  await s.indexer.start();
  await s.until(() => s.fake.calls.length === 1);
  await s.addPaper('a', 'NEW words', 'a-2.pdf');
  s.indexer.enqueue('a');
  s.fake.calls[0].resolve({ pages: ['OLD words'], truncated: false });
  await s.until(() => s.fake.calls.length === 2);
  s.fake.calls[1].resolve({ pages: ['NEW words'], truncated: false });
  await s.indexer.idle();
  assert.deepEqual(s.found('old'), []);
  assert.deepEqual(s.found('new'), ['a']);
});

test('delete during extraction leaves no rows', async (t) => {
  const s = await setup(t, { auto: false });
  await s.addPaper('a', 'doomed words');
  await s.indexer.start();
  await s.until(() => s.fake.calls.length === 1);
  s.papers.splice(0, 1);
  s.indexer.remove('a');
  s.fake.calls[0].resolve({ pages: ['doomed words'], truncated: false });
  await s.indexer.idle();
  assert.deepEqual(s.index.docs(), []);
  assert.deepEqual(s.found('doomed'), []);
});

test('detached PDF is removed by reconcile', async (t) => {
  const s = await setup(t);
  await s.addPaper('a', 'kept words');
  await s.indexer.start();
  await s.indexer.idle();
  delete s.papers[0].pdf;
  await s.indexer.reconcile();
  await s.indexer.idle();
  assert.deepEqual(s.index.docs(), []);
});

test('restore drops index and ignores in-flight job', async (t) => {
  const s = await setup(t, { auto: false });
  await s.addPaper('a', 'before restore');
  await s.indexer.start();
  await s.until(() => s.fake.calls.length === 1);
  s.indexer.pause();
  s.fake.calls[0].resolve({ pages: ['STALE before restore'], truncated: false });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(s.found('stale'), [], 'paused job wrote nothing');
  s.papers.splice(0, 1);
  await s.addPaper('b', 'after restore');
  const resumed = s.indexer.resume({ rebuild: true });
  await s.until(() => s.fake.calls.length === 2);
  s.fake.calls[1].resolve({ pages: ['after restore'], truncated: false });
  await resumed;
  await s.indexer.idle();
  assert.deepEqual(s.index.docs().map((row) => row.paperId), ['b']);
  assert.deepEqual(s.found('stale'), []);
});

test('sandbox failure makes status unavailable', async (t) => {
  const s = await setup(t, { checkSandbox: async () => { throw new Error('missing'); } });
  await s.addPaper('a', 'words');
  await s.indexer.start();
  await s.indexer.idle();
  assert.deepEqual(s.indexer.status(), { status: 'unavailable', reason: 'PDF text search needs the PDF sandbox (npm run build:sandbox).', indexed: 0, noText: 0, failed: 0, tooLarge: 0, pending: 0, total: 0 });
  assert.deepEqual(s.index.docs(), []);
});

test('a sandbox failure during extraction stops the queue as unavailable', async (t) => {
  let checks = 0;
  const s = await setup(t, { checkSandbox: async () => { if (++checks > 1) throw new Error('gone'); } });
  await s.addPaper('a', 'SANDBOX');
  await s.addPaper('b', 'fine words');
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(s.indexer.status().status, 'unavailable');
  assert.deepEqual(s.found('fine'), []);
});

test('unchanged PDFs are not extracted again on restart', async (t) => {
  const s = await setup(t);
  let count = 0;
  const original = s.indexer.extract;
  s.indexer.extract = async (...args) => { count++; return original(...args); };
  await s.addPaper('a', 'stable words');
  await s.indexer.start();
  await s.indexer.idle();
  await s.indexer.reconcile();
  await s.indexer.idle();
  assert.equal(count, 1);
});

// Online sources: a fake downloader writes the marker for the URL into a temp file the extractor reads.
async function onlineSetup(t, { online = true, failUrls = new Set() } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fulltext-online-'));
  const papers = [];
  const texts = new Map();
  const downloads = [], sleeps = [], released = [];
  let clock = 1_000_000;
  const state = { online };
  const download = async (url) => {
    downloads.push(url);
    if (failUrls.has(url)) throw Object.assign(new Error('offline'), { code: 'ONLINE_PDF_UNAVAILABLE' });
    const filename = path.join(dir, `download-${downloads.length}.pdf`);
    await fs.writeFile(filename, texts.get(url) ?? '');
    return { filename, release: async () => { released.push(filename); await fs.rm(filename, { force: true }); } };
  };
  const extract = async (filename) => ({ pages: (await fs.readFile(filename, 'utf8')).split('|'), truncated: false });
  const index = new FullTextIndex({ file: path.join(dir, 'fulltext.sqlite') });
  const indexer = new FullTextIndexer({
    index, papers: () => papers, pdfDir: dir, config: {}, extract, checkSandbox: async () => {},
    online: () => state.online, download, now: () => clock, sleep: async (ms) => { sleeps.push(ms); clock += ms; },
  });
  t.after(async () => { await indexer.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const arxivPaper = (id, arxiv, text) => { texts.set(`https://arxiv.org/pdf/${arxiv}`, text); papers.push({ id, title: id, arxiv }); };
  return { dir, papers, texts, index, indexer, state, downloads, sleeps, released, arxivPaper, advance: (ms) => { clock += ms; }, found: (q) => index.search(q).results.map((item) => item.paperId) };
}

test('online off: an arXiv-only paper is not downloaded', async (t) => {
  const s = await onlineSetup(t, { online: false });
  s.arxivPaper('a', '1706.03762', 'attention words');
  await s.indexer.start();
  await s.indexer.idle();
  assert.deepEqual(s.downloads, []);
  assert.deepEqual(s.index.docs(), []);
});

test('online on indexes an arXiv paper and keeps no PDF', async (t) => {
  const s = await onlineSetup(t);
  s.arxivPaper('a', '1706.03762', 'cover|attention words');
  await s.indexer.start();
  await s.indexer.idle();
  assert.deepEqual(s.downloads, ['https://arxiv.org/pdf/1706.03762']);
  const [row] = s.index.docs();
  assert.equal(row.status, 'indexed');
  assert.equal(row.source, 'online');
  assert.equal(row.key, 'https://arxiv.org/pdf/1706.03762');
  assert.equal(s.index.search('attention').results[0].source, 'online');
  assert.equal(s.index.search('attention').results[0].page, 2);
  assert.equal(s.released.length, 1);
  await assert.rejects(fs.stat(s.released[0]), { code: 'ENOENT' });
});

test('stored PDFs go first and downloads are spaced 3 s apart', async (t) => {
  const s = await onlineSetup(t);
  s.arxivPaper('a', '1706.03762', 'first online');
  s.arxivPaper('b', '1512.03385', 'second online');
  await fs.writeFile(path.join(s.dir, 'c.pdf'), 'stored words');
  s.papers.push({ id: 'c', title: 'c', pdf: { storedName: 'c.pdf' } });
  const order = [];
  const extract = s.indexer.extract;
  s.indexer.extract = async (filename, options) => { order.push(path.basename(filename)); return extract(filename, options); };
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(order[0], 'c.pdf');
  assert.equal(s.downloads.length, 2);
  assert.deepEqual(s.sleeps.filter((ms) => ms > 0).length, 1);
  assert.ok(s.sleeps.every((ms) => ms <= 3000));
  assert.equal(s.sleeps.reduce((sum, ms) => sum + ms, 0), 3000);
});

test('failed download retried after 24 h, at most 3 times', async (t) => {
  const url = 'https://arxiv.org/pdf/1706.03762';
  const s = await onlineSetup(t, { failUrls: new Set([url]) });
  s.arxivPaper('a', '1706.03762', 'never');
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(s.downloads.length, 1);
  assert.equal(s.index.docs()[0].status, 'failed');
  assert.equal(s.index.docs()[0].attempts, 1);
  await s.indexer.reconcile(); await s.indexer.idle();
  assert.equal(s.downloads.length, 1, 'not retried before 24 h');
  for (const expected of [2, 3]) {
    s.advance(86_400_000);
    await s.indexer.reconcile(); await s.indexer.idle();
    assert.equal(s.downloads.length, expected);
  }
  s.advance(86_400_000);
  await s.indexer.reconcile(); await s.indexer.idle();
  assert.equal(s.downloads.length, 3, 'gives up after 3 attempts');
  assert.equal(s.index.docs()[0].attempts, 3);
});

test('turning online off removes online rows', async (t) => {
  const s = await onlineSetup(t);
  s.arxivPaper('a', '1706.03762', 'attention words');
  await s.indexer.start();
  await s.indexer.idle();
  s.state.online = false;
  await s.indexer.onlineChanged();
  assert.deepEqual(s.index.docs(), []);
  s.state.online = true;
  await s.indexer.onlineChanged();
  await s.indexer.idle();
  assert.deepEqual(s.found('attention'), ['a']);
});

test('a stored PDF replaces the online source', async (t) => {
  const s = await onlineSetup(t);
  s.arxivPaper('a', '1706.03762', 'online words');
  await s.indexer.start();
  await s.indexer.idle();
  await fs.writeFile(path.join(s.dir, 'a.pdf'), 'stored words');
  s.papers[0].pdf = { storedName: 'a.pdf' };
  s.indexer.enqueue('a');
  await s.indexer.idle();
  assert.equal(s.index.docs()[0].source, 'stored');
  assert.deepEqual(s.found('online'), []);
  assert.deepEqual(s.found('stored'), ['a']);
});

test('one sandbox failure whose re-check passes skips that PDF for now and keeps indexing', async (t) => {
  const s = await setup(t);
  await s.addPaper('a', 'SANDBOX');
  await s.addPaper('b', 'fine words');
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(s.indexer.status().status, 'ready');
  assert.deepEqual(s.found('fine'), ['b']);
  assert.deepEqual(s.index.docs().map((row) => row.paperId), ['b'], 'no row, so the next reconcile tries it again');
  await s.addPaper('a', 'later words');
  await s.indexer.reconcile();
  await s.indexer.idle();
  assert.deepEqual(s.found('later'), ['a']);
});

test('rebuild re-checks the sandbox and recovers from unavailable', async (t) => {
  let sandbox = false;
  const s = await setup(t, { checkSandbox: async () => { if (!sandbox) throw new Error('missing'); } });
  await s.addPaper('a', 'words here');
  await s.indexer.start();
  assert.equal(s.indexer.status().status, 'unavailable');
  sandbox = true;
  s.indexer.pause();
  await s.indexer.resume({ rebuild: true });
  await s.indexer.idle();
  assert.equal(s.indexer.status().status, 'ready');
  assert.deepEqual(s.found('words'), ['a']);
});

test('a corrupt index file is recreated on start', async (t) => {
  const s = await setup(t);
  await fs.writeFile(path.join(s.dir, 'fulltext.sqlite'), 'this is not a database'.repeat(100));
  await s.addPaper('a', 'words here');
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(s.indexer.status().status, 'ready');
  assert.deepEqual(s.found('words'), ['a']);
});

test('an index that cannot be opened reports unavailable instead of throwing', async (t) => {
  const s = await setup(t);
  await fs.mkdir(path.join(s.dir, 'fulltext.sqlite'));
  await s.addPaper('a', 'words here');
  await s.indexer.start();
  assert.equal(s.indexer.status().status, 'unavailable');
  assert.match(s.indexer.status().reason, /could not open/);
});

test('refresh and status do not load unrelated document records', async t => {
  const s = await setup(t);
  await s.addPaper('a', 'river');
  await s.indexer.start();
  await s.indexer.idle();
  s.index.docs = () => assert.fail('read every document');
  await s.indexer.refresh('a');
  assert.equal(s.indexer.status().total, 1);
  s.indexer.pending.add('a');
  s.indexer.pending.add('b');
  assert.equal(s.indexer.status().total, 2);
});

test('DOI discovery gives exhausted direct downloads one new bounded retry cycle', async t => {
  const s = await onlineSetup(t, { failUrls: new Set(['https://arxiv.org/pdf/2501.12345']) });
  s.arxivPaper('a', '2501.12345', 'missing');
  s.papers[0].doi = '10.1234/forest';
  await s.indexer.start();
  await s.indexer.idle();
  s.indexer.doiEnabled = () => true;
  const candidate = 'https://aclanthology.org/2025.example.123.pdf';
  s.texts.set(candidate, 'working copy');
  s.indexer.resolveDoi = async function* () { yield candidate; };
  await s.indexer.reconcile(); await s.indexer.idle();
  assert.deepEqual(s.found('working'), ['a']);
  assert.equal(s.indexer.resolvedUrl(s.papers[0]), candidate);
  s.papers[0].doi = '10.1234/another';
  assert.equal(s.indexer.resolvedUrl(s.papers[0]), '');
});

test('a refusal stops retries for the unchanged source, including when DOI discovery starts later', async t => {
  const s = await onlineSetup(t);
  const direct = 'https://openreview.net/pdf?id=ForestStudy';
  const other = 'https://aclanthology.org/2025.example.123.pdf';
  const paper = { id: 'forest', title: 'Forest study', url: 'https://openreview.net/forum?id=ForestStudy', doi: '10.1234/forest' };
  s.papers.push(paper);
  const calls = [];
  const download = s.indexer.download;
  s.indexer.download = async url => {
    calls.push(url);
    if (url !== other) throw Object.assign(new Error('denied'), { reason: 'access-denied' });
    return download(url);
  };
  s.texts.set(other, 'readable forest copy');
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(s.index.doc(paper.id).error, 'access-denied');
  s.advance(86_400_000);
  await s.indexer.reconcile();
  await s.indexer.idle();
  assert.deepEqual(calls, [direct]);
  s.indexer.doiEnabled = () => true;
  s.indexer.resolveDoi = async function* () {
    yield direct;
    yield 'https://openreview.net/pdf?id=RefusedMirror';
    yield other;
  };
  await s.indexer.reconcile();
  await s.indexer.idle();
  assert.deepEqual(calls, [direct, other]);
  assert.equal(s.indexer.resolvedUrl(paper), other);
  assert.deepEqual(s.found('readable'), [paper.id]);
});

test('a refused DOI candidate stays out of the index and a changed DOI is eligible', async t => {
  const s = await onlineSetup(t);
  const paper = { id: 'ridge', title: 'Ridge study', doi: '10.1234/ridge' };
  s.papers.push(paper);
  s.indexer.doiEnabled = () => true;
  const calls = [];
  s.indexer.resolveDoi = async function* (doi) {
    calls.push(doi);
    yield 'https://openaccess.thecvf.com/papers/Ridge.pdf';
  };
  s.indexer.download = async () => { throw Object.assign(new Error('denied'), { reason: 'access-denied' }); };
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(s.index.doc(paper.id).error, 'access-denied');
  assert.equal(s.indexer.resolvedUrl(paper), '');
  s.advance(86_400_000);
  await s.indexer.reconcile();
  await s.indexer.idle();
  assert.deepEqual(calls, ['10.1234/ridge']);
  paper.doi = '10.1234/hill';
  await s.indexer.refresh(paper.id);
  await s.indexer.idle();
  assert.deepEqual(calls, ['10.1234/ridge', '10.1234/hill']);
});

test('a temporary failure on an independent source retries only that source', async t => {
  const s = await onlineSetup(t);
  const paper = { id: 'valley', title: 'Valley study', doi: '10.1234/valley' };
  const denied = 'https://openaccess.thecvf.com/papers/Valley.pdf';
  const transient = 'https://aclanthology.org/2025.example.456.pdf';
  s.papers.push(paper);
  s.indexer.doiEnabled = () => true;
  s.indexer.resolveDoi = async function* () { yield denied; yield transient; };
  const download = s.indexer.download;
  const calls = [];
  s.texts.set(transient, 'rainfall data');
  s.indexer.download = async url => {
    calls.push(url);
    if (url === denied) throw Object.assign(new Error('denied'), { reason: 'access-denied' });
    if (calls.length === 2) throw new Error('temporary failure');
    return download(url);
  };
  await s.indexer.start();
  await s.indexer.idle();
  assert.equal(s.index.doc(paper.id).error, 'download');
  assert.equal(s.indexer.matchesSource(paper, s.index.doc(paper.id)), true);
  await s.indexer.reconcile();
  await s.indexer.idle();
  assert.deepEqual(calls, [denied, transient]);
  s.advance(86_400_000);
  await s.indexer.reconcile();
  await s.indexer.idle();
  assert.deepEqual(calls, [denied, transient, transient]);
  assert.deepEqual(s.found('rainfall'), [paper.id]);
});
