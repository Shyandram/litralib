import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPaperlibServer } from '../src/server.mjs';
import { OpenAlexReferences } from '../src/openalex-references.mjs';

const sample = {
  id: 'https://openalex.org/W10', title: 'Open work', doi: 'https://doi.org/10.1234/open', cited_by_count: 0,
  locations: [{ doi: 'https://doi.org/10.48550/arXiv.2611.00001', landing_page_url: 'https://arxiv.org/abs/2611.00001', version: 'submittedVersion' }],
  referenced_works: ['https://openalex.org/W20'],
  authorships: [{ author: { id: 'https://openalex.org/A113', display_name: 'Ada Example', orcid: 'https://orcid.org/0000-0002-1825-0097' } },
    { author: { id: 'https://openalex.org/A114', display_name: 'Ada Example' } }],
};
const reference = { id: 'https://openalex.org/W20', title: 'Verified reference', doi: 'https://doi.org/10.1234/cited', cited_by_count: 3 };

test('OpenAlex distinguishes a verified zero, unknown work and unavailable service, and uses actual edges and author IDs', async () => {
  let calls = 0, now = Date.parse('2026-11-30T12:00:00Z');
  const adapter = new OpenAlexReferences({ now: () => now, settings: () => ({ enabled: true, apiKey: 'fixture' }), fetcher: async (url, options) => {
    calls++;
    assert.equal(url.hostname, 'api.openalex.org');
    assert.equal(options.headers.Authorization, 'Bearer fixture');
    const filter = url.searchParams.get('filter');
    if (filter === 'doi:10.1234/blocked') return new Response('', { status: 429 });
    if (filter?.startsWith('doi:')) return Response.json({ results: [sample] });
    if (filter === 'openalex:W20') return Response.json({ results: [reference, { id: 'https://openalex.org/W30', title: 'Unrequested work' }] });
    if (filter === 'cites:W20') return Response.json({ results: [sample, { id: 'https://openalex.org/W30', title: 'No citation' }] });
    if (url.pathname === '/works/W20') return Response.json(reference);
    throw new Error('Unexpected operation');
  } });
  const viewed = await adapter.inspect({ arxiv: '2611.00001' }, { direction: 'references' });
  assert.equal(viewed.citationCount, 0);
  assert.equal(viewed.openAlexId, 'W10');
  assert.deepEqual(viewed.authorships.map(item => item.openAlexId), ['A113', 'A114']);
  assert.equal(viewed.authorships[0].orcid, '0000-0002-1825-0097');
  assert.equal(viewed.versions[0].version, 'submittedVersion');
  assert.deepEqual(viewed.edges.map(edge => [edge.from, edge.to]), [['W10', 'W20']]);
  const previouslyFetched = viewed.retrievedAt;
  now += 1000;
  assert.equal((await adapter.inspect({ arxiv: '2611.00001' })).retrievedAt, previouslyFetched);
  assert.deepEqual((await adapter.inspect({ openAlexId: 'W20' }, { direction: 'citations' })).edges.map(edge => [edge.from, edge.to]), [['W10', 'W20']]);
  assert.equal((await adapter.inspect({ doi: '10.1234/unknown' })).status, 'unmatched');
  assert.equal((await adapter.inspect({ doi: '10.1234/unknown', arxiv: '2611.00001' })).status, 'unmatched');
  assert.equal((await adapter.inspect({ doi: '10.1234/blocked' })).status, 'unavailable');
  assert.equal(calls, 6);
});

