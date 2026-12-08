// Storyline edits: every change the Storyline makes to a research map is decided here, as a pure function from a
// draft to a new draft and a sentence. Every result must pass the server's strict save check.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROMPTS, RELATIONS, LIST_TAG, MESSAGES, mapQuestionId, impliedTarget, isListEdge, isListEvidenceEdge,
  addPoint, editPoint, movePoint, changePrompt, deletePoint, deleteQuestion, evidenceUnder, fileEvidence, unfileEvidence, filingPoints, needsConfirm,
} from '../public/research-storyline-edit.js';
import { researchStoryline } from '../public/research-storyline.js';
import { normalizeResearchCanvas } from '../src/research-workspaces.mjs';

const id = (n) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
const counter = (start = 0x1000) => { let n = start; return () => id(n++); };
const node = (key, type, extra = {}) => ({ id: key, type, label: 'L-' + key.slice(-4), details: '', interpretation: '', origin: 'user', ...extra });
const finding = (key, paperId, extra = {}) => ({ id: key, subquestionId: '', position: 'supports', note: '', evidence: { paperId, field: 'abstract', index: 0, kind: 'abstract', quote: 'quote ' + key.slice(-4), version: 'v', state: 'current', source: { title: 'Paper ' + paperId.slice(-4) } }, ...extra });
const free = (over = {}, canvas = {}) => ({ question: 'Untitled research map', subquestions: [], findings: [], paperIds: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [], edges: [], ...canvas }, ...over });
const legacy = (over = {}) => ({ question: 'Do trees cool streets?', subquestions: [], findings: [], paperIds: [], answer: '', nextSteps: '', ...over });
const listId = (point) => point + '-' + LIST_TAG;

// Strict, as on save: throws on anything the server would refuse.
const strict = (draft) => normalizeResearchCanvas(draft.canvas, draft, true);
// Calls an edit, checks its input was left as it was, and checks every result that changed something saves.
function call(fn, input, ...args) {
  const before = structuredClone(input);
  const result = fn(input, ...args);
  assert.deepEqual(input, before, fn.name + ' must not change its input');
  if (result.changed) strict(result.draft);
  else { assert.equal(result.draft, input, 'a refused edit returns its input'); assert.equal(result.id, ''); }
  return result;
}
const edgesFrom = (draft, source) => draft.canvas.edges.filter((e) => e.source === source);
const group = (draft, section, groupId) => researchStoryline(draft).sections.find((s) => s.id === section).groups.find((g) => g.id === groupId);

const Q = id(1), C = id(2), CL = id(3), I1 = id(4), I2 = id(5), M = id(6), X = id(7), CL2 = id(8), N1 = id(9), N2 = id(10);
const withQ = (nodes = [], over = {}, canvas = {}) => free({ question: 'Shade map', ...over }, { nodes: [node(Q, 'question', { label: 'Why?', position: { x: 300, y: 0 } }), ...nodes], ...canvas });

test('the eight prompts come in storyline order, and the list writes fixed relation words', () => {
  assert.deepEqual(PROMPTS.map((p) => p.key), ['question', 'motivation', 'challenge', 'claim', 'idea', 'experiment', 'answer', 'next']);
  assert.deepEqual(PROMPTS.map((p) => p.text), ['What are you asking?', 'Why does it matter?', 'What is hard or missing?', 'What do you claim?', 'What is your idea?', 'How will you test it?', 'What is the answer so far?', 'What will you check next?']);
  assert.deepEqual(RELATIONS, { motivation: 'motivates', challenge: 'challenges', claim: 'answers', idea: 'addresses', experiment: 'tests', evidence: 'supports' });
  assert.equal(LIST_TAG, '11ed00000000');
  assert.equal(MESSAGES.blocked('A', 'B'), '“A” comes after “B” because they are connected on the map. Change that connection in the map view to reorder.');
  assert.equal(MESSAGES.keepQuestion, "The map's question can be changed but not deleted.");
});

test('on a free canvas the question prompt adds Question nodes; the first names an untitled map', () => {
  const uuid = counter();
  assert.equal(mapQuestionId(free()), '');
  const first = call(addPoint, free(), 'question', '  Why?  ', { uuid });
  assert.equal(first.changed, true);
  assert.equal(first.message, '');
  assert.equal(first.draft.canvas.nodes.length, 1);
  const { position, ...rest } = first.draft.canvas.nodes[0];
  assert.deepEqual(rest, { id: first.id, type: 'question', label: 'Why?', origin: 'user', details: '', interpretation: '' });
  assert.ok(Number.isFinite(position.x) && Number.isFinite(position.y));
  assert.equal(first.draft.question, 'Why?');
  assert.deepEqual(first.draft.canvas.edges, []);
  assert.equal(mapQuestionId(first.draft), first.id);
  const second = call(addPoint, first.draft, 'question', 'How?', { uuid });
  assert.deepEqual(second.draft.canvas.nodes.map((n) => [n.type, n.label]), [['question', 'Why?'], ['question', 'How?']]);
  assert.equal(second.draft.question, 'Why?');
  assert.equal(mapQuestionId(second.draft), first.id);
  assert.equal(call(addPoint, free({ question: 'My own title' }), 'question', 'Why?', { uuid }).draft.question, 'My own title');
});

test('on a map without a canvas the question prompt adds sub-questions, at most 12, and a first point adds a classic canvas', () => {
  const uuid = counter();
  assert.equal(mapQuestionId(legacy()), 'question');
  const sub = call(addPoint, legacy(), 'question', ' Under which trees? ', { uuid });
  assert.deepEqual(sub.draft.subquestions, [{ id: sub.id, text: 'Under which trees?' }]);
  assert.equal(sub.draft.canvas, undefined);
  const eleven = legacy({ subquestions: Array.from({ length: 11 }, (_, i) => ({ id: id(100 + i), text: 'Sub ' + i })) });
  assert.equal(call(addPoint, eleven, 'question', 'The twelfth', { uuid }).draft.subquestions.length, 12);
  const full = legacy({ subquestions: Array.from({ length: 12 }, (_, i) => ({ id: id(100 + i), text: 'Sub ' + i })) });
  const refused = call(addPoint, full, 'question', 'One more', { uuid });
  assert.equal(refused.changed, false);
  assert.equal(refused.message, MESSAGES.subquestionLimit);
  assert.equal(MESSAGES.subquestionLimit, 'A map can ask up to 12 sub-questions.');
  const motivation = call(addPoint, legacy(), 'motivation', 'Cities are heating', { uuid });
  assert.equal(motivation.draft.canvas.includeLegacy, true);
  assert.deepEqual(motivation.draft.canvas.edges, [{ id: listId(motivation.id), source: motivation.id, target: 'question', relation: 'motivates' }]);
});

