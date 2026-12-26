import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPaperlibServer } from '../src/server.mjs';
import { readerSourceRevision } from '../src/reader-annotations.mjs';

test('member projects retain topic scope, per-topic decisions, weekly provenance and backup state', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-projects-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const password = 'fixture-project-password';
  let titleRequests = 0;
  const app = await createPaperlibServer({
    projectArxivSearch: async query => {
      titleRequests++;
      assert.equal(query, 'ti:"Synthetic optics"');
      return [{ title: 'Synthetic optics example', authors: ['Example Author'], arxiv: '2403.12345', published: '2024-03-01' }];
    },
    dataDir: path.join(dir, 'original'), password,
    lookupMetadata: async (provider, _settings, query) => {
      assert.equal(provider, 'crossref');
      return [{ doi: query.doi, title: 'Restoration review', abstract: 'Verified source abstract.', year: '2024' }];
    },
    weekly: {
      now: () => Date.parse('2026-11-10T06:00:00Z'),
      search: async () => [{ arxiv: '2611.00001', title: 'Restoration review preprint', authors: ['A. Writer'], published: '2026-11-07T08:00:00Z' }],
      preflight: async () => { throw new Error('Terra unavailable'); },
    },
  });
  t.after(() => app.close());
  await app.settingsStore.createAccount({ username: 'researcher', role: 'user', password });
  const paper = await app.store.create({ title: 'Restoration review', year: '2025', doi: '10.1234/review' });
  await fs.writeFile(path.join(app.store.pdfDir, 'restoration.pdf'), '%PDF-1.7\nfixture');
  await app.store.attachPdf(paper.id, { storedName: 'restoration.pdf', name: 'restoration.pdf', size: 16 });
  await app.store.create({ title: 'Restoration review older', year: '2020' });
  await app.weekly.run().wait;
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, { method = 'GET', body, cookie } = {}) => fetch(origin + url, {
    method, headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  async function signIn(username) {
    const response = await request('/api/session', { method: 'POST', body: { username, password } });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  const cookie = await signIn('researcher');
  const admin = await signIn('admin');
  async function call(url, options = {}, expected = 200) {
    const response = await request(url, { cookie, ...options });
    assert.equal(response.status, expected, await response.clone().text());
    return (await response.json()).data;
  }
  assert.equal((await request('/api/projects')).status, 401);
  const project = await call('/api/projects', { method: 'POST', body: { title: 'Restoration', scope: { fromYear: 2023 } } }, 201);
  const base = '/api/projects/' + project.id;
  assert.equal((await request(base, { cookie: admin })).status, 404);
  assert.deepEqual(await call('/api/projects', { cookie: admin }), []);
  const topic = async (parentId, title, scope = {}) => call(base + '/topics', { method: 'POST', body: { parentId, title, scope } }, 201);
  const domain = await topic(project.rootId, 'Imaging');
  const subfield = await topic(domain.id, 'Inverse problems', { toYear: 2026 });
  const leaf = await topic(subfield.id, 'Cross-camera adaptation');
  const route = id => `${base}/topics/${id}`;
  const explored = await call('/api/discover?source=library&q=Restoration+review&exact=1');
  assert.equal(explored.total, 2);
  const saved = await call(route(subfield.id) + '/search-copy', { method: 'POST',
    body: { q: 'Restoration review', source: 'library', exact: true, childTitle: 'Copied search' } }, 201);
  assert.equal(saved.origin, 'explore');
  assert.equal((await call(route(saved.topicId) + '/search?run=' + saved.id)).total, explored.total);
  assert.equal((await call(base)).topics.find(item => item.id === saved.topicId).parentId, subfield.id);
  const searched = await call(route(leaf.id) + '/search', {
    method: 'POST', body: { q: 'restoration review', sources: ['library', 'weekly'], limit: 1 },
  });
  assert.equal(searched.total, 2);
  assert.equal(searched.results.length, 1);
  assert.equal(searched.run.scope.fromYear, 2023);
  assert.equal(searched.run.scope.toYear, 2026);
  assert.equal(searched.results[0].id, paper.id);
  const weeklyPage = await call(route(leaf.id) + '/search?' + new URLSearchParams({ run: searched.run.id, offset: 1, limit: 1 }));
  assert.equal(weeklyPage.results[0].source, 'weekly');
  assert.equal(weeklyPage.results[0].observations[0].week, '2026-W45');

  const first = await call(route(leaf.id) + '/papers', { method: 'POST', body: { candidates: [{ libraryId: paper.id }] } });
  await call(route(domain.id) + '/papers', { method: 'POST', body: { candidates: [{ libraryId: paper.id }, { title: 'Only basic metadata' }] } });
  await call(route(leaf.id) + '/papers/' + first[0].id, { method: 'PATCH', body: { status: 'included', reason: 'Strong comparative method' } });
  const whole = await call(route(project.rootId) + '/papers?descendants=1');
  assert.equal(whole.total, 2);
  assert.equal(whole.results.find(item => item.id === first[0].id).assignments.length, 2);
  assert.equal(whole.results.find(item => item.id === first[0].id).assignments.find(row => row.topicId === leaf.id).status, 'included');
  assert.equal(whole.results.find(item => item.title === 'Only basic metadata').completeness, 'basic');
  const bare = whole.results.find(item => item.title === 'Only basic metadata');
  const identify = route(domain.id) + '/identify/' + bare.id;
  const exactResult = await call(identify + '?identifier=10.1234%2Fnew');
  assert.equal(exactResult.doi, '10.1234/new');
  await call(identify, { method: 'PUT', body: { identifier: '10.1234/new', confirmedTitle: 'Mismatched title' } }, 409);
  await call(identify, { method: 'PUT', body: { identifier: '10.1234/new', confirmedTitle: exactResult.title } });
  const identified = (await call(route(domain.id) + '/papers')).results.find(item => item.id === bare.id);
  assert.equal(identified.doi, '10.1234/new');
  assert.equal(identified.assignments[0].status, 'candidate');
  const filled = await call(route(leaf.id) + '/enrich', { method: 'POST', body: { paperIds: [first[0].id] } });
  assert.equal(filled[0].status, 'enriched');
  assert.deepEqual(filled[0].conflicts, [{ field: 'year', existing: '2025', reported: '2024' }]);
  const enriched = (await call(route(leaf.id) + '/papers')).results[0];
  assert.equal(enriched.abstract, 'Verified source abstract.');
  assert.equal(enriched.year, '2025');
  assert.equal(app.store.get(paper.id).abstract ?? '', '');
  const fingerprint = 'a'.repeat(32);
  const revision = readerSourceRevision(app.store.get(paper.id), 'pdf');
  const annotationRoute = `/api/papers/${paper.id}/annotations?document=pdf&fingerprint=${fingerprint}&sourceRevision=${revision}`;
  const annotation = await call(annotationRoute, { method: 'POST', body: {
    kind: 'highlight', source: 'pdf', fingerprint, page: 3, quote: 'Controlled imaging captures the effect.',
    comment: 'Important control', rects: [{ x: .2, y: .3, width: .16, height: .04 }],
  } }, 201);
  const adminAnnotation = await call(annotationRoute, { method: 'POST', cookie: admin, body: {
    kind: 'highlight', source: 'pdf', fingerprint, page: 3, quote: 'A private Admin annotation.',
    rects: [{ x: .2, y: .3, width: .16, height: .04 }],
  } }, 201);
  await call(route(leaf.id) + '/evidence', { method: 'POST', body: { paperId: paper.id, annotationId: adminAnnotation.id } }, 404);
  const evidence = await call(route(leaf.id) + '/evidence', { method: 'POST', body: { paperId: paper.id, annotationId: annotation.id } }, 201);
  assert.equal(evidence.page, 3);
  assert.equal(evidence.fingerprint, fingerprint);
  await call(route(leaf.id) + '/evidence/' + evidence.id, { method: 'PATCH', body: { position: 'supports', note: 'Controlled comparison' } });
  await call(route(leaf.id) + '/outline', { method: 'PUT', body: { blocks: [{ kind: 'claim', text: 'Lighting is important', evidenceIds: [evidence.id] }] } });
  const exactEvidence = await call(route(leaf.id) + '/evidence');
  assert.match(exactEvidence[0].link, /view=paper&page=3/);
  assert.equal(exactEvidence[0].position, 'supports');
  const markdown = await (await request(route(project.rootId) + '/export?format=markdown&descendants=1', { cookie })).text();
  const bibtex = await (await request(route(project.rootId) + '/export?format=bibtex&descendants=1', { cookie })).text();
  assert.match(markdown, /Lighting is important/);
  const key = /\[@(litralib_[a-f0-9]+), p\. 3\]/.exec(markdown)?.[1];
  assert.ok(key && bibtex.includes(key));
  assert.doesNotMatch(markdown, /private Admin annotation/);
  await fs.writeFile(path.join(app.store.pdfDir, 'restoration-v2.pdf'), '%PDF-1.7\nnew fixture');
  await app.store.attachPdf(paper.id, { storedName: 'restoration-v2.pdf', name: 'restoration-v2.pdf', size: 20 });
  const changed = await call(route(leaf.id) + '/evidence');
  assert.equal(changed[0].state, 'changed');
  assert.equal(changed[0].link, '');
  await call(route(domain.id) + '/evidence', { method: 'POST', body: { paperId: paper.id, annotationId: annotation.id } }, 201);
  const historicalEvidence = (await call(route(domain.id) + '/evidence'))[0];
  assert.equal(historicalEvidence.state, 'changed', 'retaining an old highlight cannot give it a current-paper link');
  assert.equal(historicalEvidence.link, '');
  await call(route(domain.id), { method: 'PATCH', body: { parentId: leaf.id } }, 400);
  await call(route(leaf.id), { method: 'PATCH', body: { parentId: project.rootId } });
  const historical = await call(route(leaf.id) + '/search?' + new URLSearchParams({ run: searched.run.id }));
  assert.equal(historical.run.scope.toYear, 2026);
  const updated = await call(base);
  assert.equal(updated.topics.find(item => item.id === leaf.id).parentId, project.rootId);
  await call(route(leaf.id), { method: 'PATCH', body: { weeklyTopicIds: ['restoration'] } });
  await app.weekly.run().wait;
  await app.weekly.run().wait;
  const collected = (await call(route(leaf.id) + '/papers')).results.filter(item => item.arxiv === '2611.00001');
  assert.equal(collected.length, 1);
  assert.equal(collected[0].observations.length, 1);
  assert.equal(collected[0].observations[0].week, '2026-W45');
  assert.equal(collected[0].assignments[0].status, 'candidate');

  await call(route(leaf.id), { method: 'PATCH', body: { visibility: 'team' } }, 400);
  await call(route(leaf.id), { method: 'PATCH', body: { visibility: 'public' } });
  const nestedPublic = await call(base + '/topics', { method: 'POST', body: { parentId: leaf.id, title: 'Public follow-up', visibility: 'public' } }, 201);
  const nestedPrivate = await topic(leaf.id, 'Private follow-up');
  await call(route(nestedPrivate.id) + '/papers', { method: 'POST', body: { candidates: [{ title: 'Private child bibliography' }] } });
  const browse = await call('/api/projects/topics', { cookie: admin });
  assert.deepEqual(browse.private, []);
  assert.deepEqual(browse.public.map(item => [item.id, item.parentId]), [[leaf.id, null], [nestedPublic.id, leaf.id]]);
  await call(base, { cookie: admin }, 404);
  const shared = await call(base + '?topic=' + leaf.id, { cookie: admin });
  assert.equal(shared.canEdit, false);
  assert.deepEqual(shared.topics.map(item => item.id), [leaf.id, nestedPublic.id]);
  const publicPapers = await call(route(leaf.id) + '/papers?descendants=1', { cookie: admin });
  assert.doesNotMatch(JSON.stringify(publicPapers), /Private child bibliography|Strong comparative method/);
  assert.deepEqual(publicPapers.results.find(item => item.id === first[0].id).assignments.map(item => item.topicId), [leaf.id]);
  for (const section of ['evidence', 'outline', 'search', 'export']) await call(route(leaf.id) + '/' + section, { cookie: admin }, 404);
  await call(route(nestedPrivate.id) + '/overview', { cookie: admin }, 404);
  await call(route(leaf.id), { cookie: admin, method: 'PATCH', body: { title: 'Changed title' } }, 404);
  const [external] = await call(route(leaf.id) + '/papers', { method: 'POST', body: { candidates: [
    { title: 'A synthetic optics experiment', arxiv: '2401.01234', year: '2024', abstract: 'Public summary', note: 'private draft' },
  ] } });
  const [privateRecord] = await call(route(nestedPrivate.id) + '/papers', { method: 'POST',
    body: { candidates: [{ title: 'Hidden experiment', year: '2024' }] } });
  const collect = paperIds => ({ cookie: admin, method: 'POST', body: { descendants: true, paperIds } });
  const outside = () => call(route(leaf.id) + '/papers?collection=outside', { cookie: admin });
  assert.ok((await outside()).results.some(item => item.id === external.id));
  await call(route(leaf.id) + '/collect', collect([external.id, privateRecord.id]), 404);
  assert.equal(app.store.findDuplicate({ title: 'A synthetic optics experiment' }), null);
  const additions = await Promise.all([1, 2].map(() => call(route(leaf.id) + '/collect', collect([external.id]))));
  assert.equal(additions.flatMap(r => r.added).length, 1);
  assert.equal(additions.reduce((n, r) => n + r.skipped, 0), 1);
  const imported = app.store.findDuplicate({ arxiv: '2401.01234v2' }).paper;
  assert.equal(imported.abstract, 'Public summary');
  assert.doesNotMatch(JSON.stringify(imported), /private draft/);
  assert.ok(!(await outside()).results.some(item => item.id === external.id));
  const inLibrary = await call(route(leaf.id) + '/papers?collection=library', { cookie: admin });
  assert.equal(inLibrary.results.find(item => item.id === external.id).matchedLibraryId, imported.id);
  await call(route(leaf.id), { method: 'PATCH', body: { visibility: 'private' } });
  await call(route(leaf.id) + '/collect', collect([external.id]), 404);
  await call(route(leaf.id) + '/overview', { cookie: admin }, 404);
  assert.equal((await call(base + '?topic=' + nestedPublic.id, { cookie: admin })).rootId, nestedPublic.id);

  const byTitle = await call(route(leaf.id) + '/search', { method: 'POST', body: { q: 'Synthetic optics', sources: ['arxiv'] } });
  assert.equal(byTitle.results[0].arxiv, '2403.12345');
  const reopened = await call(route(leaf.id) + '/search?run=' + byTitle.run.id);
  assert.equal(reopened.results[0].title, 'Synthetic optics example');
  assert.equal(titleRequests, 1);
  const [savedExternal] = await call(route(leaf.id) + '/papers', { method: 'POST',
    body: { candidates: [{ runId: byTitle.run.id, resultKey: byTitle.results[0].resultKey }] } });
  assert.equal(savedExternal.libraryId, null);
  assert.equal(app.store.findDuplicate({ arxiv: '2403.12345' }), null);
  const backupResponse = await request('/api/admin/backup', { cookie: admin });
  const backup = await backupResponse.json();
  assert.ok(backup.manifest.included.includes('projects'));
  const restored = await createPaperlibServer({ dataDir: path.join(dir, 'restored'), password });
  try {
    const { restoreSystemBackup } = await import('../src/system-backup.mjs');
    await restoreSystemBackup(backup, restored);
    assert.equal(restored.projects.snapshot().projects[0].id, project.id);
    assert.equal(restored.projects.snapshot().projects[0].topics.find(item => item.id === leaf.id).parentId, project.rootId);
    assert.equal(restored.projects.snapshot().projects[0].topics.find(item => item.id === nestedPublic.id).visibility, 'public');
    assert.equal(restored.projects.snapshot().projects[0].evidence[0].id, evidence.id);
  } finally { await restored.close(); }
  const owner = app.settingsStore.data.accounts.find(account => account.username === 'researcher');
  await call('/api/settings/accounts/bulk', { cookie: admin, method: 'POST', body: { action: 'delete', ids: [owner.id] } });
  await call(route(nestedPublic.id) + '/overview', { cookie: admin }, 404);
  assert.deepEqual((await call('/api/projects/topics', { cookie: admin })).public, []);
});
