import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ResearchWatches, matchPaperToMap } from '../src/research-watches.mjs';

const snapshot = {
  nodes: [
    { id: 'q', type: 'question', label: 'Why does urban tree cooling decline during drought?' },
    { id: 'c', type: 'claim', label: 'Water availability limits tree cooling', editable: true },
    { id: 'n', type: 'note', label: 'Field notes', editable: true },
  ],
};

test('A new paper matches a map only when it shares enough of the map\'s terms', () => {
  const match = matchPaperToMap({ id: 'p1', title: 'Street trees under drought', abstract: 'Water availability limits the cooling of urban street trees during drought.' }, snapshot);
  assert.ok(match, 'shares cooling, drought, water, urban, availability, limits');
  assert.equal(match.nodeId, 'c', 'the claim shares the most terms with the paper');
  assert.ok(match.shared.length >= 3);
  assert.equal(matchPaperToMap({ id: 'p2', title: 'Tree rings', abstract: 'Tree rings record past climate.' }, snapshot), null, 'one or two shared terms are not enough');
  assert.equal(matchPaperToMap({ id: 'p3', title: 'Urban tree cooling during drought', abstract: '' }, snapshot), null, 'papers without an abstract are not proposed');
});

test('Watches remember when they started and which papers were already notified', async () => {
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'research-watches-')), 'research-watches.json');
  const clock = Date.parse('2026-10-21T00:00:00Z');
  const watches = new ResearchWatches({ file, now: () => clock });
  await watches.initialize();
  assert.equal(watches.isWatching('a', 'm'), false);
  await watches.set('a', 'm', true);
  assert.equal(watches.isWatching('a', 'm'), true);
  assert.equal(watches.all()[0].since, '2026-10-21T00:00:00.000Z');
  await watches.markNotified('a', 'm', 'p1');
  await watches.markNotified('a', 'm', 'p1');
  assert.deepEqual(watches.all()[0].notified, ['p1']);
  await watches.set('b', 'm2', true);
  await watches.flush();
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const reopened = new ResearchWatches({ file });
  await reopened.initialize();
  assert.equal(reopened.isWatching('b', 'm2'), true);
  await reopened.removeWorkspace('a', 'm');
  assert.equal(reopened.isWatching('a', 'm'), false);
  await reopened.set('b', 'm2', false);
  assert.deepEqual(reopened.all(), []);
});