test('motivation, challenge and claim connect to the map question', () => {
  for (const [key, relation] of [['motivation', 'motivates'], ['challenge', 'challenges'], ['claim', 'answers']]) {
    const r = call(addPoint, withQ(), key, 'A ' + key, { uuid: counter() });
    assert.deepEqual(r.draft.canvas.edges, [{ id: listId(r.id), source: r.id, target: Q, relation }], key);
    assert.equal(isListEdge(r.draft.canvas.edges[0], r.draft.canvas.nodes.find((n) => n.id === r.id)), true);
  }
});

test('an idea connects to the challenge it was added under, otherwise to the question', () => {
  const draft = withQ([node(C, 'challenge'), node(CL, 'claim')]);
  const under = call(addPoint, draft, 'idea', 'Plant trees', { under: C, uuid: counter() });
  assert.deepEqual(edgesFrom(under.draft, under.id), [{ id: listId(under.id), source: under.id, target: C, relation: 'addresses' }]);
  for (const choice of ['', CL, id(999)]) {
    const r = call(addPoint, draft, 'idea', 'Plant trees', { under: choice, uuid: counter() });
    assert.deepEqual(edgesFrom(r.draft, r.id), [{ id: listId(r.id), source: r.id, target: Q, relation: 'addresses' }], 'under ' + choice);
  }
});

test('an experiment tests what it was added under, otherwise the newest idea, else the newest claim, else nothing', () => {
  const draft = withQ([node(I1, 'idea'), node(CL, 'claim'), node(I2, 'idea'), node(CL2, 'claim')]);
  for (const [under, target] of [[CL, CL], [I1, I1], ['', I2], [Q, I2]]) {
    const r = call(addPoint, draft, 'experiment', 'Measure', { under, uuid: counter() });
    assert.deepEqual(edgesFrom(r.draft, r.id), [{ id: listId(r.id), source: r.id, target, relation: 'tests' }], 'under ' + under);
    assert.equal(r.draft.canvas.nodes.find((n) => n.id === r.id).experimentStatus, 'planned');
  }
  const claims = call(addPoint, withQ([node(CL, 'claim'), node(CL2, 'claim')]), 'experiment', 'Measure', { uuid: counter() });
  assert.deepEqual(edgesFrom(claims.draft, claims.id).map((e) => e.target), [CL2]);
  const none = call(addPoint, withQ(), 'experiment', 'Measure', { uuid: counter() });
  assert.deepEqual(none.draft.canvas.edges, []);
  assert.equal(impliedTarget(withQ(), 'experiment'), '');
});

test('question, answer and next get no connection; answer and next fill a classic map first', () => {
  for (const key of ['question', 'answer', 'next']) {
    const r = call(addPoint, withQ(), key, 'Text', { uuid: counter() });
    assert.deepEqual(r.draft.canvas.edges, [], key);
    assert.equal(r.draft.canvas.nodes.find((n) => n.id === r.id).type, key);
    assert.equal(r.draft.answer, '');
  }
  const answer = call(addPoint, legacy(), 'answer', ' Trees help ', { uuid: counter() });
  assert.equal(answer.id, 'answer');
  assert.equal(answer.draft.answer, 'Trees help');
  assert.equal(answer.draft.canvas, undefined);
  const next = call(addPoint, legacy(), 'next', 'Check dry years', { uuid: counter() });
  assert.equal(next.id, 'next');
  assert.equal(next.draft.nextSteps, 'Check dry years');
  const second = call(addPoint, answer.draft, 'answer', 'Also shade', { uuid: counter() });
  assert.equal(second.draft.answer, 'Trees help');
  assert.deepEqual(second.draft.canvas.nodes.map((n) => [n.type, n.label]), [['answer', 'Also shade']]);
  assert.equal(second.draft.canvas.includeLegacy, true);
});

test('without a question nothing connects to it; the first Question node then connects points that have no connection at all', () => {
  const lone = call(addPoint, free(), 'motivation', 'Cities are heating', { uuid: counter() });
  assert.deepEqual(lone.draft.canvas.edges, []);
  const hand = { id: id(500), source: M, target: CL, relation: 'relates to' };
  const draft = free({}, { nodes: [lone.draft.canvas.nodes[0], node(M, 'motivation'), node(CL, 'claim')], edges: [hand] });
  const r = call(addPoint, draft, 'question', 'Why?', { uuid: counter(0x2000) });
  assert.deepEqual(r.draft.canvas.edges, [hand, { id: listId(lone.id), source: lone.id, target: r.id, relation: 'motivates' }]);
});

test('a connection the author already has is not written twice', () => {
  const uuid = counter(0x3000), next = id(0x3000);
  const author = { id: id(501), source: next, target: Q, relation: 'motivates' };
  const r = call(addPoint, withQ([], {}, { edges: [author] }), 'motivation', 'Heat', { uuid });
  assert.equal(r.id, next);
  assert.deepEqual(r.draft.canvas.edges, [author]);
  // In practice: a challenge becomes an idea while the author already drew the idea's connection.
  const own = { id: id(502), source: X, target: Q, relation: 'addresses' };
  const changed = call(changePrompt, withQ([node(X, 'challenge')], {}, { edges: [{ id: listId(X), source: X, target: Q, relation: 'challenges' }, own] }), X, 'idea');
  assert.deepEqual(changed.draft.canvas.edges, [own]);
});

