// Writer reads reference metadata for a signed-in library account over the private sign-in channel.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { referenceProjection, writerLibraryAnswer, REFERENCE_FIELDS } from '../src/writer-library.mjs';

const SECRET = crypto.randomBytes(32).toString('hex');

async function withServer(check) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-library-'));
  const app = await createPaperlibServer({ dataDir: dir, password: 'writer-library-admin-password', writingBase: 'https://paperlib.example/writer/', writerSsoSecret: SECRET });
  try {
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const library = (body, headers = {}) => fetch(origin + '/api/writing/library', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + SECRET, ...headers }, body: JSON.stringify(body) });
    await check({ app, library });
  } finally { await app.close(); await fs.rm(dir, { recursive: true, force: true }); }
}

test('projection carries only bibliographic fields and a fingerprint that follows them', () => {
  const paper = { id: '11111111-2222-4333-8444-555555555555', title: 'Deep Residual Learning', authors: 'Kaiming He and Jian Sun', year: 2016, journal: 'CVPR', doi: '10.1109/cvpr.2016.90', arxiv: '1512.03385', type: 'inproceedings', note: 'private note', privateTagsByOwner: { a: ['x'] }, rating: 5 };
  const projected = referenceProjection(paper);
  assert.deepEqual(Object.keys(projected).sort(), ['id', 'fingerprint', ...REFERENCE_FIELDS].sort());
  assert.equal(projected.year, '2016');
  assert.doesNotMatch(JSON.stringify(projected), /private note|rating/);
  assert.equal(referenceProjection({ ...paper, note: 'changed' }).fingerprint, projected.fingerprint, 'non-copied fields do not change it');
  assert.notEqual(referenceProjection({ ...paper, pages: '770--778' }).fingerprint, projected.fingerprint);
  assert.equal(writerLibraryAnswer({ action: 'papers', ids: ['not-an-id'] }, {}), null);
  assert.equal(writerLibraryAnswer({ action: 'delete' }, {}), null);
});

test('Writer searches and reads papers as an allowed account; others and outside callers are refused', async () => {
  await withServer(async ({ app, library }) => {
    const paper = await app.store.create({ title: 'Adaptive Tone Mapping', authors: 'Ines Halvorsen', year: '2026', doi: '10.1000/atmnight', type: 'article', journal: 'Fixture Journal', note: 'secret' });
    const editor = await app.settingsStore.createAccount({ username: 'writer-editor', role: 'editor', password: 'writer-editor-password' });
    const user = await app.settingsStore.createAccount({ username: 'reader', role: 'user', password: 'reader-password-1' });

    const found = await library({ accountId: editor.id, action: 'search', search: 'Tone' });
    assert.equal(found.status, 200);
    const papers = (await found.json()).data.papers;
    assert.equal(papers.length, 1);
    assert.equal(papers[0].id, paper.id);
    assert.equal(papers[0].doi, '10.1000/atmnight');
    assert.doesNotMatch(JSON.stringify(papers), /secret/);

    const byId = (await (await library({ accountId: 'admin', action: 'papers', ids: [paper.id, '00000000-0000-4000-8000-000000000000'] })).json()).data.papers;
    assert.equal(byId[paper.id].title, 'Adaptive Tone Mapping');
    assert.equal(byId['00000000-0000-4000-8000-000000000000'], null);

    assert.equal((await library({ accountId: user.id, action: 'search', search: '' })).status, 403, 'User role cannot use Writer');
    assert.equal((await library({ accountId: 'nobody', action: 'search' })).status, 403);
    assert.equal((await library({ accountId: editor.id, action: 'search' }, { Authorization: 'Bearer ' + 'a'.repeat(64) })).status, 401, 'wrong secret');
    assert.equal((await library({ accountId: editor.id, action: 'search' }, { 'CF-Connecting-IP': '203.0.113.9' })).status, 401, 'through the tunnel');
    assert.equal((await library({ accountId: editor.id, action: 'nope' })).status, 400);
  });
});