test('official venue editions are versioned and licence data and citation edges require sign-in', async t => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-venue-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const password = 'fixture-reference-password';
  const app = await createPaperlibServer({ dataDir, password, openAlexFetch: async url => {
    const filter = url.searchParams.get('filter');
    if (filter === 'doi:10.1234/open') return Response.json({ results: [sample] });
    if (filter === 'openalex:W20') return Response.json({ results: [reference] });
    return Response.json({ results: [] });
  }, lookupMetadata: async (provider, _settings, { doi }) => [{
    doi, authorships: provider === 'dblp'
      ? [{ name: 'Ada Example', dblpId: 'example/person-1', position: 1 }]
      : [{ name: 'Ada Example', orcid: '0000-0002-1825-0097', position: 1, authenticated: true }],
  }] });
  t.after(() => app.close());
  const visible = await app.store.create({ title: 'Open work', doi: '10.1234/open', type: 'article', journal: 'Journal of Tests', issn: '1558-2191', year: '2024', authors: 'Ada Example and A. Example' });
  const hidden = await app.store.create({ title: 'Private cited record', doi: '10.1234/cited' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  const loggedIn = await fetch(origin + '/api/session', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password }) });
  headers.Cookie = loggedIn.headers.get('set-cookie').split(';')[0];
  const ingest = async data => {
    const response = await fetch(origin + '/api/admin/venue-catalog', { method: 'POST', headers, body: JSON.stringify(data) });
    assert.equal(response.status, 201, await response.clone().text());
  };
  const journalEntry = { kind: 'journal', title: 'Journal of Tests', issns: ['1558-2191'] };
  await ingest({ catalog: 'scie', edition: '2024 verification', checkedAt: '2026-12-06', coveredYear: 2024, entries: [{ ...journalEntry, rank: 'indexed' }] });
  await ingest({ catalog: 'jcr', edition: '2024 multi-category', checkedAt: '2026-12-06', coveredYear: 2024,
    entries: [{ ...journalEntry, rank: 'Q1', category: 'Category A' }, { ...journalEntry, rank: 'Q2', category: 'Category B' }] });
  for (const [catalog, rank] of [['ccf', 'A'], ['nycu', 'top']]) {
    await ingest({ catalog, edition: '2026 fixture', checkedAt: '2026-12-07', entries: [
      { kind: 'conference', title: 'Annual Systems Conference', aliases: ['ASC'], rank },
    ] });
  }
  const paper = { type: 'inproceedings', booktitle: 'ASC', year: '2025' };
  assert.equal(app.venueCatalog.ratings(paper).find(entry => entry.catalog === 'ccf').status, 'track-unverified');
  assert.equal(app.venueCatalog.ratings({ ...paper, track: 'main' }).find(entry => entry.catalog === 'nycu').grades[0].rank, 'top');
  assert.equal(app.venueCatalog.ratings({ ...paper, track: 'workshop' }).find(entry => entry.catalog === 'nycu').status, 'not-applicable');
  const endpoint = `${origin}/api/discover/papers/${visible.id}/references?direction=references`;
  assert.equal((await fetch(endpoint)).status, 401);
  const result = await fetch(endpoint, { headers });
  assert.equal(result.status, 200);
  const { report, ratings } = (await result.json()).data;
  assert.equal(report.edges[0].work.title, 'Verified reference');
  assert.equal(report.edges[0].work.libraryId, hidden.id);
  assert.equal(ratings.find(entry => entry.catalog === 'scie').scope, 'publication-year');
  assert.equal(ratings.find(entry => entry.catalog === 'jcr').grades.length, 2);
  assert.equal((await fetch(`${origin}/api/discover/papers/${hidden.id}/references`)).status, 401);
  assert.equal((await fetch(origin + '/api/admin/venue-catalog')).status, 401);
  const project = await app.projects.create('admin', { title: 'Author review fixture' });
  const base = `${origin}/api/projects/${project.id}/topics/${project.rootId}`;
  const added = await fetch(base + '/papers', { method: 'POST', headers, body: JSON.stringify({ candidates: [{ libraryId: visible.id }] }) });
  assert.equal(added.status, 200);
  const candidate = (await added.json()).data[0];
  const review = base + '/author-review/' + candidate.id;
  const matches = await (await fetch(review, { headers })).json();
  const first = matches.data.options[0];
  assert.ok(first.choices.some(item => item.source === 'crossref' && item.authenticated));
  const dblp = first.choices.find(item => item.source === 'dblp');
  const confirmed = await fetch(review, { method: 'PUT', headers, body: JSON.stringify({ position: first.position, key: dblp.key }) });
  assert.equal(confirmed.status, 200);
  const authors = await (await fetch(base + '/authors', { headers })).json();
  assert.ok(authors.data.results.some(item => item.dblpId === 'example/person-1'));
  assert.equal(authors.data.total, 2, 'similar names remain distinct');
  assert.equal(app.store.get(visible.id).authors, visible.authors);
  const citation = await fetch(base + '/citations/' + candidate.id, { method: 'POST', headers,
    body: JSON.stringify({ direction: 'references', workId: 'W20' }) });
  assert.equal(citation.status, 201, await citation.clone().text());
  const citationId = (await citation.json()).data.id;
  const paperList = async () => (await (await fetch(base + '/papers', { headers })).json()).data;
  const filed = (await paperList()).results.find(item => item.id === citationId);
  assert.equal(filed.libraryId, hidden.id);
  assert.deepEqual(filed.observations.map(item => [item.source, item.projectPaperId, item.from, item.to, item.direction]),
    [['citation', candidate.id, 'W10', 'W20', 'references']]);
  const absent = await fetch(base + '/citations/' + candidate.id, { method: 'POST', headers,
    body: JSON.stringify({ direction: 'references', workId: 'W30' }) });
  assert.equal(absent.status, 404);
  await fetch(base + '/papers', { method: 'POST', headers, body: JSON.stringify({ candidates: [{ title: 'Earlier preprint', arxiv: '2611.00001', year: '2023' }] }) });
  const linked = await fetch(base + '/publication-versions/' + candidate.id, { method: 'POST', headers });
  assert.equal(linked.status, 200, await linked.clone().text());
  assert.equal((await linked.json()).data.linked, 2);
  assert.equal((await paperList()).total, 3, 'distinct editions remain available');
  assert.equal((await (await fetch(base + '/overview', { headers })).json()).data.total, 2, 'verified editions share one work in the timeline');
  const ranked = new URLSearchParams([['type', 'article'], ['rank', 'scie:indexed'], ['rank', 'jcr:Q2']]);
  const filtered = (await (await fetch(base + '/papers?' + ranked, { headers })).json()).data;
  assert.deepEqual(filtered.results.map(item => item.id), [candidate.id]);
  assert.deepEqual(filtered.results[0].venueRatings.find(item => item.catalog === 'jcr').ranks, ['Q1', 'Q2']);
});

