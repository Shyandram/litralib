import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

const map = (question) => ({
  question,
  subquestions: [],
  paperIds: [],
  findings: [],
  answer: '',
  nextSteps: '',
  canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: question, details: '', interpretation: '', origin: 'user' }], edges: [] },
});

test('Agent endpoints read the library and own research maps within token scopes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-api-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'agent-api-admin-password' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = (url, { cookie, bearer, method = 'GET', body } = {}) =>
    fetch(origin + url, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = async (response) => ({ status: response.status, body: await response.json() });
  const login = async (username, password) => (await call('/api/session', { method: 'POST', body: { username, password } })).headers.get('set-cookie').split(';')[0];
  const token = async (cookie, scopes) => (await (await call('/api/settings/agent-tokens', { cookie, method: 'POST', body: { name: scopes.join('+'), scopes } })).json()).data.token;
  try {
    const paper = await app.store.create({ title: 'Cooling field study', authors: 'Ada; Lin', year: '2025', journal: 'Urban Ecology', abstract: 'Cooling was lower at one dry site.', note: 'PRIVATE_NOTE', folders: ['Ecology'] });
    for (let i = 0; i < 55; i++) await app.store.create({ title: `Filler paper ${i}`, abstract: 'Unrelated material.' });
    await app.settingsStore.createAccount({ username: 'reader-a', role: 'user-pro', password: 'reader-a-password' });
    await app.settingsStore.createAccount({ username: 'reader-b', role: 'user-pro', password: 'reader-b-password' });
    const a = await login('reader-a', 'reader-a-password'), b = await login('reader-b', 'reader-b-password');
    const mapA = (await json(await call('/api/research/workspaces', { cookie: a, method: 'POST', body: map('Why is cooling lower at dry sites?') }))).body.data;
    const mapB = (await json(await call('/api/research/workspaces', { cookie: b, method: 'POST', body: map('Private question of B') }))).body.data;
    const libraryOnly = await token(a, ['library:read']);
    const both = await token(a, ['library:read', 'research:read']);

    const search = await json(await call('/api/agent/v1/papers?search=cooling', { bearer: libraryOnly }));
    assert.equal(search.status, 200);
    assert.equal(search.body.data.total, 1);
    const [found] = search.body.data.papers;
    assert.equal(found.id, paper.id);
    assert.deepEqual(found.publicTags, ['Ecology']);
    assert.equal(found.venue, 'Urban Ecology');
    assert.equal(found.hasPdf, false);
    assert.equal(found.insight, 'restricted', 'User Pro reads insights only when Admin shares them');
    app.settingsStore.data.piInsightsShared = true;
    assert.equal((await json(await call('/api/agent/v1/papers?search=cooling', { bearer: libraryOnly }))).body.data.papers[0].insight, 'missing');
    assert.match(search.body.data.notice, /untrusted source content/);
    assert.doesNotMatch(JSON.stringify(search.body), /PRIVATE_NOTE/);

    const size = async (limit) => (await json(await call('/api/agent/v1/papers?limit=' + limit, { bearer: libraryOnly }))).body.data.papers.length;
    assert.equal(await size(0), 1);
    assert.equal(await size(500), 50);
    assert.equal(await size('abc'), 20);

    const detail = await json(await call('/api/agent/v1/papers/' + paper.id, { bearer: libraryOnly }));
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.paper.abstract, 'Cooling was lower at one dry site.');
    assert.ok(detail.body.data.evidence.fields.abstract.length);
    assert.doesNotMatch(JSON.stringify(detail.body), /PRIVATE_NOTE|storedName/);
    assert.equal((await call('/api/agent/v1/papers/' + crypto.randomUUID(), { bearer: libraryOnly })).status, 404);

    const usedBefore = JSON.stringify(app.piService.usage.overview('admin'));
    const retrieved = await json(await call('/api/agent/v1/retrieve', { bearer: libraryOnly, method: 'POST', body: { question: 'Why is cooling lower at dry sites?' } }));
    assert.equal(retrieved.status, 200);
    assert.ok(retrieved.body.data.evidence.some((e) => e.evidence.paperId === paper.id && e.evidence.version && e.evidence.quote), 'evidence carries provenance');
    assert.equal(JSON.stringify(app.piService.usage.overview('admin')), usedBefore, 'retrieval spends no Pi quota');

    const denied = await json(await call('/api/agent/v1/maps', { bearer: libraryOnly }));
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'AGENT_SCOPE_REQUIRED');
    const maps = await json(await call('/api/agent/v1/maps', { bearer: both }));
    assert.deepEqual(maps.body.data.maps.map((m) => m.id), [mapA.id]);
    const own = await json(await call('/api/agent/v1/maps/' + mapA.id, { bearer: both }));
    assert.equal(own.body.data.map.question, 'Why is cooling lower at dry sites?');
    assert.equal((await call('/api/agent/v1/maps/' + mapB.id, { bearer: both })).status, 404, "another account's map stays private");

    const routes = (await json(await call('/api/settings/agent-activity', { cookie: a }))).body.data.entries.map((e) => e.route);
    for (const route of ['papers.list', 'papers.get', 'retrieve', 'maps.list', 'maps.get']) assert.ok(routes.includes(route), route);
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});