test('Writer reads only the signed-in account\'s own highlights and their state, never another account\'s', async () => {
  const { validateAnnotation } = await import('../src/reader-annotations.mjs');
  const { highlightVersion } = await import('../src/research-workspaces.mjs');
  await withServer(async ({ app, library }) => {
    const paper = await app.store.create({ title: 'Adaptive Tone Mapping', authors: 'Ines Halvorsen', year: '2026', type: 'article' });
    const editor = await app.settingsStore.createAccount({ username: 'quote-editor', role: 'editor', password: 'quote-editor-password' });
    const other = await app.settingsStore.createAccount({ username: 'quote-other', role: 'editor-pro', password: 'quote-other-password' });
    const stored = app.store.get(paper.id);
    stored.pdf = { storedName: 'e3.pdf', name: 'e3.pdf', size: 100, uploadedAt: '2026-11-08' };
    const make = (quote, extra = {}) => validateAnnotation({ source: 'pdf', fingerprint: 'c'.repeat(32), kind: 'highlight', page: 3, quote, comment: 'my own reading note', color: 'yellow', rects: [{ x: .1, y: .1, width: .5, height: .02 }], ...extra });
    const mine = make('Tone is mapped adaptively.'), theirs = make('OTHER_ACCOUNT_PASSAGE');
    const note = validateAnnotation({ source: 'pdf', fingerprint: 'c'.repeat(32), kind: 'note', page: 2, quote: '', comment: 'page note', color: 'yellow', rects: [] });
    stored.readerAnnotationsByOwner = { [editor.id]: [mine, note, { ...make('SLIDES_ONLY'), source: 'slides' }], [other.id]: [theirs] };

    const answer = (await (await library({ accountId: editor.id, action: 'highlights', paperId: paper.id })).json()).data;
    assert.deepEqual(answer.highlights.map((item) => item.quote), ['Tone is mapped adaptively.'], 'own PDF highlights only: no page notes, slides or other accounts');
    const [item] = answer.highlights;
    assert.deepEqual(Object.keys(item).sort(), ['color', 'comment', 'createdAt', 'fingerprint', 'id', 'page', 'quote', 'source', 'updatedAt', 'version'].sort());
    assert.equal(item.version, highlightVersion(mine));
    assert.equal(item.comment, 'my own reading note', 'the owner sees their own note; Writer inserts it only on request');

    const state = async (accountId, items) => (await (await library({ accountId, action: 'highlightState', items })).json()).data.states;
    assert.deepEqual(await state(editor.id, [{ paperId: paper.id, annotationId: mine.id, version: item.version }]), [{ paperId: paper.id, annotationId: mine.id, state: 'current' }]);
    assert.deepEqual((await state(other.id, [{ paperId: paper.id, annotationId: mine.id, version: item.version }]))[0].state, 'gone', 'another account cannot tell whether it exists');
    assert.deepEqual((await state(editor.id, [{ paperId: paper.id, annotationId: theirs.id, version: highlightVersion(theirs) }]))[0].state, 'gone');
    assert.deepEqual((await state(editor.id, [{ paperId: paper.id, annotationId: mine.id, version: 'f'.repeat(64) }]))[0].state, 'gone', 'a different version is not the same highlight');
    stored.readerAnnotationsByOwner[editor.id] = [note];
    assert.deepEqual((await state(editor.id, [{ paperId: paper.id, annotationId: mine.id, version: item.version }]))[0].state, 'gone', 'deleted');

    assert.equal((await library({ accountId: editor.id, action: 'highlights', paperId: 'x' })).status, 400);
    assert.equal((await library({ accountId: editor.id, action: 'highlightState', items: new Array(200).fill({ paperId: paper.id, annotationId: mine.id, version: item.version }) })).status, 200, 'a full batch fits the body limit');
    assert.equal((await library({ accountId: editor.id, action: 'highlightState', items: new Array(201).fill({ paperId: paper.id, annotationId: mine.id, version: item.version }) })).status, 400);
    const missing = (await (await library({ accountId: editor.id, action: 'highlights', paperId: '00000000-0000-4000-8000-000000000000' })).json()).data;
    assert.deepEqual(missing.highlights, []);
  });
});

