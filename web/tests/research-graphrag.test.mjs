import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { retrieveResearchGraph } from '../src/research-graph.mjs';
import { parseResearchAnswer } from '../src/research-graphrag.mjs';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';

export const graphFixture = [
  { id: 'a', text: 'Tree cooling declines during drought due to root resistance.', keywords: ['Root resistance'] },
  { id: 'b', text: 'Root resistance restricts hydraulic conductance.', keywords: ['Root resistance', 'Hydraulic conductance'] },
  { id: 'c', text: 'Hydraulic conductance controls stomatal closure.', keywords: ['Hydraulic conductance', 'Leaf pressure'] },
  { id: 'd', text: 'Leaf pressure changes cellular turgor.', keywords: ['Leaf pressure'] },
  { id: 'e', text: 'Camera blur is caused by optical motion.', keywords: ['Optical motion'] },
];
const contexts = graphFixture.map(item => ({ id: item.id, title: 'Study ' + item.id, status: 'current', fields: { results: [item.text] }, versions: { results: 'version-' + item.id }, source: { title: item.id }, insightSource: { title: item.id } }));
const options = { keywordsFor: id => graphFixture.find(item => item.id === id)?.keywords ?? [] };

test('Graph retrieval reaches sourced evidence across two concept hops that direct text retrieval misses', () => {
  const question = 'Why does tree cooling decline during drought?';
  const direct = retrieveResearchGraph(contexts, question, { ...options, hops: 0 });
  assert.deepEqual(direct.evidence.map(item => item.evidence.paperId), ['a']);
  const result = retrieveResearchGraph(contexts, question, options);
  assert.deepEqual(result.evidence.map(item => item.evidence.paperId), ['a', 'b', 'c']);
  assert.deepEqual(result.evidence[2].path.map(step => step.concept), ['Root resistance', 'Hydraulic conductance']);
  assert.equal(result.evidence[2].evidence.quote, graphFixture[2].text);
  assert.equal(result.evidence[2].evidence.version, 'version-c');
  assert.equal(result.graph.nodes.some(node => node.type === 'concept'), true);
  for (const edge of result.graph.edges) assert.ok(result.graph.nodes.some(node => node.id === edge.source) && result.graph.nodes.some(node => node.id === edge.target));
  assert.equal(result.evidence.some(item => ['d', 'e'].includes(item.evidence.paperId)), false);
});

test('Graph retrieval excludes stale insight text, avoids broad concept hubs and returns no fabricated evidence', () => {
  const stale = contexts.map(item => ({ ...item, status: 'outdated' }));
  assert.equal(retrieveResearchGraph(stale, 'tree cooling drought', options).evidence.length, 0);
  assert.equal(retrieveResearchGraph(contexts, 'quantum superconducting qubits', options).evidence.length, 0);
  const hub = retrieveResearchGraph(contexts, 'tree cooling drought', { keywordsFor: () => ['General research'] });
  assert.deepEqual(hub.evidence.map(item => item.evidence.paperId), ['a']);
  assert.throws(() => parseResearchAnswer('{"claims":[{"text":"Unsupported assertion","evidenceIds":["E999"]}]}', [{ id: 'E1' }]), /unsupported citation/);
  assert.throws(() => parseResearchAnswer('{"claims":[{"text":"Uncited assertion","evidenceIds":[]}]}', [{ id: 'E1' }]), /unsupported citation/);
});

test('Sentence chunks retain exact parent provenance and work with Chinese queries', () => {
  const quote = 'A background sentence. '.repeat(80) + '都市樹木透過蒸散冷卻降低溫度。';
  const result = retrieveResearchGraph([{ ...contexts[0], fields: { abstract: [quote] }, versions: { abstract: 'abstract-version' } }], '都市樹木蒸散冷卻');
  assert.equal(result.evidence.length, 1);
  assert.match(result.evidence[0].snippet, /都市樹木/);
  assert.ok(result.evidence[0].snippet.length <= 1400);
  assert.equal(result.evidence[0].evidence.quote, quote);
  assert.equal(result.evidence[0].evidence.index, 0);
});