test('limits: the 61st point is refused; at 180 connections a point is added without its connection', () => {
  const fiftyNine = withQ(Array.from({ length: 58 }, (_, i) => node(id(200 + i), 'note')));
  const sixtieth = call(addPoint, fiftyNine, 'claim', 'The sixtieth', { uuid: counter() });
  assert.equal(sixtieth.changed, true);
  assert.equal(sixtieth.draft.canvas.nodes.length, 60);
  const sixty = withQ(Array.from({ length: 59 }, (_, i) => node(id(200 + i), 'note')));
  const refused = call(addPoint, sixty, 'claim', 'One more', { uuid: counter() });
  assert.equal(refused.changed, false);
  assert.equal(refused.message, 'This map has 60 points, the most it can hold. Delete one to add another.');
  assert.equal(MESSAGES.nodeLimit, refused.message);
  const edges = (n) => Array.from({ length: n }, (_, i) => ({ id: id(300 + i), source: N1, target: N2, relation: 'r' + i }));
  const at180 = call(addPoint, withQ([node(N1, 'note'), node(N2, 'note')], {}, { edges: edges(180) }), 'claim', 'Shade', { uuid: counter() });
  assert.equal(at180.changed, true);
  assert.equal(at180.draft.canvas.nodes.length, 4);
  assert.equal(at180.draft.canvas.edges.length, 180);
  assert.equal(at180.message, 'Added without its connection: this map already has 180 connections, the most it can hold.');
  assert.equal(MESSAGES.edgeLimitAdded, at180.message);
  const at179 = call(addPoint, withQ([node(N1, 'note'), node(N2, 'note')], {}, { edges: edges(179) }), 'claim', 'Shade', { uuid: counter() });
  assert.equal(at179.draft.canvas.edges.length, 180);
  assert.equal(at179.message, '');
});

test('a point needs text; an unchanged edit changes nothing', () => {
  for (const text of ['', '   ']) {
    const add = call(addPoint, withQ(), 'claim', text, { uuid: counter() });
    assert.equal(add.changed, false);
    assert.equal(add.message, '');
    const edit = call(editPoint, withQ(), Q, text);
    assert.equal(edit.changed, false);
    assert.equal(edit.message, 'A point needs some text. To remove it, choose Delete.');
  }
  assert.equal(MESSAGES.empty, 'A point needs some text. To remove it, choose Delete.');
  const same = call(editPoint, withQ(), Q, ' Why? ');
  assert.equal(same.changed, false);
  assert.equal(same.message, '');
});

test('an edit writes the label, the question, a sub-question, the answer or the next check', () => {
  const draft = withQ([], { question: 'Title', subquestions: [{ id: id(40), text: 'Sub' }], answer: 'A', nextSteps: 'N' }, { includeLegacy: true });
  const label = call(editPoint, draft, Q, 'x'.repeat(900));
  assert.equal(label.changed, true);
  assert.equal(label.id, Q);
  assert.equal(label.draft.canvas.nodes[0].label, 'x'.repeat(800));
  assert.equal(call(editPoint, draft, 'question', ' New title ').draft.question, 'New title');
  assert.equal(call(editPoint, draft, id(40), 'y'.repeat(600)).draft.subquestions[0].text, 'y'.repeat(500));
  assert.equal(call(editPoint, draft, 'answer', 'Trees help').draft.answer, 'Trees help');
  assert.equal(call(editPoint, draft, 'next', 'Check').draft.nextSteps, 'Check');
});

test('Move down swaps the places of two neighbouring claims and nothing else', () => {
  const A = id(60), B = id(61), D = id(62);
  const draft = withQ([node(A, 'claim', { label: 'A', position: { x: 300, y: 120 } }), node(B, 'claim', { label: 'B', position: { x: 300, y: 300 } }), node(D, 'claim', { label: 'D', position: { x: 300, y: 600 } })], {}, { layout: { [A]: { x: 300, y: 120 }, [D]: { x: 310, y: 640 }, [Q]: { x: 300, y: 0 } } });
  assert.deepEqual(group(draft, 'introduction', 'claims').items.map((i) => i.label), ['A', 'B', 'D']);
  const r = call(movePoint, draft, A, 1);
  assert.equal(r.changed, true);
  assert.equal(r.id, A);
  assert.deepEqual(group(r.draft, 'introduction', 'claims').items.map((i) => i.label), ['B', 'A', 'D']);
  const changed = (key) => JSON.stringify([draft.canvas.nodes.find((n) => n.id === key)?.position, draft.canvas.layout[key]]) !== JSON.stringify([r.draft.canvas.nodes.find((n) => n.id === key)?.position, r.draft.canvas.layout?.[key]]);
  assert.deepEqual([Q, A, B, D].filter(changed), [A, B]);
});

test('a connection inside a group blocks a move and says why; the first point cannot move up', () => {
  const A = id(60), B = id(61);
  const draft = withQ([node(B, 'claim', { label: 'B', position: { x: 300, y: 120 } }), node(A, 'claim', { label: 'A', position: { x: 300, y: 300 } })], {}, { edges: [{ id: id(600), source: B, target: A, relation: 'leads to' }] });
  const blocked = call(movePoint, draft, A, -1);
  assert.equal(blocked.changed, false);
  assert.equal(blocked.message, MESSAGES.blocked('A', 'B'));
  const top = call(movePoint, draft, B, -1);
  assert.equal(top.changed, false);
  assert.equal(top.message, '');
});

test('sub-questions move within their list', () => {
  const subs = [{ id: id(41), text: 'One' }, { id: id(42), text: 'Two' }, { id: id(43), text: 'Three' }];
  const r = call(movePoint, legacy({ subquestions: subs }), id(42), -1);
  assert.deepEqual(r.draft.subquestions.map((q) => q.text), ['Two', 'One', 'Three']);
  assert.equal(call(movePoint, legacy({ subquestions: subs }), id(43), 1).changed, false);
});

