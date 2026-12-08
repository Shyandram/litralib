// Writer Agent release 2: the library papers a request cites travel as read-only notes (.litralib/papers/<slug>.md),
// built from what Ask with @ papers uses (abstract, insights only where this account may read them, best pages), within
// 12,000 characters each and 60,000 in all, and never at the cost of a request that was already charged.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { paperSlug, paperFile, paperFiles, composeAgentPrompt } from '../src/writer-agent.mjs';
import { createRelatedSources } from '../src/related-sources.mjs';
import { ResearchWorkspaces } from '../src/research-workspaces.mjs';
import { canReadPi } from '../public/pi-permissions.js';

const SECRET = crypto.randomBytes(32).toString('hex');
const projectId = 'b'.repeat(24);
const source = (over = {}) => ({ title: 'Deep Residual Learning', authors: 'Kaiming He and Xiangyu Zhang', year: '2016', abstract: 'We present residual learning.', passages: [{ page: 3, text: 'Residual blocks.' }], ...over });

test('paperSlug keeps paper file names safe and unique', () => {
  const taken = new Set();
  assert.equal(paperSlug('a/b', taken), 'a-b');
  assert.equal(paperSlug('x..y', taken), 'x--y');
  assert.equal(paperSlug('ns:key', taken), 'ns-key');
  assert.equal(paperSlug('ÄÖ', taken), 'paper');
  assert.equal(paperSlug('', taken), 'paper-2');
  assert.equal(paperSlug('z'.repeat(80), taken).length, 60);
  const names = new Set();
  const k = paperSlug('k', names); names.add(k);
  const k2 = paperSlug('k-2', names); names.add(k2);
  const k3 = paperSlug('k:2', names); names.add(k3);
  assert.deepEqual([k, k2, k3], ['k', 'k-2', 'k-2-2']);
});

test('paperFile holds the paper and stays within 12,000 characters, cutting pages first, then insights', () => {
  const insights = { problem: ['Deep nets are hard to train.'], method: ['Shortcut connections.'], results: ['ImageNet 2015 winner.'], limitations: [] };
  const text = paperFile('he2016deep', source({ insights, insightsOutdated: true }));
  for (const part of ['# Deep Residual Learning', 'he2016deep', 'Kaiming He and Xiangyu Zhang', '2016', 'We present residual learning.', 'Shortcut connections.', 'Page 3', 'Residual blocks.']) assert.ok(text.includes(part), part);
  assert.match(text, /outdated/i);
  const long = paperFile('k', source({ insights: { problem: ['p'.repeat(4000)], method: ['m'.repeat(4000)], results: [], limitations: [] }, passages: [1, 2, 3].map((page) => ({ page, text: 'x'.repeat(2500) })) }));
  assert.ok(long.length <= 12_000, String(long.length));
  assert.ok(long.includes('m'.repeat(100)), 'insights kept while pages are cut');
  const huge = paperFile('k', source({ abstract: 'a'.repeat(20_000) }));
  assert.ok(huge.length <= 12_000);
  assert.doesNotMatch(paperFile('k', source()), /Insights/, 'no insights section without insights');
});

test('paperFiles: at most 60,000 characters in all, dropping from the end; missing papers are left out', () => {
  const big = (n) => source({ title: 'Paper ' + n, abstract: 'a'.repeat(11_500) });
  const refs = [1, 2, 3, 4, 5, 6].map((n) => ({ key: 'k' + n, paperId: crypto.randomUUID() }));
  const { files, papers } = paperFiles(refs, [big(1), null, big(3), big(4), big(5), big(6)]);
  const total = Object.values(files).reduce((sum, text) => sum + text.length, 0);
  assert.ok(total <= 60_000, String(total));
  assert.deepEqual(papers.map((item) => item.key), ['k1', 'k3', 'k4', 'k5', 'k6'].slice(0, papers.length));
  assert.ok(!papers.some((item) => item.key === 'k2'));
  assert.ok(papers.every((item) => item.path === '.litralib/papers/' + item.key + '.md' && files[item.path]));
});