test('Writer reads only the signed-in account\'s own research maps, their targets and target state', async () => {
  await withServer(async ({ app, library }) => {
    const editor = await app.settingsStore.createAccount({ username: 'map-editor', role: 'editor', password: 'map-editor-password' });
    const other = await app.settingsStore.createAccount({ username: 'map-other', role: 'editor-pro', password: 'map-other-password' });
    const as = (account) => ({ accountId: account.id, role: account.role, username: account.username, displayName: account.username });
    const node = crypto.randomUUID(), sub = crypto.randomUUID(), plain = crypto.randomUUID();
    const input = { question: 'When does tone mapping help?', subquestions: [{ id: sub, text: 'Under low light?' }], paperIds: [], answer: 'Explicit estimates help in low light.', nextSteps: 'Test on night scenes', findings: [],
      canvas: { version: 1, includeLegacy: true, nodes: [{ id: node, type: 'experiment', label: 'Pilot result', details: 'accuracy +1.2 points', interpretation: 'Promising' }, { id: plain, type: 'question', label: 'Other node', details: '', interpretation: '' }], edges: [] } };
    const saved = await app.research.save(null, input, as(editor));
    const theirs = await app.research.save(null, { ...input, question: 'OTHER_ACCOUNT_MAP' }, as(other));

    const maps = (await (await library({ accountId: editor.id, action: 'maps' })).json()).data.maps;
    assert.deepEqual(maps.map((item) => item.question), ['When does tone mapping help?'], 'own maps only');
    const map = (await (await library({ accountId: editor.id, action: 'map', mapId: saved.id })).json()).data.map;
    assert.equal(map.id, saved.id); assert.equal(map.revision, 1);
    const target = map.targets.find((item) => item.id === node);
    assert.deepEqual([target.type, target.label, target.text], ['experiment', 'Pilot result', 'accuracy +1.2 points\nPromising']);
    assert.ok(['question', 'answer', 'next', sub, node, plain].every((id) => map.targets.some((item) => item.id === id)));
    assert.match(target.version, /^[a-f0-9]{64}$/);
    assert.equal((await (await library({ accountId: editor.id, action: 'map', mapId: theirs.id })).json()).data.map, null, "another account's map is unavailable");

    const state = async (accountId, items) => (await (await library({ accountId, action: 'mapState', items })).json()).data.states;
    const ask = [{ mapId: saved.id, targetId: node, version: target.version }, { mapId: saved.id, targetId: plain, version: map.targets.find((item) => item.id === plain).version }];
    assert.deepEqual((await state(editor.id, ask)).map((item) => item.state), ['current', 'current']);
    assert.deepEqual((await state(other.id, ask)).map((item) => item.state), ['gone', 'gone'], 'others cannot tell the map exists');
    const changed = structuredClone(input); changed.revision = 1; changed.canvas.nodes[0].details = 'accuracy +0.4 points';
    await app.research.save(saved.id, changed, as(editor));
    const after = await state(editor.id, ask);
    assert.deepEqual(after.map((item) => item.state), ['outdated', 'current'], 'only the changed target is outdated');
    assert.equal(after[0].label, 'Pilot result'); assert.equal(after[0].text, 'accuracy +0.4 points\nPromising'); assert.match(after[0].version, /^[a-f0-9]{64}$/);
    const removed = structuredClone(changed); removed.revision = 2; removed.canvas.nodes = removed.canvas.nodes.slice(1);
    await app.research.save(saved.id, removed, as(editor));
    assert.equal((await state(editor.id, ask))[0].state, 'gone', 'deleted node');
    assert.equal((await library({ accountId: editor.id, action: 'map', mapId: 'x' })).status, 400);
    assert.equal((await library({ accountId: editor.id, action: 'mapState', items: [{ mapId: saved.id, targetId: '../x', version: target.version }] })).status, 400);
  });
});