test('changing a challenge into an idea replaces only the connection the list made, and keeps its evidence', () => {
  const F1 = id(70), F2 = id(71), P1 = id(80);
  const hand = { id: id(601), source: X, target: CL, relation: 'relates to' };
  const renamed = { id: listId(X) + '-2', source: X, target: Q, relation: 'is hard for' };
  const filed = { id: F1 + '-' + X, source: F1, target: X, relation: 'supports' };
  const shown = { id: id(602), source: F2, target: X, relation: 'shows' };
  const draft = withQ([node(X, 'challenge'), node(CL, 'claim')], { findings: [finding(F1, P1), finding(F2, P1)], paperIds: [P1] }, { edges: [{ id: listId(X), source: X, target: Q, relation: 'challenges' }, hand, renamed, filed, shown] });
  assert.deepEqual(evidenceUnder(draft, X).map((i) => i.id), [F1, F2]);
  const r = call(changePrompt, draft, X, 'idea');
  assert.equal(r.changed, true);
  assert.equal(r.draft.canvas.nodes.find((n) => n.id === X).type, 'idea');
  assert.equal(r.draft.canvas.edges.some((e) => e.relation === 'challenges'), false);
  assert.deepEqual(r.draft.canvas.edges.filter((e) => e.relation === 'addresses'), [{ id: listId(X), source: X, target: Q, relation: 'addresses' }]);
  for (const kept of [hand, renamed, filed, shown]) assert.ok(r.draft.canvas.edges.some((e) => JSON.stringify(e) === JSON.stringify(kept)), kept.relation);
  assert.match(r.message, /2 passages .*now appear under Background/);
  assert.deepEqual(group(r.draft, 'related', 'background').items.map((i) => i.id), [F1, F2]);
});

test('a point made an experiment is planned; an experiment made something else loses its stage', () => {
  const draft = withQ([node(X, 'challenge'), node(CL, 'claim')], {}, { edges: [{ id: listId(X), source: X, target: Q, relation: 'challenges' }] });
  const experiment = call(changePrompt, draft, X, 'experiment');
  const point = experiment.draft.canvas.nodes.find((n) => n.id === X);
  assert.equal(point.experimentStatus, 'planned');
  assert.deepEqual(edgesFrom(experiment.draft, X), [{ id: listId(X), source: X, target: CL, relation: 'tests' }]);
  const claim = call(changePrompt, experiment.draft, X, 'claim');
  assert.equal(Object.hasOwn(claim.draft.canvas.nodes.find((n) => n.id === X), 'experimentStatus'), false);
  assert.deepEqual(edgesFrom(claim.draft, X), [{ id: listId(X), source: X, target: Q, relation: 'answers' }]);
  assert.equal(call(changePrompt, draft, X, 'challenge').changed, false);
  assert.equal(call(changePrompt, legacy(), 'question', 'claim').changed, false);
});

test('deleting a point removes it, its connections and its place', () => {
  const draft = withQ([node(X, 'challenge'), node(CL, 'claim')], {}, { edges: [{ id: listId(X), source: X, target: Q, relation: 'challenges' }, { id: id(603), source: CL, target: X, relation: 'meets' }, { id: id(604), source: CL, target: Q, relation: 'answers' }], layout: { [X]: { x: 1, y: 2 }, [Q]: { x: 3, y: 4 } } });
  const r = call(deletePoint, draft, X);
  assert.deepEqual(r.draft.canvas.nodes.map((n) => n.id), [Q, CL]);
  assert.deepEqual(r.draft.canvas.edges.map((e) => e.id), [id(604)]);
  assert.deepEqual(r.draft.canvas.layout, { [Q]: { x: 3, y: 4 } });
});

test('deleting a sub-question moves its evidence to the main question', () => {
  const S = id(45), F1 = id(70), P1 = id(80);
  const r = call(deletePoint, legacy({ subquestions: [{ id: S, text: 'Sub' }], findings: [finding(F1, P1, { subquestionId: S })], paperIds: [P1] }), S);
  assert.deepEqual(r.draft.subquestions, []);
  assert.equal(r.draft.findings[0].subquestionId, '');
});

test('deleting the answer or the next check clears it with its connections and place; the map question stays', () => {
  for (const [key, field] of [['answer', 'answer'], ['next', 'nextSteps']]) {
    const draft = withQ([], { [field]: 'Text' }, { edges: [{ id: id(605), source: key, target: Q, relation: 'sums up' }], layout: { [key]: { x: 5, y: 5 } } });
    assert.throws(() => strict({ ...draft, [field]: '' }), 'clearing the field alone would not save');
    const r = call(deletePoint, draft, key);
    assert.equal(r.draft[field], '');
    assert.deepEqual(r.draft.canvas.edges, []);
    assert.deepEqual(r.draft.canvas.layout, {});
  }
  const refused = call(deletePoint, legacy(), 'question');
  assert.equal(refused.changed, false);
  assert.equal(refused.message, MESSAGES.keepQuestion);
});

test('evidence is filed under a challenge or a claim with a supports connection', () => {
  const F1 = id(70), P1 = id(80), P2 = id(81);
  const draft = withQ([node(X, 'challenge'), node(I1, 'idea')], { findings: [finding(F1, P1)], paperIds: [P1, P2] });
  const passage = call(fileEvidence, draft, F1, X);
  assert.equal(passage.changed, true);
  assert.deepEqual(passage.draft.canvas.edges, [{ id: F1 + '-' + X, source: F1, target: X, relation: 'supports' }]);
  assert.equal(isListEvidenceEdge(passage.draft.canvas.edges[0]), true);
  assert.deepEqual(evidenceUnder(passage.draft, X).map((i) => i.id), [F1]);
  const paper = call(fileEvidence, draft, 'paper:' + P2, X);
  assert.deepEqual(paper.draft.canvas.edges, [{ id: P2 + '-' + X, source: 'paper:' + P2, target: X, relation: 'supports' }]);
  assert.deepEqual(evidenceUnder(paper.draft, X).map((i) => i.id), ['paper:' + P2]);
  assert.equal(call(fileEvidence, passage.draft, F1, X).changed, false);
  const idea = call(fileEvidence, draft, F1, I1);
  assert.equal(idea.message, 'Evidence can be filed under a challenge or a claim.');
  assert.equal(MESSAGES.notFileable, idea.message);
  const full = withQ([node(X, 'challenge'), node(N1, 'note'), node(N2, 'note')], { findings: [finding(F1, P1)], paperIds: [P1] }, { edges: Array.from({ length: 180 }, (_, i) => ({ id: id(300 + i), source: N1, target: N2, relation: 'r' + i })) });
  const limit = call(fileEvidence, full, F1, X);
  assert.equal(limit.message, 'This map already has 180 connections, the most it can hold. Remove one in the map view to file this here.');
  assert.equal(MESSAGES.edgeLimitFile, limit.message);
});