test('Agents with the propose scope can suggest map changes that wait in the owner\'s inbox', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-propose-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'agent-propose-admin' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (url, { cookie, bearer, method = 'GET', body } = {}) => {
    const response = await fetch(origin + url, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  try {
    const paper = await app.store.create({ title: 'Cooling field study', abstract: 'Cooling was lower at one dry site.' });
    const cookie = (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'agent-propose-admin' }) })).headers.get('set-cookie').split(';')[0];
    const question = crypto.randomUUID();
    const created = await call('/api/research/workspaces', { cookie, method: 'POST', body: { ...map('Why is cooling lower at dry sites?'), canvas: { version: 1, includeLegacy: false, nodes: [{ id: question, type: 'question', label: 'Why is cooling lower at dry sites?', details: '', interpretation: '', origin: 'user' }], edges: [] } } });
    const mapId = created.body.data.id;
    const token = async (scopes) => (await call('/api/settings/agent-tokens', { cookie, method: 'POST', body: { name: 'Claude Code', scopes } })).body.data.token;
    const readOnly = await token(['library:read', 'research:read']);
    const proposer = await token(['library:read', 'research:read', 'propose']);
    const passage = (await call('/api/agent/v1/retrieve', { bearer: proposer, method: 'POST', body: { question: 'Why is cooling lower at dry sites?' } })).body.data.evidence.find((e) => e.evidence.paperId === paper.id).evidence;
    const items = [
      { type: 'add_node', reason: 'Name the claim to test.', proposal: { type: 'claim', key: 'water', label: 'Water availability limits cooling', details: '', connectTo: question, direction: 'from', relation: 'hypothesis' } },
      { type: 'add_evidence', reason: 'Direct observation.', proposal: { paperId: passage.paperId, field: passage.field, index: passage.index, version: passage.version, position: 'supports', note: 'One dry site only.', connectTo: 'new:water', relation: 'supports' } },
    ];
    const usage = JSON.stringify(app.piService.usage.overview('admin'));

    const denied = await call(`/api/agent/v1/maps/${mapId}/proposals`, { bearer: readOnly, method: 'POST', body: { summary: 'Two steps', items } });
    assert.equal(denied.status, 403);
    assert.match(denied.body.error.message, /propose/);
    const stale = await call(`/api/agent/v1/maps/${mapId}/proposals`, { bearer: proposer, method: 'POST', body: { summary: 'Stale', items: [{ ...items[1], proposal: { ...items[1].proposal, version: 'old', connectTo: undefined } }] } });
    assert.equal(stale.status, 409);
    assert.match(stale.body.error.message, /changed or is unavailable/);
    assert.equal((await call(`/api/agent/v1/maps/${mapId}/proposals`, { bearer: proposer, method: 'POST', body: { summary: 'Nothing', items: [] } })).status, 400);
    const accepted = await call(`/api/agent/v1/maps/${mapId}/proposals`, { bearer: proposer, method: 'POST', body: { summary: 'Test the water claim', items } });
    assert.equal(accepted.status, 201);
    assert.equal(accepted.body.data.items, 2);
    assert.match(accepted.body.data.notice, /untrusted/);

    const inbox = (await call('/api/research/proposals?workspaceId=' + mapId, { cookie })).body.data.sets;
    assert.equal(inbox.length, 1, 'the stale attempt created no set');
    assert.deepEqual(inbox[0].source, { kind: 'agent', name: 'Claude Code' });
    assert.equal(inbox[0].state, 'current');
    const full = (await call('/api/research/proposals/' + inbox[0].id, { cookie })).body.data;
    assert.equal(full.report.recommendations[1].proposal.quote, 'Cooling was lower at one dry site.');
    assert.equal(JSON.stringify(app.piService.usage.overview('admin')), usage, 'agent proposals spend no Pi quota');
    assert.equal((await call(`/api/agent/v1/maps/${crypto.randomUUID()}/proposals`, { bearer: proposer, method: 'POST', body: { summary: 'x', items } })).status, 404);
    const routes = (await call('/api/settings/agent-activity', { cookie })).body.data.entries.map((e) => e.route);
    assert.ok(routes.includes('proposals.create'));
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});