test('reading notes keep original, personal and generated apart; only own notes; summary under the insight rule', async () => {
  const { readingNotesProjection } = await import('../src/writer-library.mjs');
  const { paperFingerprint } = await import('../src/pi-paper.mjs');
  const { validateAnnotation } = await import('../src/reader-annotations.mjs');
  await withServer(async ({ app, library }) => {
    const paper = await app.store.create({ title: 'Adaptive Tone Mapping', authors: 'A. Author', year: '2026', abstract: 'We map tone.\r\nThen enhance.' });
    paper.pdf = { storedName: 'p.pdf', name: 'p.pdf', size: 1, uploadedAt: '2026-11-08' };
    const editor = await app.settingsStore.createAccount({ username: 'notes-editor', role: 'editor', password: 'notes-editor-password' });
    const other = await app.settingsStore.createAccount({ username: 'notes-other', role: 'editor-pro', password: 'notes-other-password' });
    const mark = (extra) => validateAnnotation({ source: 'pdf', fingerprint: 'a'.repeat(32), color: 'yellow', ...extra });
    const note = mark({ kind: 'note', page: 3, quote: '', comment: 'My reading:\ntone first', rects: [] });
    const hl = mark({ kind: 'highlight', page: 5, quote: 'Tone fell.', comment: 'Compare with ours', rects: [{ x: .1, y: .1, width: .5, height: .02 }] });
    const bare = mark({ kind: 'highlight', page: 6, quote: 'No comment here.', comment: '', rects: [{ x: .1, y: .1, width: .5, height: .02 }] });
    paper.readerAnnotationsByOwner = { [editor.id]: [note, hl, bare], [other.id]: [mark({ kind: 'note', page: 1, quote: '', comment: 'OTHER_PRIVATE', rects: [] })] };
    app.paperAssistant.data.sessions ??= {};
    app.paperAssistant.data.sessions[paper.id] = { pi: { summary: { tldr: 'TLDR text', problem: ['P1'], method: ['M1'], equations: [{ latex: 'x' }], keywords: ['k'], fingerprint: paperFingerprint(paper), createdAt: '2026-11-08T00:00:00Z' } } };
    await app.store.persist();

    const read = async (accountId) => (await (await library({ accountId, action: 'notes', paperId: paper.id })).json()).data.notes;
    const mine = await read(editor.id);
    assert.equal(mine.abstract, 'We map tone.\nThen enhance.', 'line breaks normalized');
    assert.deepEqual(mine.personal.map((item) => [item.kind, item.page, item.comment]).sort(), [['highlight', 5, 'Compare with ours'], ['note', 3, 'My reading:\ntone first']]);
    assert.doesNotMatch(JSON.stringify(mine), /OTHER_PRIVATE|No comment here/, "another account's notes and comment-less highlights are not reading notes");
    assert.deepEqual(mine.summary, { status: 'current', createdAt: '2026-11-08T00:00:00Z', fields: { tldr: ['TLDR text'], problem: ['P1'], method: ['M1'] } }, 'only reading fields; no equations or keywords');
    paper.title = 'Changed title';
    assert.equal((await read(editor.id)).summary.status, 'outdated', 'a changed paper marks the summary outdated');
    assert.deepEqual((await read(other.id)).personal.map((item) => item.comment), ['OTHER_PRIVATE'], 'each account reads only its own notes');
    assert.equal((await library({ accountId: editor.id, action: 'notes', paperId: 'x' })).status, 400);
    assert.equal((await (await library({ accountId: editor.id, action: 'notes', paperId: crypto.randomUUID() })).json()).data.notes, null, 'unknown paper');
    assert.deepEqual(readingNotesProjection({ id: paper.id, title: 't' }, { insight: { status: 'restricted' } }).summary, { status: 'restricted' });
    assert.deepEqual(readingNotesProjection({ id: paper.id, title: 't' }, { insight: { status: 'missing' } }).summary, { status: 'missing' });
    assert.deepEqual(readingNotesProjection({ id: paper.id, title: 't' }, {}).summary, { status: 'restricted' });
  });
});

