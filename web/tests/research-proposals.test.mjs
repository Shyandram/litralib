import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ResearchProposals } from '../src/research-proposals.mjs';

const tempFile = async () => path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'research-proposals-')), 'research-proposals.json');
const report = (n = 2) => ({
  summary: 'Two steps for the cooling study.',
  strengths: [],
  concerns: [],
  limitations: [],
  recommendations: Array.from({ length: n }, (_, i) => ({ id: `rec-${i}`, type: 'add_node', reason: 'Why ' + i, caveat: '', nodeIds: [], evidenceIds: [], proposal: { type: 'claim', label: 'Claim ' + i, details: '' } })),
});
const make = (store, extra = {}) => store.create({ accountId: 'acct-1', workspaceId: 'map-1', signature: 'sig-1', source: { kind: 'agent', name: 'Claude Code' }, report: report(), ...extra });

test('Proposal sets track each item until it is accepted or dismissed', async () => {
  const store = new ResearchProposals({ file: await tempFile() });
  await store.initialize();
  const set = await make(store);
  assert.deepEqual(set.items, { 'rec-0': 'pending', 'rec-1': 'pending' });
  assert.equal(store.get('someone-else', set.id), null, 'sets are private to their account');
  const updated = await store.setItemStatus('acct-1', set.id, 'rec-0', 'accepted', { key: 'water', nodeId: '00000000-0000-4000-8000-000000000001' });
  assert.deepEqual(updated.created, { water: '00000000-0000-4000-8000-000000000001' }, 'accepted steps remember the node they created for later dependents');
  await assert.rejects(store.setItemStatus('acct-1', set.id, 'rec-0', 'dismissed'), (e) => e.status === 409 && /already resolved/.test(e.message));
  await assert.rejects(store.setItemStatus('acct-1', set.id, 'missing', 'accepted'), (e) => e.status === 404);
  await assert.rejects(store.setItemStatus('acct-1', set.id, 'rec-1', 'maybe'), (e) => e.status === 400);
  let [summary] = store.list('acct-1');
  assert.deepEqual(summary.counts, { pending: 1, accepted: 1, dismissed: 0 });
  assert.equal(summary.source.name, 'Claude Code');
  assert.equal('report' in summary, false, 'list returns summaries only');
  await store.dismissSet('acct-1', set.id);
  [summary] = store.list('acct-1');
  assert.deepEqual(summary.counts, { pending: 0, accepted: 1, dismissed: 1 });
});

test('Proposal sets are capped, aged out, removed with their map and survive a restart', async () => {
  let clock = Date.parse('2026-10-21T00:00:00Z');
  const file = await tempFile();
  const store = new ResearchProposals({ file, now: () => clock });
  await store.initialize();
  const sets = [];
  for (let i = 0; i < 20; i++) { clock += 1000; sets.push(await make(store)); }
  await assert.rejects(make(store), (e) => e.status === 409 && /Resolve or dismiss proposals/.test(e.message));
  await store.dismissSet('acct-1', sets[3].id);
  clock += 1000;
  const extra = await make(store);
  assert.equal(store.get('acct-1', sets[3].id), null, 'the oldest resolved set makes room');
  assert.ok(store.get('acct-1', extra.id));
  assert.equal(store.list('acct-1').length, 20);

  await make(store, { accountId: 'acct-2', workspaceId: 'map-9' });
  await store.removeWorkspace('acct-1', 'map-1');
  assert.equal(store.list('acct-1').length, 0);
  assert.equal(store.list('acct-2').length, 1, "another account's sets are untouched");

  clock += 31 * 86_400_000;
  const fresh = await make(store, { accountId: 'acct-3' });
  assert.equal(store.list('acct-2').length, 0, 'sets older than 30 days are pruned');
  await store.flush();
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const reopened = new ResearchProposals({ file, now: () => clock });
  await reopened.initialize();
  assert.equal(reopened.get('acct-3', fresh.id).report.summary, 'Two steps for the cooling study.');
});

