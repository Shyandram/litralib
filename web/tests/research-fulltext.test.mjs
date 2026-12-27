// Ask these papers over PDF page text: page passages, tag scope, freshness and permissions. All papers are fictional.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FullTextIndex } from '../src/fulltext-index.mjs';
import { PagePassages, isBibliography } from '../src/page-passages.mjs';
import { createPaperlibServer } from '../src/server.mjs';

const filler = (topic, count = 14) => Array.from({ length: count }, (_, i) => `Background sentence ${i} describes ${topic} in general terms.`).join(' ');
async function indexWith(t, documents) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'page-passages-'));
  const index = new FullTextIndex({ file: path.join(dir, 'fulltext.sqlite') });
  await index.open();
  t.after(async () => { index.close(); await fs.rm(dir, { recursive: true, force: true }); });
  for (const [id, pages] of Object.entries(documents)) index.replace(id, { source: 'stored', key: `${id}.pdf:1:1`, pages });
  return index;
}
const passagesOver = (index, sameDocument = () => true) => new PagePassages({ index: () => index, sameDocument });
const papers = (...ids) => ids.map((id) => ({ id, title: `Study ${id}` }));

test('A question that no page answers word for word still finds the page sharing its distinctive words', async (t) => {
  const index = await indexWith(t, { alder: [filler('forests'), `${filler('soils')} The dropout rate was fixed at 0.15 for the seedling classifier.`], birch: [filler('rivers')] });
  const found = passagesOver(index).find('Which dropout rates did the authors choose for their seedling classifier?', papers('alder', 'birch'));
  assert.equal(found[0].paperId, 'alder');
  assert.equal(found[0].page, 2);
  assert.match(found[0].snippet, /0\.15/);
  assert.ok(found[0].snippet.length <= 1400);
});

test('Page search is limited to the given papers before its result limit', async (t) => {
  const crowd = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`crowd${i}`, ['Seedling dropout classifier. Seedling dropout classifier.']]));
  const index = await indexWith(t, { ...crowd, alder: [`${filler('soils', 30)} One seedling was measured.`] });
  const found = passagesOver(index).find('seedling dropout classifier', papers('alder'));
  assert.deepEqual([...new Set(found.map((item) => item.paperId))], ['alder']);
});

test('One paper cannot fill the page passages', async (t) => {
  const index = await indexWith(t, { alder: Array.from({ length: 12 }, () => 'Seedling dropout classifier results.'), birch: [`${filler('rivers')} A seedling grew.`] });
  const found = passagesOver(index).find('seedling dropout classifier', papers('alder', 'birch'));
  assert.equal(found.filter((item) => item.paperId === 'alder').length, 3);
  assert.ok(found.some((item) => item.paperId === 'birch'));
});

test('Reference lists are not evidence, but an appendix after them is', async (t) => {
  const references = Array.from({ length: 12 }, (_, i) => `[${i + 1}] A. Author and B. Writer. Seedling dropout classifier part ${i}. In Proceedings of the Fictional Conference, pages 1–9, 2024.`).join(' ');
  assert.equal(isBibliography(references), true);
  assert.equal(isBibliography('We follow the protocol of [3] and [7], and train for 200 epochs on 2024 images as in [12].'), false);
  const index = await indexWith(t, { alder: [references, 'Appendix A. The seedling dropout classifier uses three layers.'] });
  assert.deepEqual(passagesOver(index).find('seedling dropout classifier', papers('alder')).map((item) => item.page), [2]);
});

test('Text of another document than the one the reader opens is left out, and a changed page is not current', async (t) => {
  const index = await indexWith(t, { alder: ['The seedling classifier uses dropout.'], birch: ['The seedling classifier uses dropout.'] });
  const source = passagesOver(index, (paper) => paper.id !== 'birch');
  const [found, ...others] = source.find('seedling dropout', papers('alder', 'birch'));
  assert.equal(found.paperId, 'alder'); assert.equal(others.length, 0);
  const [alder] = papers('alder');
  assert.equal(source.current(alder, found.page, found.version), true);
  index.replace('alder', { source: 'stored', key: 'alder.pdf:2:2', pages: ['The seedling classifier uses dropout.'] });
  assert.equal(source.current(alder, found.page, found.version), false);
  index.remove('alder');
  assert.equal(source.current(alder, found.page, found.version), false);
});