test('the map action returns the storyline: five sections of linkable points, deduplicated, a passage noted by its paper', () => {
  const id = (n) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
  const node = (n, type, label, y = n * 100) => ({ id: id(n), type, label, details: '', interpretation: '', position: { x: 0, y } });
  const finding = (n, paperId) => ({ id: id(n), subquestionId: '', position: 'supports', note: 'My reading', evidence: { paperId, field: 'abstract', index: 0, quote: 'Quoted words ' + n, source: { title: 'Source title ' + n } } });
  const map = { id: id(900), revision: 3, question: 'Do trees cool cities?', updatedAt: 'now', subquestions: [], paperIds: [id(50), id(51), id(52)], answer: 'Mostly yes.', nextSteps: '',
    findings: [finding(10, id(50))],
    canvas: { version: 1, includeLegacy: false, nodes: [node(1, 'claim', 'Trees help'), node(2, 'motivation', 'Cities heat up'), node(3, 'challenge', 'Hard to measure'), node(4, 'idea', 'Use satellites'), node(5, 'experiment', 'Wet vs dry'), node(6, 'note', 'scratch')],
      edges: [{ id: id(70), source: id(10), target: id(3), relation: 'shows' }, { id: id(71), source: id(10), target: id(1), relation: 'supports' }] } };
  const papers = { [id(50)]: { id: id(50), title: 'Drought and cooling' }, [id(51)]: { id: id(51), title: 'A loose library paper' } };
  const answer = (value) => writerLibraryAnswer({ action: 'map', mapId: map.id }, { list: () => [], get: (paperId) => papers[paperId] ?? null, getMap: () => value }).map;
  const { storyline, targets } = answer(map);
  assert.deepEqual(storyline.map((section) => [section.id, section.title]), [['introduction', 'Introduction'], ['related', 'Related work'], ['approach', 'Approach'], ['experiments', 'Experiments'], ['conclusion', 'Conclusion']]);
  assert.deepEqual(Object.fromEntries(storyline.map((section) => [section.id, section.points.map((point) => point.id)])),
    { introduction: [id(2), id(3), id(1)], related: [id(10)], approach: [id(4)], experiments: [id(5)], conclusion: ['answer'] },
    'papers and notes are not points; a passage under two points is listed once');
  assert.deepEqual(storyline[1].points, [{ id: id(10), note: 'Source title 10' }], 'a passage is noted by its paper, never its quote or my reading');
  assert.deepEqual(storyline[0].points.map((point) => point.note), ['', '', ''], 'other points have no note');
  // A passage kept from the owner's highlight names that highlight, so Writer can quote it with its citation.
  const highlighted = structuredClone(map), note = '33333333-2222-4333-8444-555555555555';
  Object.assign(highlighted.findings[0].evidence, { kind: 'highlight', field: 'highlights', source: { title: 'Source title 10', page: 4, annotationId: note } });
  assert.deepEqual(answer(highlighted).storyline[1].points, [{ id: id(10), note: 'Source title 10', quote: { paperId: id(50), annotationId: note, page: 4 } }]);
  const known = new Set(targets.map((target) => target.id));
  assert.ok(storyline.flatMap((section) => section.points).every((point) => known.has(point.id)), 'every point is a linkable target');
  // A passage without its own source title is named by the library paper; no map is still null.
  const bare = structuredClone(map); delete bare.findings[0].evidence.source;
  assert.equal(answer(bare).storyline[1].points[0].note, 'Drought and cooling');
  assert.equal(answer(null), null);
  // No 200 cap; 300 points at most (mapTargets already stops at 300 targets, and the free-canvas question is not a point).
  const many = { ...map, canvas: { version: 1, includeLegacy: false, nodes: Array.from({ length: 280 }, (_, n) => node(n + 100, 'claim', 'C' + n)), edges: [] }, findings: Array.from({ length: 70 }, (_, n) => finding(n + 500, id(50))) };
  const total = answer(many).storyline.reduce((sum, section) => sum + section.points.length, 0);
  assert.ok(total > 200 && total <= 300, 'points in all: ' + total);
  assert.equal(answer({ ...many, findings: [] }).storyline[0].points.length, 280, 'more than the 200 a new project starts with');
});