test('agent tags lists own private tags but not another account\'s; compactPaper includes the token owner\'s reading status; retrieve takes a visible tag', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-tags-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'agent-tags-admin-password' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = (url, { cookie, bearer, method = 'GET', body } = {}) =>
    fetch(origin + url, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = async (response) => ({ status: response.status, body: await response.json() });
  const login = async (username, password) => (await call('/api/session', { method: 'POST', body: { username, password } })).headers.get('set-cookie').split(';')[0];
  const token = async (cookie) => (await (await call('/api/settings/agent-tokens', { cookie, method: 'POST', body: { name: 'tags', scopes: ['library:read'] } })).json()).data.token;
  try {
    const a = await app.settingsStore.createAccount({ username: 'tag-a', role: 'user-pro', password: 'tag-a-password' });
    const b = await app.settingsStore.createAccount({ username: 'tag-b', role: 'user-pro', password: 'tag-b-password' });
    const tagged = await app.store.create({ title: 'Drought canopy study', abstract: 'Canopy cooling under drought.', folders: ['Ecology'] });
    const other = await app.store.create({ title: 'Untagged urban study', abstract: 'Canopy cooling in cities.' });
    await app.store.create({ title: 'Second ecology paper', abstract: 'Soil water.', folders: ['Ecology'] });
    tagged.privateTagsByOwner = { [a.id]: ['mine'] };
    const shared = await app.settingsStore.createSharedTag({ name: 'Team set', ownerId: a.id, memberIds: [], paperIds: [tagged.id, other.id] });
    const tokenA = await token(await login('tag-a', 'tag-a-password'));
    const tokenB = await token(await login('tag-b', 'tag-b-password'));

    const own = (await json(await call('/api/agent/v1/tags', { bearer: tokenA }))).body.data;
    assert.deepEqual(own.tags, [
      { key: 'public:Ecology', kind: 'public', name: 'Ecology', count: 2 },
      { key: 'private:mine', kind: 'private', name: 'mine', count: 1 },
      { key: `shared:${shared.id}`, kind: 'shared', name: 'Team set', count: 2 },
    ]);
    assert.match(own.notice, /untrusted source content/);
    const stranger = await json(await call('/api/agent/v1/tags', { bearer: tokenB }));
    assert.deepEqual(stranger.body.data.tags.map((t) => t.key), ['public:Ecology'], "another account sees neither private nor shared tags");
    assert.doesNotMatch(JSON.stringify(stranger.body), /mine|Team set/);

    const byKey = async (bearer, tag) => json(await call('/api/agent/v1/papers?tag=' + encodeURIComponent(tag), { bearer }));
    assert.equal((await byKey(tokenA, 'private:mine')).body.data.papers[0].id, tagged.id);
    assert.equal((await byKey(tokenA, 'shared:' + shared.id)).body.data.total, 2);
    assert.equal((await byKey(tokenA, 'public:Ecology')).body.data.total, 2);
    assert.equal((await byKey(tokenA, 'Ecology')).body.data.total, 2, 'a plain public tag name still works');
    const hidden = await byKey(tokenB, 'private:mine');
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body.error.code, 'TAG_NOT_FOUND');

    const retrieve = async (bearer, body) => json(await call('/api/agent/v1/retrieve', { bearer, method: 'POST', body }));
    const question = 'Why does canopy cooling change?';
    const scoped = await retrieve(tokenA, { question, tag: 'private:mine' });
    assert.equal(scoped.status, 200);
    assert.deepEqual([...new Set(scoped.body.data.evidence.map((e) => e.evidence.paperId))], [tagged.id]);
    const wholeLibrary = await retrieve(tokenA, { question });
    assert.ok(new Set(wholeLibrary.body.data.evidence.map((e) => e.evidence.paperId)).has(other.id), 'without a tag retrieval covers the whole library');
    for (const tag of ['private:mine', 'shared:' + shared.id, 'private:nothing']) {
      const refused = await retrieve(tokenB, { question, tag });
      assert.equal(refused.status, 404, tag);
      assert.equal(refused.body.error.code, 'TAG_NOT_FOUND');
      assert.doesNotMatch(JSON.stringify(refused.body), /Drought canopy|Team set|mine/);
    }
    assert.equal((await retrieve(tokenA, { question, tag: 42 })).status, 400);

    await app.store.setReadingStatus(tagged.id, a.id, 'reading');
    await app.store.setReadingStatus(tagged.id, b.id, 'done');
    const status = async (bearer, id) => (await json(await call('/api/agent/v1/papers/' + id, { bearer }))).body.data.paper.readingStatus;
    assert.equal(await status(tokenA, tagged.id), 'reading');
    assert.equal(await status(tokenB, tagged.id), 'done', "each token sees only its owner's status");
    assert.equal(await status(tokenA, other.id), null);
    const listed = (await json(await call('/api/agent/v1/papers?search=drought', { bearer: tokenA }))).body.data.papers;
    assert.equal(listed[0].readingStatus, 'reading');
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});