test('Pi reports persist as proposal sets that go stale when the saved map changes', async () => {
  const crypto = await import('node:crypto');
  const { createPaperlibServer } = await import('../src/server.mjs');
  const { designFixture } = await import('./fixtures/research-analysis.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-proposals-api-'));
  const app = await createPaperlibServer({
    dataDir: dir,
    pdfDir: path.join(dir, 'pdfs'),
    password: 'proposals-admin-password',
    piOptions: { runner: async ({ prompt }) => {
      const snapshot = JSON.parse(prompt.split('MAP JSON:\n')[1]);
      const anchor = JSON.parse(prompt.split('ANCHOR NODE ID JSON:\n')[1].split('\n')[0]);
      return { answer: JSON.stringify(designFixture(snapshot, anchor)) };
    } },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (url, cookie, method = 'GET', body) => {
    const response = await fetch(origin + url, { method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: (await response.json()).data };
  };
  const login = async (username, password) => (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
  try {
    await app.settingsStore.createAccount({ username: 'other-reader', role: 'user-pro', password: 'other-reader-password' });
    const admin = await login('admin', 'proposals-admin-password');
    const other = await login('other-reader', 'other-reader-password');
    const question = crypto.randomUUID();
    let map = (await call('/api/research/workspaces', admin, 'POST', { question: 'Cooling', subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: question, type: 'question', label: 'Why does cooling drop?', details: '', interpretation: '', origin: 'user' }], edges: [] } })).data;
    const job = (await call('/api/research/analyses', admin, 'POST', { workspaceId: map.id, revision: map.revision, mode: 'design', anchorId: question })).data;
    await app.researchAnalysis.queue;
    const done = (await call('/api/research/analyses/' + job.id, admin)).data;
    assert.equal(done.status, 'completed');
    assert.ok(done.proposalSetId, 'a finished Pi report is saved as a proposal set');
    let set = (await call('/api/research/proposals/' + done.proposalSetId, admin)).data;
    assert.equal(set.state, 'current');
    assert.equal(set.source.kind, 'pi-design');
    assert.equal(Object.values(set.items).filter((s) => s === 'pending').length, 3);
    const [first, second] = set.report.recommendations;
    assert.equal((await call(`/api/research/proposals/${set.id}/items/${first.id}`, admin, 'PATCH', { status: 'accepted' })).status, 200);
    assert.equal((await call(`/api/research/proposals/${set.id}/items/${first.id}`, admin, 'PATCH', { status: 'accepted' })).status, 409);
    assert.equal((await call('/api/research/proposals/' + set.id, other)).status, 404, 'sets are private');
    const listed = (await call('/api/research/workspaces', admin)).data;
    assert.equal(listed.find((m) => m.id === map.id).pendingProposals, 2);

    map = (await call('/api/research/workspaces/' + map.id, admin)).data;
    map = (await call('/api/research/workspaces/' + map.id, admin, 'PATCH', { ...map, canvas: { ...map.canvas, layout: { [question]: { x: 40, y: 80 } } } })).data;
    assert.equal((await call('/api/research/proposals/' + set.id, admin)).data.state, 'current', 'moving nodes keeps proposals current');
    const edited = structuredClone(map);
    edited.canvas.nodes[0].label = 'Why does cooling drop at dry sites?';
    map = (await call('/api/research/workspaces/' + map.id, admin, 'PATCH', edited)).data;
    set = (await call('/api/research/proposals?workspaceId=' + map.id, admin)).data.sets[0];
    assert.equal(set.state, 'stale');
    const blocked = await call(`/api/research/proposals/${set.id}/items/${second.id}`, admin, 'PATCH', { status: 'accepted' });
    assert.equal(blocked.status, 409);
    assert.equal((await call(`/api/research/proposals/${set.id}/items/${second.id}`, admin, 'PATCH', { status: 'dismissed' })).status, 200, 'stale items can still be dismissed');
    assert.equal((await call('/api/research/proposals/' + set.id, admin, 'DELETE')).data.items[first.id], 'accepted');

    assert.equal((await call('/api/research/workspaces/' + map.id, admin, 'DELETE', { revision: map.revision })).status, 200);
    assert.deepEqual((await call('/api/research/proposals', admin)).data.sets, [], "a deleted map's proposals are removed");
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});

test('Out-of-date sets make room first, and acceptance can be recorded after a save', async () => {
  let clock = Date.parse('2026-10-21T00:00:00Z');
  const store = new ResearchProposals({ file: await tempFile(), now: () => clock });
  await store.initialize();
  const sets = [];
  for (let i = 0; i < 20; i++) { clock += 1000; sets.push(await make(store)); }
  const staleIds = new Set([sets[5].id]);
  clock += 1000;
  const extra = await store.create({ accountId: 'acct-1', workspaceId: 'map-1', signature: 'sig-2', source: { kind: 'agent', name: 'X' }, report: report() }, { isStale: (set) => staleIds.has(set.id) });
  assert.ok(extra.id);
  assert.equal(store.get('acct-1', sets[5].id), null, 'an out-of-date set with pending items is pruned before the limit blocks new reports');
  const updated = await store.setItemStatus('acct-1', extra.id, 'rec-0', 'accepted');
  assert.equal(updated.items['rec-0'], 'accepted');
});