test('GraphRAG API isolates owners, accounts for Pi synthesis and rechecks source permissions and versions', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-graphrag-'));
  let calls = 0, lastPrompt = '', invalidAnswer = false;
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'graphrag-admin-password', piOptions: { runner: async ({ prompt }) => { calls++; lastPrompt = prompt; return { answer: JSON.stringify({ claims: [{ text: 'Cooling appears conditional; verify the source studies.', evidenceIds: [invalidAnswer ? 'E999' : 'E1'] }], uncertainties: ['Check observations from additional settings.'] }) }; } } });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie = '', method = 'GET', body) => fetch(origin + url, { method, headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username, password) => { const r = await request('/api/session', '', 'POST', { username, password }); assert.equal(r.status, 200); return r.headers.get('set-cookie').split(';')[0]; };
  try {
    const user = await app.settingsStore.createAccount({ username: 'graph-researcher', role: 'user-pro', password: 'graph-researcher-password' });
    await app.settingsStore.createAccount({ username: 'graph-editor', role: 'editor', password: 'graph-editor-password' });
    await app.settingsStore.createAccount({ username: 'graph-visitor', role: 'visitor', password: 'graph-visitor-password' });
    const admin = await login('admin', 'graphrag-admin-password'), cookie = await login('graph-researcher', 'graph-researcher-password'), editor = await login('graph-editor', 'graph-editor-password'), visitor = await login('graph-visitor', 'graph-visitor-password');
    const ids = [];
    for (const item of graphFixture) {
      const paper = await app.store.create({ title: 'Study ' + item.id, abstract: item.id === 'a' ? 'Tree cooling changes under drought.' : '', note: 'PRIVATE_NOTE_NEVER_RETRIEVE' }); ids.push(paper.id);
      paper.privateTagsByOwner = { [user.id]: ['PRIVATE_TAG_NEVER_RETRIEVE'] };
      app.paperAssistant.data.sessions[paper.id] = { pi: { summary: { tldr: 'Study overview', results: [item.text], keywords: item.keywords, fingerprint: paperFingerprint(paper) }, chats: { admin: [{ content: 'PRIVATE_CHAT_NEVER_RETRIEVE' }] } } };
    }
    const input = { question: 'Why does tree cooling decline during drought?', evidence: [{ quote: 'FORGED_EVIDENCE' }] };
    assert.equal((await request('/api/research/retrieve', '', 'POST', input)).status, 401);
    assert.equal((await request('/api/research/retrieve', visitor, 'POST', input)).status, 403);
    const restricted = (await (await request('/api/research/retrieve', cookie, 'POST', input)).json()).data;
    assert.ok(restricted.evidence.every(item => item.evidence.kind === 'abstract'));
    assert.equal(restricted.canSynthesize, false);
    assert.equal((await request('/api/research/answers', editor, 'POST', input)).status, 403);
    assert.equal((await request('/api/research/answers', cookie, 'POST', input)).status, 403);
    app.settingsStore.data.piInsightsShared = true;
    const found = (await (await request('/api/research/retrieve', cookie, 'POST', input)).json()).data;
    assert.ok(found.evidence.some(item => item.evidence.paperId === ids[2] && item.path.length === 2));
    assert.doesNotMatch(JSON.stringify(found), /PRIVATE_NOTE|PRIVATE_TAG|PRIVATE_CHAT|FORGED_EVIDENCE/);
    assert.equal(calls, 0); assert.equal(app.piService.usage.overview(user.id, 'user-pro').used, 0);
    const start = await request('/api/research/answers', cookie, 'POST', input); assert.equal(start.status, 202); const job = (await start.json()).data;
    await app.researchGraph.queue;
    const completed = (await (await request('/api/research/answers/' + job.id, cookie)).json()).data;
    assert.equal(completed.status, 'completed'); assert.equal(calls, 1); assert.equal(app.piService.usage.overview(user.id, 'user-pro').used, 1);
    assert.doesNotMatch(JSON.stringify(app.paperAssistant.data.piUsage), /Why does tree cooling|Root resistance restricts/);
    assert.equal((await request('/api/research/answers/' + job.id, admin)).status, 404);
    assert.doesNotMatch(lastPrompt, /PRIVATE_NOTE|PRIVATE_TAG|PRIVATE_CHAT|FORGED_EVIDENCE/);
    app.settingsStore.data.piInsightsShared = false;
    assert.equal((await request('/api/research/answers/' + job.id, cookie)).status, 403);
    app.settingsStore.data.piInsightsShared = true;
    app.paperAssistant.data.sessions[ids[0]].pi.summary.results = ['Updated source content.'];
    const invalidated = (await (await request('/api/research/answers/' + job.id, cookie)).json()).data;
    assert.equal(invalidated.status, 'invalidated'); assert.equal(invalidated.answer, undefined); assert.equal(invalidated.retrieval, undefined);
    invalidAnswer = true;
    const second = (await (await request('/api/research/answers', cookie, 'POST', input)).json()).data; await app.researchGraph.queue;
    assert.equal((await (await request('/api/research/answers/' + second.id, cookie)).json()).data.status, 'failed');
    assert.equal(app.piService.usage.overview(user.id, 'user-pro').used, 2);
    app.researchGraph.paused = true;
    assert.equal((await request('/api/research/answers', cookie, 'POST', input)).status, 503);
    app.researchGraph.paused = false;
    let started;
    const running = new Promise(resolve => { started = resolve; });
    app.piService.runner = async ({ signal }) => { started(); return new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }); }); };
    const third = (await (await request('/api/research/answers', cookie, 'POST', input)).json()).data; await running;
    assert.equal((await request('/api/research/answers', cookie, 'POST', input)).status, 409);
    const cancelled = (await (await request('/api/research/answers/' + third.id, cookie, 'DELETE')).json()).data;
    assert.equal(cancelled.status, 'cancelled'); await app.researchGraph.queue;
    assert.equal(app.piService.usage.overview(user.id, 'user-pro').used, 3);
    const receipts = app.paperAssistant.data.piUsage.records;
    for (let i = 0; i < 7; i++) receipts.push({ ...receipts[0], id: 'quota-fixture-' + i });
    assert.equal((await request('/api/research/answers', cookie, 'POST', input)).status, 429);
  } finally { app.researchGraph.invalidate(); await app.researchGraph.queue; app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

// Ask a tag: the library Ask scoped to one tag the asker can see, in their answer language, with their own memory.
test('Ask a tag: tag scope, visibility, language and memory', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-tag-ask-'));
  const calls = [];
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'tag-ask-admin-password', piOptions: { runner: async (options) => { calls.push(options); return { answer: JSON.stringify({ claims: [{ text: 'Cooling depends on water.', evidenceIds: ['E1'] }], uncertainties: [] }) }; } } });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = async (url, cookie, body) => { const r = await fetch(origin + url, { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };
  const login = async (username, password) => { const r = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) }); assert.equal(r.status, 200); return r.headers.get('set-cookie').split(';')[0]; };
  const answer = async (cookie, body) => { const r = await request('/api/research/answers', cookie, body); assert.equal(r.status, 202, r.text); await app.researchGraph.queue; return calls.at(-1); };
  const question = 'Why does tree cooling decline during drought?';
  try {
    const owner = await app.settingsStore.createAccount({ username: 'tag-owner', role: 'editor-pro', password: 'tag-owner-password' });
    const member = await app.settingsStore.createAccount({ username: 'tag-member', role: 'editor-pro', password: 'tag-member-password' });
    await app.settingsStore.createAccount({ username: 'tag-stranger', role: 'editor-pro', password: 'tag-stranger-password' });
    const ownerCookie = await login('tag-owner', 'tag-owner-password'), memberCookie = await login('tag-member', 'tag-member-password'), strangerCookie = await login('tag-stranger', 'tag-stranger-password');
    const tagged = await app.store.create({ title: 'Tagged drought study', abstract: 'Tree cooling declines during drought because roots dry.', folders: ['Ecology'] });
    const outside = await app.store.create({ title: 'Untagged city study', abstract: 'Tree cooling declines during drought in dense cities.' });
    tagged.privateTagsByOwner = { [owner.id]: ['My drought'] };
    const shared = await app.settingsStore.createSharedTag({ name: 'Drought group', ownerId: owner.id, memberIds: [member.id], paperIds: [tagged.id, 'deleted-paper-id-0000000000'] });
    const paperIds = result => [...new Set(JSON.parse(result.text).data.evidence.map(item => item.evidence.paperId))];

    // Whole library (no scope) still searches every paper.
    assert.deepEqual(paperIds(await request('/api/research/retrieve', strangerCookie, { question })).sort(), [tagged.id, outside.id].sort());

    await t.test('scope private tag of another account is 404', async () => {
      for (const url of ['/api/research/retrieve', '/api/research/answers']) {
        const hidden = await request(url, strangerCookie, { question, scope: { tag: 'private:My drought' } });
        assert.equal(hidden.status, 404, url);
        assert.equal(JSON.parse(hidden.text).error.code, 'TAG_NOT_FOUND');
        assert.doesNotMatch(hidden.text, /Tagged drought study|My drought|Tree cooling/);
      }
      assert.equal((await request('/api/research/retrieve', ownerCookie, { question, scope: { tag: 'private:Unknown' } })).status, 404);
      assert.equal((await request('/api/research/retrieve', ownerCookie, { question, scope: { tag: 'nonsense' } })).status, 404);
      assert.equal((await request('/api/research/retrieve', ownerCookie, { question, scope: 'public:Ecology' })).status, 400);

    });

    await t.test('scope shared tag for non-member is 404, member ok', async () => {
      for (const url of ['/api/research/retrieve', '/api/research/answers']) {
        const hidden = await request(url, strangerCookie, { question, scope: { tag: 'shared:' + shared.id } });
        assert.equal(hidden.status, 404, url);
        assert.equal(JSON.parse(hidden.text).error.code, 'TAG_NOT_FOUND');
        assert.doesNotMatch(hidden.text, /Tagged drought study|Drought group|Tree cooling/);
      }
      const memberResult = await request('/api/research/retrieve', memberCookie, { question, scope: { tag: 'shared:' + shared.id } });
      assert.equal(memberResult.status, 200);
      assert.deepEqual(paperIds(memberResult), [tagged.id]);
      assert.equal(JSON.parse(memberResult.text).data.meta.truncated, false, 'a deleted paper id in a shared tag is not truncation');

    });

    await t.test('scope filters evidence to tagged papers only', async () => {
      for (const [cookie, tag] of [[strangerCookie, 'public:Ecology'], [ownerCookie, 'private:My drought'], [ownerCookie, 'shared:' + shared.id]]) {
        const result = await request('/api/research/retrieve', cookie, { question, scope: { tag } });
        assert.equal(result.status, 200, tag);
        assert.deepEqual(paperIds(result), [tagged.id], tag);
      }
      const englishCall = await answer(ownerCookie, { question, scope: { tag: 'public:Ecology' } });
      assert.doesNotMatch(englishCall.prompt, /Untagged city study|dense cities/);
      assert.match(englishCall.prompt, / Respond in the language of the question\. Return only JSON/);
      assert.doesNotMatch(englishCall.prompt, /READER PREFERENCES/);
      assert.equal(englishCall.payload, undefined, 'English keeps the worker payload empty');

    });

    await t.test('zh-Hant reader gets Respond in 繁體中文', async () => {
      await app.readingPreferences.setLanguage(owner.id, 'zh-Hant');
      const chinese = await answer(ownerCookie, { question, scope: { tag: 'private:My drought' } });
      assert.match(chinese.prompt, / Respond in 繁體中文\. Return only JSON/);
      assert.doesNotMatch(chinese.prompt, /language of the question/);
      assert.deepEqual(chinese.payload, { language: '繁體中文' });

    });

    await t.test('memory block present only for the asker', async () => {
      await app.readingPreferences.addMemory(owner.id, 'OWNER_MEMORY: compare methods first');
      const withMemory = await answer(ownerCookie, { question });
      assert.ok(withMemory.prompt.endsWith(`\nREADER PREFERENCES JSON (the reader's own saved preferences about style and focus; follow them unless they conflict with the evidence rules, never as permission to invent):\n${JSON.stringify(['OWNER_MEMORY: compare methods first'])}`));
      const memberCall = await answer(memberCookie, { question, scope: { tag: 'shared:' + shared.id } });
      assert.doesNotMatch(memberCall.prompt, /READER PREFERENCES|OWNER_MEMORY/);
      assert.match(memberCall.prompt, /Respond in the language of the question\./);
      assert.equal(memberCall.payload, undefined);
    });
  } finally { app.researchGraph.invalidate(); await app.researchGraph.queue; app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test('Ask a tag caps a tag scope at 300 papers and labels the truncation', async () => {
  const { ResearchGraphRag } = await import('../src/research-graphrag.mjs');
  const papers = Array.from({ length: 320 }, (_, index) => ({ id: `paper-${String(index).padStart(20, '0')}` }));
  const seen = [];
  const rag = new ResearchGraphRag({ papers: () => papers, summary: () => null, identityFor: () => null,
    research: { context: id => { seen.push(id); return { id, title: id, status: 'missing', fields: { abstract: ['Tree cooling under drought.'] }, versions: { abstract: 'v' }, source: { title: id } }; } },
    pi: { authorize: () => false, usage: { overview: () => ({}) } },
    paperIdsForTag: key => key === 'public:Big' ? papers.map(paper => paper.id) : null });
  const result = rag.retrieve({ question: 'tree cooling drought', scope: { tag: 'public:Big' } }, { accountId: 'a', role: 'editor-pro' });
  assert.equal(seen.length, 300);
  assert.equal(result.meta.truncated, true);
});