test('only evidence the list filed can be removed from a point in the list', () => {
  const F1 = id(70), F2 = id(71), P1 = id(80);
  const shown = { id: id(606), source: F2, target: X, relation: 'shows' };
  const draft = withQ([node(X, 'challenge')], { findings: [finding(F1, P1), finding(F2, P1)], paperIds: [P1] }, { edges: [{ id: F1 + '-' + X, source: F1, target: X, relation: 'supports' }, shown] });
  const removed = call(unfileEvidence, draft, F1, X);
  assert.equal(removed.changed, true);
  assert.deepEqual(removed.draft.canvas.edges, [shown]);
  const refused = call(unfileEvidence, draft, F2, X);
  assert.equal(refused.changed, false);
  assert.equal(refused.message, 'This is connected on the map. Remove that connection in the map view.');
  assert.equal(MESSAGES.connectedOnMap, refused.message);
  assert.equal(isListEvidenceEdge(shown), false);
});

test('a passage that came with a paper the list filed is removed with that paper, and the author is told', () => {
  const F1 = id(70), F2 = id(71), P1 = id(80);
  const viaPaper = { id: P1 + '-' + X, source: 'paper:' + P1, target: X, relation: 'supports' };
  const draft = withQ([node(X, 'challenge')], { findings: [finding(F1, P1), finding(F2, P1)], paperIds: [P1] }, { edges: [viaPaper] });
  assert.deepEqual(evidenceUnder(draft, X).map((i) => i.id), [F1, F2], 'the paper brings its passages under the point');
  const removed = call(unfileEvidence, draft, F1, X);
  assert.equal(removed.changed, true);
  assert.deepEqual(removed.draft.canvas.edges, []);
  assert.deepEqual(evidenceUnder(removed.draft, X), []);
  assert.equal(removed.message, 'This passage was filed here with its paper, so the paper and its 2 passages left this point.');
  assert.equal(MESSAGES.filedWithPaper(2), removed.message);
  assert.equal(MESSAGES.filedWithPaper(1), 'This passage was filed here with its paper, so the paper left this point with it.');
  // Its own list connection and the paper's both go.
  const both = withQ([node(X, 'challenge')], { findings: [finding(F1, P1)], paperIds: [P1] }, { edges: [viaPaper, { id: F1 + '-' + X, source: F1, target: X, relation: 'supports' }] });
  const gone = call(unfileEvidence, both, F1, X);
  assert.deepEqual(gone.draft.canvas.edges, []);
  assert.equal(gone.message, MESSAGES.filedWithPaper(1));
  // A hand connection still holds it there: nothing changes, and the author is told where to change it.
  const hand = { id: id(607), source: F1, target: X, relation: 'shows' };
  const held = withQ([node(X, 'challenge')], { findings: [finding(F1, P1)], paperIds: [P1] }, { edges: [viaPaper, hand] });
  const refused = call(unfileEvidence, held, F1, X);
  assert.equal(refused.changed, false);
  assert.equal(refused.message, MESSAGES.connectedOnMap);
  // A paper connected by hand is the author's.
  const byHand = withQ([node(X, 'challenge')], { findings: [finding(F1, P1)], paperIds: [P1] }, { edges: [{ id: id(608), source: 'paper:' + P1, target: X, relation: 'supports' }] });
  assert.equal(call(unfileEvidence, byHand, F1, X).message, MESSAGES.connectedOnMap);
});

test('evidence can be filed under challenges, then claims, in storyline order', () => {
  const C2 = id(90);
  const draft = withQ([node(CL, 'claim', { label: 'Claim', position: { x: 0, y: 0 } }), node(C2, 'challenge', { label: 'Second', position: { x: 0, y: 400 } }), node(C, 'challenge', { label: 'First', position: { x: 0, y: 100 } }), node(I1, 'idea')]);
  const before = structuredClone(draft);
  assert.deepEqual(filingPoints(draft), [{ id: C, type: 'challenge', label: 'First' }, { id: C2, type: 'challenge', label: 'Second' }, { id: CL, type: 'claim', label: 'Claim' }]);
  assert.deepEqual(draft, before);
});

// --- The editable Storyline: prompts with their rows ---
import { researchPrompts } from '../public/research-storyline-edit.js';
const prompts = (story) => story.sections.flatMap((s) => s.prompts);
const promptOf = (story, key) => prompts(story).find((p) => p.key === key);

test('an empty free map shows the eight prompts, each ready to add to, with an example', () => {
  const draft = free(), before = structuredClone(draft);
  const story = researchPrompts(draft, researchStoryline(draft));
  assert.deepEqual(story.sections.map((s) => [s.id, s.title, s.prompts.map((p) => p.key)]), [
    ['introduction', 'Introduction', ['question', 'motivation', 'challenge', 'claim']], ['related', 'Related work', []], ['approach', 'Approach', ['idea']],
    ['experiments', 'Experiments', ['experiment']], ['conclusion', 'Conclusion', ['answer', 'next']],
  ]);
  assert.deepEqual(prompts(story).map((p) => p.text), PROMPTS.map((p) => p.text));
  for (const p of prompts(story)) {
    assert.deepEqual(p.rows, [], p.key);
    assert.deepEqual(p.add, { allowed: true, reason: '' }, p.key);
  }
  assert.equal(promptOf(story, 'motivation').example, 'for example: Cities are heating up faster than their buildings were designed for');
  assert.deepEqual(story.notes, []);
  assert.deepEqual(draft, before);
});