test('a saved Project search can append an OpenAlex page while preserving the original query and scope', async t => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-openalex-cursor-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const password = 'fixture-cursor-password';
  const app = await createPaperlibServer({ dataDir, password, openAlexFetch: async url => {
    assert.equal(url.searchParams.get('search'), 'image restoration');
    assert.equal(url.searchParams.get('filter'), 'from_publication_date:2024-01-01');
    if (url.searchParams.get('cursor') === '*') return Response.json({ results: [{ ...sample, publication_year: 2024 }], meta: { count: 2, next_cursor: 'second-test-page==' } });
    assert.equal(url.searchParams.get('cursor'), 'second-test-page==');
    return Response.json({ results: [{ ...reference, publication_year: 2025 }], meta: { count: 2, next_cursor: null } });
  } });
  t.after(() => app.close());
  await app.settingsStore.updatePlugin('openAlex', { apiKey: 'fixture' });
  const project = await app.projects.create('admin', { title: 'Restoration', scope: { fromYear: 2024 } });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  const signedIn = await fetch(origin + '/api/session', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password }) });
  headers.Cookie = signedIn.headers.get('set-cookie').split(';')[0];
  const endpoint = `${origin}/api/projects/${project.id}/topics/${project.rootId}/search`;
  const first = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ q: 'image restoration', sources: ['online'] }) });
  assert.equal(first.status, 200);
  const initial = (await first.json()).data;
  assert.equal(initial.results[0].citationCount, 0);
  assert.equal(initial.run.moreOnline, true);
  assert.equal(initial.run.onlineCursor, undefined);
  const follow = await fetch(endpoint + '?' + new URLSearchParams({ run: initial.run.id, next: '1', offset: '1' }), { method: 'POST', headers });
  assert.equal(follow.status, 200);
  const next = (await follow.json()).data;
  assert.equal(next.results[0].openAlexId, 'W20');
  assert.equal(next.total, 2);
  assert.equal(next.run.moreOnline, false);
  assert.equal(next.run.scope.fromYear, 2024);
});