test('composeAgentPrompt names the cited papers in a trusted line before the material', () => {
  const prompt = composeAgentPrompt({ projectName: 'P', request: 'Cite it.', context: 'ctx', papers: [{ key: 'he2016deep', path: '.litralib/papers/he2016deep.md' }] });
  assert.ok(prompt.startsWith('Project: "P".\nCited library papers (read-only notes): "he2016deep" → .litralib/papers/he2016deep.md.\n'));
  assert.ok(prompt.indexOf('Cited library papers') < prompt.indexOf('<<<'));
  assert.equal(composeAgentPrompt({ projectName: 'P', request: 'R', context: 'c' }), composeAgentPrompt({ projectName: 'P', request: 'R', context: 'c', papers: [] }));
});

test('insights reach only accounts that may read them (User Pro without shared insights gets none)', () => {
  const paper = { id: crypto.randomUUID(), title: 'T', authors: 'A', year: 2020, abstract: 'Abs.' };
  const summary = { problem: ['P1'], method: ['M1'], results: ['R1'], limitations: ['L1'], createdAt: '2026-11-01T00:00:00.000Z', fingerprint: 'stale' };
  const research = new ResearchWorkspaces({ data: {} }, { getPaper: (id) => (id === paper.id ? paper : null), getSummary: () => summary, canReadInsights: (identity) => canReadPi(identity.role, false) });
  const related = createRelatedSources({ getPaper: (id) => (id === paper.id ? paper : null), research, pageTexts: () => ({ pages: [] }) });
  const [editor] = related([paper.id], { accountId: 'e', role: 'editor' }, 'q');
  assert.deepEqual(editor.insights.method, ['M1']);
  const [userPro] = related([paper.id], { accountId: 'u', role: 'user-pro' }, 'q');
  assert.equal(userPro.insights, undefined);
  assert.equal(userPro.abstract, 'Abs.');
  assert.deepEqual(related(['missing'], { accountId: 'e', role: 'editor' }, 'q'), [null]);
});