test('at the limits the add lines say why they are closed', () => {
  const sixty = withQ(Array.from({ length: 59 }, (_, i) => node(id(200 + i), 'note')));
  for (const p of prompts(researchPrompts(sixty, researchStoryline(sixty)))) assert.deepEqual(p.add, { allowed: false, reason: MESSAGES.nodeLimit }, p.key);
  const full = legacy({ subquestions: Array.from({ length: 12 }, (_, i) => ({ id: id(100 + i), text: 'Sub ' + i })) });
  const story = researchPrompts(full, researchStoryline(full));
  assert.deepEqual(promptOf(story, 'question').add, { allowed: false, reason: MESSAGES.subquestionLimit });
  assert.deepEqual(promptOf(story, 'claim').add, { allowed: true, reason: '' });
  // A classic map with an empty answer still takes one at its limit, since that fills the map's own answer.
  const classic = legacy({ canvas: { version: 1, includeLegacy: true, nodes: Array.from({ length: 60 }, (_, i) => node(id(200 + i), 'note')), edges: [] } });
  const limited = researchPrompts(classic, researchStoryline(classic));
  assert.deepEqual(promptOf(limited, 'answer').add, { allowed: true, reason: '' });
  assert.deepEqual(promptOf(limited, 'claim').add, { allowed: false, reason: MESSAGES.nodeLimit });
});

test('rows keep the storyline order and IDs, and say what can be done with them', () => {
  const F1 = id(70), P1 = id(80), S1 = id(91), T1 = id(92);
  const draft = withQ([
    node(CL2, 'claim', { label: 'Second', position: { x: 300, y: 500 } }), node(CL, 'claim', { label: 'First', position: { x: 300, y: 100 } }),
    node(C, 'challenge'), node(I1, 'idea'), node(X, 'experiment', { experimentStatus: 'planned' }), node(S1, 'statement'), node(T1, 'note'),
  ], { findings: [finding(F1, P1)], paperIds: [P1], subquestions: [{ id: id(40), text: 'Sub' }], answer: 'So far', nextSteps: 'Then' }, { includeLegacy: true, edges: [{ id: F1 + '-' + C, source: F1, target: C, relation: 'supports' }] });
  const storyline = researchStoryline(draft), before = structuredClone([draft, storyline]);
  const story = researchPrompts(draft, storyline);
  assert.deepEqual(before, [draft, storyline]);
  assert.deepEqual(promptOf(story, 'claim').rows.map((r) => r.id), [CL, CL2]);
  assert.deepEqual(promptOf(story, 'question').rows.map((r) => r.id), ['question', id(40), Q]);
  for (const key of ['question', 'claim', 'challenge', 'idea', 'experiment', 'answer', 'next']) {
    const group = researchStoryline(draft).sections.flatMap((s) => s.groups).find((g) => g.items.some((i) => promptOf(story, key).rows[0]?.id === i.id));
    assert.deepEqual(promptOf(story, key).rows.map(({ editable, movable, moveTo, evidence, lines, ...item }) => item), group.items, key);
  }
  const row = (key, rowId) => promptOf(story, key).rows.find((r) => r.id === rowId);
  for (const [key, rowId] of [['question', 'question'], ['answer', 'answer'], ['next', 'next']]) {
    assert.deepEqual(row(key, rowId).moveTo, [], rowId);
    assert.equal(row(key, rowId).movable, false, rowId);
    assert.equal(row(key, rowId).editable, true, rowId);
  }
  assert.deepEqual(row('question', id(40)).moveTo, []);
  assert.equal(row('question', id(40)).movable, true);
  assert.deepEqual(row('claim', CL).moveTo, PROMPTS.map((p) => p.key).filter((k) => k !== 'claim'));
  assert.deepEqual(row('challenge', C).evidence, evidenceUnder(draft, C));
  assert.deepEqual(row('challenge', C).evidence.map((i) => i.id), [F1]);
  assert.deepEqual(row('claim', CL).evidence, []);
  assert.deepEqual(row('challenge', C).lines, ['idea', 'evidence']);
  assert.deepEqual(row('claim', CL).lines, ['test', 'evidence']);
  assert.deepEqual(row('idea', I1).lines, ['test']);
  assert.deepEqual(row('experiment', X).lines, []);
  const approach = story.sections.find((s) => s.id === 'approach');
  assert.deepEqual(approach.groups.map((g) => [g.id, g.items.map((r) => [r.id, r.editable, r.moveTo.length])]), [['statements', [[S1, true, 8]]]]);
  assert.deepEqual(story.notes.map((r) => [r.id, r.editable, r.moveTo.length]), [[T1, true, 8]]);
  assert.deepEqual(story.sections.find((s) => s.id === 'related').groups, storyline.sections[1].groups);
});

// --- Add evidence under a challenge or a claim: what the search offers ---
import { evidenceChoices } from '../public/research-storyline-edit.js';
const P1 = id(80), P2 = id(81), P3 = id(82), F1 = id(70), F2 = id(71);
const context = (paperId, title, fields, extra = {}) => ({
  id: paperId, title, fields, versions: Object.fromEntries(Object.keys(fields).map((f) => [f, 'v-' + f])), status: 'current',
  source: { title, authors: 'A', year: '2024' }, insightSource: { title, model: 'pi-model' }, fieldSources: { highlights: (fields.highlights || []).map((_, i) => ({ title, page: i + 1 })) }, ...extra,
});
const library = () => [
  context(P1, 'Drought and cooling', { abstract: ['Drought reduces the observed cooling effect.'], method: ['We measured drought stress on street trees.', 'Sensors on poles.'], highlights: ['Cooling falls in dry weeks.'] }),
  context(P2, 'Street trees', { abstract: ['Trees shade streets.'] }),
];
const evidenceMap = () => withQ([node(X, 'challenge'), node(CL, 'claim')], {
  paperIds: [P1, P2],
  findings: [
    { ...finding(F1, P1), evidence: { ...finding(F1, P1).evidence, quote: 'Drought reduces the observed cooling effect.', version: 'v-abstract', source: { title: 'Drought and cooling' } } },
    { ...finding(F2, P2), note: 'Relevant in a drought too', evidence: { ...finding(F2, P2).evidence, quote: 'Trees shade streets.', version: 'old', source: { title: 'Street trees' } } },
  ],
});