test('Watched maps get inbox notices for matching new papers, without any model call', async () => {
  const crypto = await import('node:crypto');
  const { createPaperlibServer } = await import('../src/server.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-watches-api-'));
  let modelCalls = 0;
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'watch-admin-password', piOptions: { runner: async () => { modelCalls++; throw new Error('no model calls'); } } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (url, cookie, method = 'GET', body) => {
    const response = await fetch(origin + url, { method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: (await response.json()).data };
  };
  const login = async (username, password) => (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
  const waitFor = async (check) => { for (let i = 0; i < 100; i++) { const value = await check(); if (value) return value; await new Promise((r) => setTimeout(r, 20)); } return null; };
  try {
    const account = await app.settingsStore.createAccount({ username: 'watcher', role: 'user-pro', password: 'watcher-password' });
    const cookie = await login('watcher', 'watcher-password');
    const map = (await call('/api/research/workspaces', cookie, 'POST', { question: 'Cooling', subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Why does urban tree cooling decline during drought?', details: '', interpretation: '', origin: 'user' }, { id: crypto.randomUUID(), type: 'claim', label: 'Water availability limits tree cooling', details: '', interpretation: '', origin: 'user' }], edges: [] } })).data;
    const before = await app.store.create({ title: 'Older street tree study', abstract: 'Water availability limits the cooling of urban trees during drought.' });
    assert.deepEqual((await call(`/api/research/workspaces/${map.id}/watch`, cookie)).data, { watching: false });
    assert.equal((await call(`/api/research/workspaces/${map.id}/watch`, cookie, 'PUT')).data.watching, true);
    assert.equal((await call('/api/research/workspaces', cookie)).data.find((m) => m.id === map.id).watching, true);
    const sets = async () => (await call('/api/research/proposals?workspaceId=' + map.id, cookie)).data.sets.filter((s) => s.source.kind === 'watch');

    const added = await call('/api/papers', cookie, 'POST', { title: 'Street trees under drought', authors: 'A', abstract: 'Water availability limits the cooling of urban street trees during drought.' });
    assert.equal(added.status, 201, 'adding a paper is not delayed or changed by watches');
    const [notice] = await waitFor(async () => { const found = await sets(); return found.length ? found : null; });
    assert.match(notice.summary, /New paper "Street trees under drought" may bear on this map/);
    const full = (await call('/api/research/proposals/' + notice.id, cookie)).data;
    assert.equal(full.report.recommendations.length, 1);
    assert.equal(full.report.recommendations[0].proposal.paperId, added.data.id);
    assert.equal(full.report.recommendations[0].proposal.position, 'unresolved');
    assert.equal(full.report.recommendations[0].proposal.quote, 'Water availability limits the cooling of urban street trees during drought.');

    await call('/api/papers', cookie, 'POST', { title: 'Galaxy rotation curves', authors: 'B', abstract: 'Dark matter halos explain flat rotation curves.' });
    const imported = await call('/api/import/json', cookie, 'POST', { papers: [{ title: 'Drought and urban tree water', authors: 'C', year: '2025', journal: 'Ecology', abstract: 'Urban tree cooling falls when water availability limits transpiration during drought.' }, { title: 'Unrelated optics', authors: 'D', year: '2025', journal: 'Optics', abstract: 'Lenses focus light.' }] });
    assert.equal(imported.data.imported, 2, 'both papers were created by the import');
    assert.equal(imported.status, 200, 'a bulk import returns normally');
    await waitFor(async () => (await sets()).length === 2);
    assert.equal((await sets()).length, 2, 'only the matching imported paper is notified');
    await app.watches.flush();
    const notified = app.watches.all().find((w) => w.workspaceId === map.id).notified;
    assert.equal(new Set(notified).size, notified.length, 'a paper is notified at most once');
    assert.equal(notified.includes(before.id), false, 'papers added before the watch started are not notified');

    const duplicate = await call('/api/papers', cookie, 'POST', { title: 'Street trees under drought', authors: 'A', abstract: 'Water availability limits the cooling of urban street trees during drought.', _duplicateAction: 'replace' });
    assert.ok([200, 201, 409].includes(duplicate.status));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((await sets()).length, 2, 'replacing a duplicate is not a new paper');

    await app.settingsStore.updateAccount(account.id, { role: 'visitor' });
    await app.store.create({ title: 'Another drought cooling paper', abstract: 'Urban tree cooling and water availability during drought.' });
    await app.settingsStore.updateAccount(account.id, { role: 'user-pro', password: 'watcher-password-2' });
    const back = await login('watcher', 'watcher-password-2');
    assert.equal((await call('/api/research/proposals?workspaceId=' + map.id, back)).data.sets.filter((s) => s.source.kind === 'watch').length, 2, 'no notices while the owner cannot use research');

    const current = (await call('/api/research/workspaces/' + map.id, back)).data;
    assert.equal((await call('/api/research/workspaces/' + map.id, back, 'DELETE', { revision: current.revision })).status, 200);
    assert.equal(app.watches.isWatching(account.id, map.id), false, "a deleted map's watch is removed");
    assert.equal(modelCalls, 0, 'watches never call a model');
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});

test('Placeholder labels such as Working answer or Next check are not topic words', () => {
  const legacy = { nodes: [
    { id: 'question', type: 'question', label: 'Why does tree cooling decline during drought?' },
    { id: 'answer', type: 'answer', label: 'Working answer' },
    { id: 'next', type: 'next', label: 'Next check' },
    { id: 'f1', type: 'evidence', label: 'Saved passage' },
    { id: 'source:f1', type: 'source', label: 'Unavailable source' },
  ] };
  assert.equal(matchPaperToMap({ id: 'p', title: 'Working memory', abstract: 'We check whether the next answer improves working memory in children.' }, legacy), null);
});

test('Watch notices are isolated per owner, count only current notices and never block the server', async () => {
  const crypto = await import('node:crypto');
  const { createPaperlibServer } = await import('../src/server.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-watches-robust-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'watch-robust-password' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (url, cookie, method = 'GET', body) => {
    const response = await fetch(origin + url, { method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: (await response.json()).data };
  };
  const login = async (username, password) => (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
  const waitFor = async (check, tries = 150) => { for (let i = 0; i < tries; i++) { const value = await check(); if (value) return value; await new Promise((r) => setTimeout(r, 20)); } return null; };
  const mapFor = async (cookie, extraNodes = []) => (await call('/api/research/workspaces', cookie, 'POST', { question: 'Cooling', subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Why does urban tree cooling decline during drought?', details: '', interpretation: '', origin: 'user' }, { id: crypto.randomUUID(), type: 'claim', label: 'Water availability limits tree cooling', details: '', interpretation: '', origin: 'user' }, ...extraNodes], edges: [] } })).data;
  try {
    const alphaAccount = await app.settingsStore.createAccount({ username: 'alpha', role: 'user-pro', password: 'alpha-password' });
    await app.settingsStore.createAccount({ username: 'bravo', role: 'user-pro', password: 'bravo-password' });
    const admin = await login('admin', 'watch-robust-password');
    const alpha = await login('alpha', 'alpha-password'), bravo = await login('bravo', 'bravo-password');
    const alphaMap = await mapFor(alpha), bravoMap = await mapFor(bravo);
    await call(`/api/research/workspaces/${alphaMap.id}/watch`, alpha, 'PUT');
    await call(`/api/research/workspaces/${bravoMap.id}/watch`, bravo, 'PUT');
    // Fill alpha's inbox with current sets so alpha cannot receive more.
    const { researchAnalysisSnapshot } = await import('../src/research-analysis.mjs');
    const current = researchAnalysisSnapshot(app.research.get(alphaMap.id, { accountId: alphaAccount.id, role: 'user-pro' }), app.research, { accountId: alphaAccount.id, role: 'user-pro' }).signature;
    while (app.proposals.canCreate(alphaAccount.id)) await app.proposals.create({ accountId: alphaAccount.id, workspaceId: alphaMap.id, signature: current, source: { kind: 'agent', name: 'Filler' }, report: { summary: 's', strengths: [], concerns: [], limitations: [], recommendations: [{ id: crypto.randomUUID(), type: 'add_node', proposal: { type: 'note', label: 'n' } }] } }, { isStale: () => false });
    const paper = (await call('/api/papers', admin, 'POST', { title: 'Street trees under drought', authors: 'A', year: '2026', abstract: 'Water availability limits the cooling of urban street trees during drought.' })).data;
    const bravoSets = await waitFor(async () => { const sets = (await call('/api/research/proposals?workspaceId=' + bravoMap.id, bravo)).data.sets.filter((s) => s.source.kind === 'watch'); return sets.length ? sets : null; });
    assert.ok(bravoSets, "one owner's full inbox does not stop another owner's notice");
    await app.watches.flush();
    assert.equal(app.watches.all().find((w) => w.workspaceId === alphaMap.id).notified.includes(paper.id), false, 'a notice that could not be delivered is not marked as notified');

    // Out-of-date watch notices do not count toward the 5-per-map limit.
    const staleMap = await mapFor(bravo);
    await call(`/api/research/workspaces/${staleMap.id}/watch`, bravo, 'PUT');
    for (let i = 0; i < 5; i++) await app.proposals.create({ accountId: app.settingsStore.accountByUsername('bravo').id, workspaceId: staleMap.id, signature: 'old', source: { kind: 'watch', name: 'Map watch' }, report: { summary: 's', strengths: [], concerns: [], limitations: [], recommendations: [{ id: crypto.randomUUID(), type: 'add_node', proposal: { type: 'note', label: 'n' } }] } });
    await call('/api/papers', admin, 'POST', { title: 'Urban drought cooling', authors: 'B', year: '2026', abstract: 'Urban tree cooling depends on water availability during drought.' });
    assert.ok(await waitFor(async () => (await call('/api/research/proposals?workspaceId=' + staleMap.id, bravo)).data.sets.some((s) => s.source.kind === 'watch' && s.state === 'current')), 'a new notice arrives despite five out-of-date ones');

    // Review Focus 3, through a real creation route: no notice while the owner cannot use research.
    const before = (await call('/api/research/proposals?workspaceId=' + bravoMap.id, bravo)).data.sets.length;
    const bravoAccount = app.settingsStore.accountByUsername('bravo');
    await app.settingsStore.updateAccount(bravoAccount.id, { role: 'visitor' });
    await call('/api/import/json', admin, 'POST', { papers: [{ title: 'Drought water and urban trees', authors: 'C', year: '2026', abstract: 'Water availability limits urban tree cooling during drought.' }] });
    await new Promise((r) => setTimeout(r, 300));
    await app.settingsStore.updateAccount(bravoAccount.id, { role: 'user-pro', password: 'bravo-password-2' });
    const back = await login('bravo', 'bravo-password-2');
    assert.equal((await call('/api/research/proposals?workspaceId=' + bravoMap.id, back)).data.sets.length, before, 'no notice while the owner was a visitor');

    // A large import with a large watched map does not stall other requests.
    const big = await mapFor(back, Array.from({ length: 55 }, (_, i) => ({ id: crypto.randomUUID(), type: 'note', label: `Note ${i} about drought cooling trees and site ${i} water stress`, details: '', interpretation: '', origin: 'user' })));
    await call(`/api/research/workspaces/${big.id}/watch`, back, 'PUT');
    const papers = Array.from({ length: 1500 }, (_, i) => ({ title: `Bulk paper ${i}`, authors: 'D', year: '2026', abstract: `Study ${i} of soil chemistry in sample ${i}.` }));
    assert.equal((await call('/api/import/json', admin, 'POST', { papers })).status, 200);
    let worst = 0;
    for (let i = 0; i < 10; i++) { const t0 = Date.now(); await fetch(origin + '/api/health'); worst = Math.max(worst, Date.now() - t0); await new Promise((r) => setTimeout(r, 30)); }
    assert.ok(worst < 250, `other requests stay responsive during watch matching (worst ${worst} ms)`);
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});