async function withServer(runner, check) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-agent-papers-'));
  const app = await createPaperlibServer({ dataDir: dir, password: 'writer-agent-admin-password', writingBase: 'https://paperlib.example/writer/', writerSsoSecret: SECRET, writerAgentOptions: { runner } });
  try {
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const agent = async (body) => {
      const response = await fetch(origin + '/api/writing/agent', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + SECRET }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    const settle = async (accountId, jobId) => {
      for (let i = 0; i < 100; i++) {
        const { body } = await agent({ action: 'status', accountId, jobId });
        if (!['queued', 'running'].includes(body.data.job.status)) return body.data.job;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('turn did not finish');
    };
    await check({ app, agent, settle });
  } finally { await app.close(); await fs.rm(dir, { recursive: true, force: true }); }
}

test('a start with references gets the cited papers as notes, unless the Admin turned reading them off', async () => {
  const calls = [];
  const runner = async (input) => { calls.push(input); return { answer: 'Done.', files: {}, activity: [] }; };
  await withServer(runner, async ({ app, agent, settle }) => {
    const pro = await app.settingsStore.createAccount({ username: 'papers-pro', role: 'editor-pro', password: 'papers-pro-password' });
    const paper = await app.store.create({ title: 'Deep Residual Learning', authors: 'Kaiming He', year: '2016', abstract: 'Residual abstract.' });
    const base = { action: 'start', accountId: pro.id, projectId, projectName: 'Paper', request: 'Cite ResNet.', files: { 'main.tex': 'x' } };
    const run = async (body) => { const started = await agent({ ...base, ...body }); assert.equal(started.status, 202, JSON.stringify(started.body)); return settle(pro.id, started.body.data.job.id); };

    await run({ references: [{ key: 'he2016deep', paperId: paper.id }, { key: 'again', paperId: paper.id }, { key: 'gone', paperId: crypto.randomUUID() }] });
    const sent = calls.at(-1);
    assert.deepEqual(Object.keys(sent.payload.files).sort(), ['.litralib/papers/he2016deep.md', 'main.tex']);
    assert.match(sent.payload.files['.litralib/papers/he2016deep.md'], /Residual abstract\./);
    assert.match(sent.prompt, /^Project: "Paper"\.\nCited library papers \(read-only notes\): "he2016deep" → \.litralib\/papers\/he2016deep\.md\.\n/);

    for (const references of ['x', Array.from({ length: 7 }, () => ({ key: 'k', paperId: paper.id })), [{ key: 'k', paperId: 'not-a-uuid' }], [{ key: 'has space', paperId: paper.id }], [{ key: 'k'.repeat(257), paperId: paper.id }]]) {
      const refused = await agent({ ...base, references });
      assert.equal(refused.status, 400, JSON.stringify(references).slice(0, 80)); assert.equal(refused.body.error.code, 'WRITER_AGENT_INVALID');
    }

    // Near the size limit: the papers are dropped, the request still runs and is charged once.
    const used = (await agent({ action: 'usage', accountId: pro.id })).body.data.usage.used;
    const full = { 'a.tex': 'a'.repeat(399_990), 'b.tex': 'b'.repeat(399_990), 'c.tex': 'c'.repeat(399_990) };
    const job = await run({ files: full, references: [{ key: 'he2016deep', paperId: paper.id }] });
    assert.equal(job.status, 'completed');
    assert.deepEqual(Object.keys(calls.at(-1).payload.files).sort(), ['a.tex', 'b.tex', 'c.tex']);
    assert.doesNotMatch(calls.at(-1).prompt, /Cited library papers/);
    assert.equal((await agent({ action: 'usage', accountId: pro.id })).body.data.usage.used, used + 1);

    await app.settingsStore.setWriterAgent({ readPapers: false });
    await run({ references: [{ key: 'he2016deep', paperId: paper.id }] });
    assert.deepEqual(Object.keys(calls.at(-1).payload.files), ['main.tex']);
    assert.doesNotMatch(calls.at(-1).prompt, /Cited library papers/);
  });
});

test("paperFile: the author's own highlights come after the abstract; pages, then insights, then highlights are cut", () => {
  const text = paperFile('he2016deep', source({ highlights: [{ page: 2, quote: 'Residual blocks ease optimisation.', comment: 'Use in the intro' }, { page: 5, quote: 'Deeper is better', comment: '' }] }));
  assert.match(text, /## The author's highlights in this paper \(their own reading\)\n- p\.2: "Residual blocks ease optimisation\."\n  Author's note: Use in the intro\n- p\.5: "Deeper is better"/);
  assert.ok(text.indexOf("author's highlights") < text.indexOf('Pages that best match'));
  const many = paperFile('k', source({ insights: { problem: ['p'.repeat(3000)], method: [], results: [], limitations: [] }, passages: [{ page: 1, text: 'x'.repeat(2500) }], highlights: Array.from({ length: 20 }, (_, i) => ({ page: i + 1, quote: 'h'.repeat(1100), comment: '' })) }));
  assert.ok(many.length <= 12_000);
  assert.doesNotMatch(many, /Pages that best match|Insights from LitraLib/, 'pages and insights go before highlights');
  assert.match(many, /- p\.1: "h+"/);
});

test("related sources carry the asking account's own highlights only when asked (the Writer Agent)", () => {
  const paper = { id: 'p1', title: 'T', authors: 'A', year: 2020, abstract: 'Abs', readerAnnotationsByOwner: { me: [{ id: 'a', kind: 'highlight', page: 4, quote: ' Later  passage ', comment: 'mine', rects: [{ y: 0.5 }] }, { id: 'b', kind: 'highlight', page: 1, quote: 'First', comment: '' }, { id: 'c', kind: 'note', page: 1, quote: '', comment: 'page note' }], other: [{ id: 'd', kind: 'highlight', page: 1, quote: 'SECRET', comment: '' }] } };
  const related = createRelatedSources({ getPaper: () => paper, research: { context: () => ({ status: 'restricted', fields: { abstract: ['Abs'] } }) }, pageTexts: () => ({ pages: [] }) });
  const [plain] = related(['p1'], { accountId: 'me' }, 'q');
  assert.equal(plain.highlights, undefined, 'Ask with @ papers is unchanged');
  const [withMine] = related(['p1'], { accountId: 'me' }, 'q', { highlights: true });
  assert.deepEqual(withMine.highlights, [{ page: 1, quote: 'First', comment: '' }, { page: 4, quote: 'Later passage', comment: 'mine' }]);
});