test('evidence choices: passages, then excerpts not yet kept, then the map papers, each matching every query word', () => {
  const draft = evidenceMap(), papers = library(), before = structuredClone([draft, papers]);
  const choices = evidenceChoices(draft, papers, X, 'drought');
  assert.deepEqual(before, [draft, papers]);
  // The paper's title counts, so every excerpt of "Drought and cooling" matches; its kept abstract (F1) is not offered again.
  assert.deepEqual(choices.map((c) => [c.kind, c.key]), [['passage', F1], ['passage', F2], ['excerpt', `${P1}/method/0`], ['excerpt', `${P1}/method/1`], ['excerpt', `${P1}/highlights/0`], ['paper', 'paper:' + P1]]);
  assert.deepEqual(choices[0], { kind: 'passage', key: F1, title: 'Drought and cooling', text: 'Drought reduces the observed cooling effect.' });
  assert.deepEqual(choices.at(-1), { kind: 'paper', key: 'paper:' + P1, title: 'Drought and cooling', text: '' });
  assert.deepEqual(evidenceChoices(draft, papers, X, 'DROUGHT  street').map((c) => c.key), [F2, `${P1}/method/0`]);
  assert.deepEqual(evidenceChoices(draft, papers, X, 'drought nowhere'), []);
});

test('evidence choices leave out what is already under the point and excerpts already kept', () => {
  const draft = evidenceMap();
  draft.canvas.edges.push({ id: F1 + '-' + X, source: F1, target: X, relation: 'supports' }, { id: id(700), source: 'paper:' + P2, target: X, relation: 'shows' });
  const keys = evidenceChoices(draft, library(), X, '').map((c) => c.key);
  assert.equal(keys.includes(F1), false, 'filed here already');
  assert.equal(keys.includes(`${P1}/abstract/0`), false, 'kept as F1, same version');
  assert.equal(keys.includes(`${P2}/abstract/0`), true, 'kept as F2 at another version: offered again');
  assert.equal(evidenceChoices(draft, library(), CL, '').some((c) => c.key === F1), true, 'another point can still have it');
});

test('evidence choices: at most 8, and an excerpt carries the evidence the paper panel would keep', () => {
  const papers = [context(P1, 'Many', { abstract: ['A'], method: Array.from({ length: 12 }, (_, i) => 'Line ' + i), highlights: ['H'] })];
  const draft = withQ([node(X, 'challenge')], { paperIds: [P1] });
  const choices = evidenceChoices(draft, papers, X);
  assert.equal(choices.length, 8);
  assert.deepEqual(choices.slice(0, 3).map((c) => c.key), [`${P1}/abstract/0`, `${P1}/method/0`, `${P1}/method/1`]);
  assert.deepEqual(choices[0].evidence, { paperId: P1, field: 'abstract', index: 0, quote: 'A', version: 'v-abstract', kind: 'abstract', source: papers[0].source, state: 'current' });
  assert.deepEqual(choices[1].evidence, { paperId: P1, field: 'method', index: 0, quote: 'Line 0', version: 'v-method', kind: 'insight', source: papers[0].insightSource, state: 'current' });
  const highlight = evidenceChoices(draft, papers, X, 'h').find((c) => c.key === `${P1}/highlights/0`);
  assert.deepEqual(highlight.evidence, { paperId: P1, field: 'highlights', index: 0, quote: 'H', version: 'v-highlights', kind: 'highlight', source: papers[0].fieldSources.highlights[0], state: 'current' });
  assert.equal(highlight.kind, 'excerpt');
  assert.equal(highlight.text, 'H');
});

test('evidence choices leave out insight excerpts that are restricted or outdated', () => {
  const draft = withQ([node(X, 'challenge')], { paperIds: [P1, P3] });
  const papers = [
    context(P1, 'Old insight', { abstract: ['Abstract one'], method: ['Old method'], highlights: ['My highlight'] }, { status: 'outdated' }),
    context(P3, 'No access', { abstract: ['Abstract three'], method: ['Hidden method'] }, { status: 'restricted' }),
  ];
  const keys = evidenceChoices(draft, papers, X).map((c) => c.key);
  assert.deepEqual(keys, [`${P1}/abstract/0`, `${P1}/highlights/0`, `${P3}/abstract/0`, 'paper:' + P1, 'paper:' + P3]);
});

// --- Review pass ---
const classicMap = (nodes = [], over = {}, canvas = {}) => legacy({ canvas: { version: 1, includeLegacy: true, nodes, edges: [], ...canvas }, ...over });

test('on a classic map, clearing the answer or the next check keeps every hand-drawn connection and saved place', () => {
  for (const [key, field] of [['answer', 'answer'], ['next', 'nextSteps']]) {
    const hand = { id: id(700), source: CL, target: key, relation: 'leads to' };
    const draft = classicMap([node(CL, 'claim')], { [field]: 'x'.repeat(4000) }, { edges: [hand], layout: { [key]: { x: 900, y: 40 } } });
    const r = call(deletePoint, draft, key);
    assert.equal(r.changed, true);
    assert.equal(r.draft[field], '');
    assert.deepEqual(r.draft.canvas.edges, [hand], key + ': the hand-drawn connection stays, the node is still on the map');
    assert.deepEqual(r.draft.canvas.layout, { [key]: { x: 900, y: 40 } }, key + ': its place stays');
  }
});