test('Search syntax in a question is plain text, and a closed index finds nothing', async (t) => {
  const index = await indexWith(t, { alder: ['The seedling classifier uses dropout.'] });
  assert.equal(passagesOver(index).find('seedling" OR body:* NEAR( ^dropout', papers('alder')).length, 1);
  assert.deepEqual(passagesOver(index).find('??', papers('alder')), []);
  assert.deepEqual(new PagePassages({ index: () => null, sameDocument: () => true }).find('seedling', papers('alder')), []);
});

test('An index that cannot be read leaves the question to the other sources', () => {
  const broken = { db: {}, docs() { throw new Error('database disk image is malformed'); }, pageText() { throw new Error('database disk image is malformed'); } };
  const source = new PagePassages({ index: () => broken, sameDocument: () => true });
  assert.deepEqual(source.find('seedling dropout', papers('alder')), []);
  assert.equal(source.current(papers('alder')[0], 1, 'v'), false);
});

test('Ask these papers cites PDF pages only when asked, inside the scope, and rechecks the page', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-fulltext-'));
  const prompts = [];
  let cite = 'E1';
  const bodies = { 'a.pdf': [filler('forests'), `${filler('soils')} The seedling classifier used a dropout rate of 0.15.`], 'b.pdf': ['The seedling classifier used a dropout rate of 0.90 in the unrelated greenhouse.'] };
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'fulltext-admin-password',
    fulltext: { checkSandbox: async () => {}, extract: async (filename) => ({ pages: bodies[path.basename(filename)], truncated: false }) },
    piOptions: { runner: async ({ prompt }) => { prompts.push(prompt); return { answer: JSON.stringify({ claims: [{ text: 'Dropout was 0.15.', evidenceIds: [cite] }], uncertainties: [] }) }; } } });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = async (cookie, url, body) => { const r = await fetch(origin + url, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, data: (await r.json()).data }; };
  const login = async (username, password) => (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
  try {
    await app.settingsStore.createAccount({ username: 'page-reader', role: 'user-pro', password: 'page-reader-password' });
    await app.settingsStore.createAccount({ username: 'page-visitor', role: 'visitor', password: 'page-visitor-password' });
    const admin = await login('admin', 'fulltext-admin-password'), reader = await login('page-reader', 'page-reader-password'), visitor = await login('page-visitor', 'page-visitor-password');
    await fs.mkdir(app.config.pdfDir, { recursive: true });
    const add = async (title, file, folders) => {
      const paper = await app.store.create({ title, abstract: 'Young trees are studied.', folders });
      await fs.writeFile(path.join(app.config.pdfDir, file), '%PDF-1.4\n%%EOF\n');
      app.store.get(paper.id).pdf = { name: file, storedName: file, size: 15 };
      await app.store.persist(); await app.fulltext.refresh(paper.id); await app.fulltext.idle();
      return paper;
    };
    const alder = await add('Alder study', 'a.pdf', ['Forests']); await add('Birch study', 'b.pdf', ['Greenhouses']);
    const question = 'Which dropout rate did the seedling classifier use?', scope = { tag: 'public:Forests' };

    // Off by default: other callers save evidence, which page passages do not support.
    const without = await request(admin, '/api/research/retrieve', { question, scope });
    assert.deepEqual(without.data.evidence, []);
    assert.equal((await request(visitor, '/api/research/retrieve', { question, fullText: true })).status, 403);

    // Page text is open to every account that can open the PDF, also without access to AI insights.
    const found = await request(reader, '/api/research/retrieve', { question, scope, fullText: true });
    assert.equal(found.data.evidence.length, 1);
    const [item] = found.data.evidence;
    assert.equal(item.title, 'Alder study');
    assert.equal(item.evidence.paperId, alder.id); assert.equal(item.evidence.kind, 'page'); assert.equal(item.evidence.source.page, 2);
    assert.match(item.snippet, /0\.15/);
    assert.equal(found.data.meta.pagePassages, 1); assert.equal(found.data.meta.empty, false);

    const ask = async () => { const started = await request(admin, '/api/research/answers', { question, scope, fullText: true }); assert.equal(started.status, 202); await app.researchGraph.queue; return started.data.id; };
    const id = await ask();
    const done = await request(admin, '/api/research/answers/' + id);
    assert.equal(done.data.status, 'completed');
    assert.match(prompts[0], /dropout rate of 0\.15/); assert.match(prompts[0], /"type":"page"/); assert.match(prompts[0], /extracted from the paper's PDF/);
    assert.doesNotMatch(prompts[0], /0\.90|Birch/);

    // The PDF is replaced: the answer and its passages are withdrawn.
    bodies['a.pdf'] = ['A different document.'];
    await fs.writeFile(path.join(app.config.pdfDir, 'a.pdf'), '%PDF-1.4\n% replaced\n%%EOF\n');
    await app.fulltext.refresh(alder.id); await app.fulltext.idle();
    const stale = await request(admin, '/api/research/answers/' + id);
    assert.equal(stale.data.status, 'invalidated'); assert.equal(stale.data.retrieval, undefined);
  } finally { app.researchGraph.invalidate(); await app.researchGraph.queue; await app.close?.(); app.server.closeAllConnections(); if (app.server.listening) await new Promise((resolve) => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test('Page passages are added to the abstract and insight evidence and never replace it', async () => {
  const { ResearchGraphRag } = await import('../src/research-graphrag.mjs');
  const library = Array.from({ length: 30 }, (_, i) => ({ id: `paper-${String(i).padStart(20, '0')}`, title: `Study ${i}` }));
  const rag = (count) => new ResearchGraphRag({ papers: () => library, summary: () => null, identityFor: () => null,
    research: { context: (id) => ({ id, title: id, status: 'missing', fields: { abstract: ['Tree cooling under drought.'] }, versions: { abstract: 'v' }, source: { title: id } }) },
    pi: { authorize: () => false, usage: { overview: () => ({}) } },
    pagePassages: { find: (question, scoped) => scoped.slice(0, count).map((paper) => ({ paperId: paper.id, page: 4, snippet: 'Cooling text.', version: 'p', score: 1 })) } });
  const ask = (count, input = {}) => rag(count).retrieve({ question: 'tree cooling drought', fullText: true, ...input }, { accountId: 'a', role: 'editor-pro' }).evidence;
  const mixed = ask(20);
  assert.equal(mixed.length, 26);
  assert.deepEqual(mixed.slice(0, 18), ask(0), 'the same evidence as without pages comes first');
  assert.equal(mixed.filter((item) => item.evidence.kind === 'page').length, 8);
  assert.equal(new Set(mixed.map((item) => item.id)).size, 26);
  assert.equal(ask(2).length, 20);
  assert.equal(ask(20, { question: 'unmatched words' }).filter((item) => item.evidence.kind === 'page').length, 18);
});

test('a long paper cannot crowd all other eligible papers out of the page shortlist', async t => {
  const index = await indexWith(t, {
    long: Array(75).fill('Basin sediment. Basin sediment.'),
    medium: Array(65).fill('Basin sediment in autumn.'),
    short: ['Sediment was collected in winter.'],
    private: ['Basin sediment. Basin sediment. Basin sediment.'],
  });
  index.docs = () => assert.fail('read every document');
  const found = passagesOver(index).search('basin sediment', papers('long', 'medium', 'short'), 18);
  assert.deepEqual([...new Set(found.map(item => item.paperId))], ['long', 'medium', 'short']);
  assert.equal(found.filter(item => item.paperId === 'long').length, 3);
});