test('adding an idea or a claim connects only that point; earlier unconnected experiments stay as they are', () => {
  const E1 = id(710), E2 = id(711);
  const draft = classicMap([node(E1, 'experiment', { origin: 'pi', experimentStatus: 'recorded' }), node(E2, 'experiment', { experimentStatus: 'planned' })]);
  for (const key of ['idea', 'claim']) {
    const r = call(addPoint, draft, key, 'Unrelated', { uuid: counter(0x3000) });
    assert.deepEqual(r.draft.canvas.edges, [{ id: listId(r.id), source: r.id, target: 'question', relation: RELATIONS[key] }], key);
  }
  const freeDraft = withQ([node(E1, 'experiment', { experimentStatus: 'planned' })]);
  const r = call(addPoint, freeDraft, 'idea', 'Unrelated', { uuid: counter(0x3100) });
  assert.deepEqual(r.draft.canvas.edges, [{ id: listId(r.id), source: r.id, target: Q, relation: 'addresses' }], 'free map: no backfill either');
});

test('a point next to the map’s own question or answer row is refused a move with a reason, and nothing throws', () => {
  const A = id(720), Qn = id(721);
  const answers = classicMap([node(A, 'answer', { position: { x: 1200, y: 300 } })], { answer: 'My answer' });
  assert.deepEqual(researchStoryline(answers).sections.find((s) => s.id === 'conclusion').groups.find((g) => g.id === 'answer').items.map((i) => i.id), ['answer', A]);
  const up = call(movePoint, answers, A, -1);
  assert.equal(up.changed, false);
  assert.equal(up.message, MESSAGES.mapLevelFirst);
  const questions = classicMap([node(Qn, 'question', { origin: 'pi' })]);
  const q = call(movePoint, questions, Qn, -1);
  assert.equal(q.changed, false);
  assert.equal(q.message, MESSAGES.mapLevelFirst);
});

test('the list asks before deleting a point with evidence, details, a Writer link or a hand-drawn connection, or the answer', () => {
  const P1 = id(730), F1 = id(731), S = id(732), I = id(733), B = id(734);
  const own = (point, target, relation) => ({ id: listId(point), source: point, target, relation });
  const draft = withQ([node(X, 'claim'), node(CL, 'claim', { details: 'Long notes' }), node(C, 'challenge'), node(I, 'idea'), node(B, 'claim')], { paperIds: [P1], findings: [finding(F1, P1)], answer: 'Trees help', nextSteps: '' }, { edges: [
    own(X, Q, 'answers'), own(CL, Q, 'answers'), own(C, Q, 'challenges'), { id: id(735), source: F1, target: C, relation: 'shows' },
    own(I, Q, 'addresses'), { id: id(736), source: I, target: B, relation: 'relates to' },
  ] });
  assert.equal(needsConfirm(draft, X), false, 'a bare point with only its own list connection deletes at once');
  assert.equal(needsConfirm(draft, X, { writer: null }), true, 'a possible Writer link asks');
  assert.equal(needsConfirm(draft, X, { writer: true }), true);
  assert.equal(needsConfirm(draft, CL), true, 'details ask');
  assert.equal(needsConfirm(draft, C), true, 'filed evidence asks');
  assert.equal(needsConfirm(draft, I), true, 'a hand-drawn connection from it asks');
  assert.equal(needsConfirm(draft, B), true, 'a hand-drawn connection to it asks');
  assert.equal(needsConfirm(draft, Q), true, 'other points connect to it, so deleting it removes their connections');
  assert.equal(needsConfirm(draft, 'answer'), true, 'the working answer with text asks');
  assert.equal(needsConfirm(legacy({ nextSteps: 'Check dry years' }), 'next'), true);
  const subs = legacy({ subquestions: [{ id: S, text: 'Sub' }, { id: id(737), text: 'Bare' }], paperIds: [P1], findings: [finding(F1, P1, { subquestionId: S })] });
  assert.equal(needsConfirm(subs, S), true, 'a sub-question with evidence asks');
  assert.equal(needsConfirm(subs, id(737)), false);
  const before = structuredClone(draft);
  needsConfirm(draft, CL);
  assert.deepEqual(draft, before);
});

test('the delete confirmation says the connections go too only when the delete removes some', () => {
  for (const [key, field, words] of [['answer', 'answer', 'working answer'], ['next', 'nextSteps', 'next check']]) {
    const edge = { id: id(800), source: key, target: Q, relation: 'sums up' };
    // Connected on a free map: the delete removes the connection (deletePoint prunes it), and the question says so.
    const connected = withQ([], { [field]: '  Trees   help ' }, { edges: [edge] });
    assert.deepEqual(call(deletePoint, connected, key).draft.canvas.edges, []);
    assert.equal(deleteQuestion(connected, key), `Delete the ${words} “Trees help”? Its text and its connections on the map are removed.`);
    // Nothing connected, no map yet, or a classic map (its connections stay): only the text goes.
    assert.equal(deleteQuestion(withQ([], { [field]: 'Trees help' }), key), `Delete the ${words} “Trees help”? Its text is removed.`);
    assert.equal(deleteQuestion(legacy({ [field]: 'Trees help' }), key), `Delete the ${words} “Trees help”? Its text is removed.`);
    const classic = classicMap([node(CL, 'claim')], { [field]: 'Trees help' }, { edges: [{ id: id(801), source: CL, target: key, relation: 'leads to' }] });
    assert.equal(call(deletePoint, classic, key).draft.canvas.edges.length, 1);
    assert.equal(deleteQuestion(classic, key), `Delete the ${words} “Trees help”? Its text is removed.`);
  }
  // A long text is cut at 80 characters; any other point names its label, and its connections.
  assert.equal(deleteQuestion(legacy({ answer: 'a'.repeat(100) }), 'answer'), `Delete the working answer “${'a'.repeat(80)}…”? Its text is removed.`);
  assert.equal(deleteQuestion(withQ([node(CL, 'claim', { label: 'Claim alpha' })]), CL, { label: 'Claim alpha' }), 'Delete “Claim alpha”? Its connections are removed too.');
  assert.equal(deleteQuestion(withQ(), CL), 'Delete “this point”? Its connections are removed too.');
});
