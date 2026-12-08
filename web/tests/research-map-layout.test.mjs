import test from 'node:test';
import assert from 'node:assert/strict';
import { researchMapLayout } from '../public/research-map-layout.js';
test('One-click layout respects directed relationships with separate branches and source provenance', () => {
  const model = {
    nodes: [
      'experiment',
      'question',
      'claim',
      'paper',
      'statement',
      'isolated',
    ].map((id) => ({ id })),
    edges: [
      { source: 'experiment', target: 'question' },
      { source: 'question', target: 'claim' },
      { source: 'claim', target: 'paper' },
      { source: 'question', target: 'statement' },
      { source: 'paper', target: 'question', kind: 'citation' },
    ],
  };
  const before = JSON.stringify(model),
    layout = researchMapLayout(model);
  assert.ok(layout.question.x > layout.experiment.x);
  assert.ok(layout.claim.x > layout.question.x);
  assert.ok(layout.paper.x > layout.claim.x);
  assert.notEqual(layout.statement.y, layout.claim.y);
  for (const [id, p] of Object.entries(layout))
    for (const [other, q] of Object.entries(layout))
      if (id !== other)
        assert.ok(
          Math.abs(p.x - q.x) >= 220 || Math.abs(p.y - q.y) >= 105,
          'Nodes must have room to read',
        );
  assert.equal(JSON.stringify(model), before);
  assert.deepEqual(researchMapLayout(model), layout);
});
test('Cycles, shared dependencies and disconnected nodes each receive one finite position', () => {
  const model = {
    nodes: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id })),
    edges: [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'a' },
      { source: 'c', target: 'b' },
      { source: 'c', target: 'd' },
      { source: 'a', target: 'd' },
      { source: 'd', target: 'missing' },
    ],
  };
  const layout = researchMapLayout(model);
  assert.equal(Object.keys(layout).length, 5);
  for (const p of Object.values(layout))
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  assert.deepEqual(researchMapLayout({ nodes: [], edges: [] }), {});
});

// --- Storyline-order placement for points added from the list, and Tidy up ---
import { STORY_COLUMNS, placePoint, storylineLayout, isHandPlaced } from '../public/research-map-layout.js';
import { researchMapModel } from '../public/research-map-model.js';
import { researchStoryline } from '../public/research-storyline.js';
import { addPoint } from '../public/research-storyline-edit.js';

const hex = (n) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
const point = (n, type, extra = {}) => ({ id: hex(n), type, label: type + ' ' + n, details: '', interpretation: '', origin: 'user', ...extra });
const passage = (n, paperId) => ({ id: hex(n), subquestionId: '', position: 'supports', note: '', evidence: { paperId, field: 'abstract', index: 0, kind: 'abstract', quote: 'Quote ' + n, version: 'v', state: 'current', source: { title: 'Paper' } } });
const freeMap = (nodes = [], canvas = {}, over = {}) => ({ question: 'Map', subquestions: [], findings: [], paperIds: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes, edges: [], ...canvas }, ...over });
const apart = (p, q) => Math.abs(p.x - q.x) >= 220 || Math.abs(p.y - q.y) >= 105;

test('a new point goes in its storyline column', () => {
  assert.deepEqual(STORY_COLUMNS, { motivation: 0, challenge: 0, question: 1, subquestion: 1, claim: 1, idea: 2, statement: 2, experiment: 3, answer: 4, next: 4, note: 5 });
  for (const type of Object.keys(STORY_COLUMNS)) assert.equal(placePoint(freeMap(), type).x, STORY_COLUMNS[type] * 300, type);
});

test('a new point goes below every point of its type', () => {
  assert.equal(placePoint(freeMap(), 'claim').y, 0);
  const draft = freeMap([point(1, 'claim', { position: { x: 300, y: 50 } }), point(2, 'claim', { position: { x: 900, y: 400 } }), point(3, 'claim', { position: { x: 300, y: 0 } }), point(4, 'idea', { position: { x: 600, y: 2000 } })], { layout: { [hex(3)]: { x: 300, y: 700 } } });
  const at = placePoint(draft, 'claim');
  assert.ok(at.y >= 700 + 120, JSON.stringify(at));
  assert.equal(at.x, 300);
});

test('a new point keeps clear of every stored and shown position', () => {
  const draft = freeMap([point(1, 'claim', { position: { x: 300, y: 0 } }), point(2, 'question', { position: { x: 320, y: 235 } })], { layout: { ['paper:' + hex(9)]: { x: 280, y: 350 } } });
  const occupied = [{ id: 'source:x', position: { x: 300, y: 120 } }, { id: 'papers', position: { x: 300, y: 465 } }];
  const at = placePoint(draft, 'claim', occupied);
  for (const p of [{ x: 300, y: 0 }, { x: 320, y: 235 }, { x: 280, y: 350 }, ...occupied.map((o) => o.position)]) assert.ok(apart(at, p), JSON.stringify([at, p]));
  // The same step as the map's own insertion: 120 below, then 115 at a time.
  assert.equal(at.y, 120 + 115 * 4);
});

test('placing a point changes nothing', () => {
  const draft = freeMap([point(1, 'claim', { position: { x: 300, y: 0 } })], { layout: { [hex(1)]: { x: 300, y: 10 } } });
  const occupied = [{ id: hex(1), position: { x: 300, y: 10 } }];
  const before = structuredClone([draft, occupied]);
  placePoint(draft, 'claim', occupied);
  assert.deepEqual([draft, occupied], before);
});

test('a claim added from the list comes last among the claims and moves no other point', () => {
  const draft = freeMap([point(1, 'question', { position: { x: 300, y: 0 } }), point(2, 'claim', { position: { x: 300, y: 500 } }), point(3, 'claim', { position: { x: 900, y: 120 } }), point(4, 'idea')], { layout: { [hex(2)]: { x: 300, y: 500 }, [hex(3)]: { x: 300, y: 900 } } });
  const result = addPoint(draft, 'claim', 'Shade lowers night temperature', { occupied: [{ id: hex(4), position: { x: 600, y: 0 } }] });
  const claims = researchStoryline(result.draft).sections[0].groups.find((g) => g.id === 'claims').items.map((i) => i.id);
  assert.equal(claims.at(-1), result.id);
  assert.equal(claims.length, 3);
  for (const n of draft.canvas.nodes) assert.deepEqual(result.draft.canvas.nodes.find((m) => m.id === n.id), n);
  assert.deepEqual(result.draft.canvas.layout, draft.canvas.layout);
});

function fullMap() {
  const P1 = hex(80), P2 = hex(81), F1 = hex(70), F2 = hex(71), F3 = hex(72);
  const nodes = [
    point(1, 'next'), point(2, 'answer'), point(3, 'experiment', { experimentStatus: 'planned' }), point(4, 'statement'), point(5, 'idea', { position: { x: 0, y: 900 } }), point(6, 'idea', { position: { x: 0, y: 100 } }),
    point(7, 'claim'), point(8, 'question'), point(9, 'challenge', { position: { x: 50, y: 300 } }), point(10, 'challenge', { position: { x: 50, y: 0 } }), point(11, 'motivation'), point(12, 'note'),
  ];
  const edges = [{ id: hex(500), source: F1, target: hex(9), relation: 'shows' }, { id: hex(501), source: hex(7), target: F2, relation: 'cites' }];
  return freeMap(nodes, { edges }, { findings: [passage(70, P1), passage(71, P1), passage(72, P2)], paperIds: [P1, P2], answer: 'Working', nextSteps: 'Then' });
}

test('Tidy up lays every point out in storyline order, with passages in a band below', () => {
  const draft = fullMap(), papers = [{ id: hex(80), title: 'One' }, { id: hex(81), title: 'Two' }];
  const model = researchMapModel(draft, { papers }), storyline = researchStoryline(draft, papers);
  const before = structuredClone([model, storyline]);
  const layout = storylineLayout(model, storyline);
  assert.deepEqual([model, storyline], before);
  const shown = model.nodes.filter((n) => n.type !== 'empty' && !n.id.startsWith('more:'));
  assert.deepEqual(Object.keys(layout).sort(), shown.map((n) => n.id).sort());
  const x = (n) => layout[hex(n)].x;
  assert.equal(x(11), x(10));
  assert.ok(x(10) < x(8) && x(8) === x(7) && x(7) < x(5) && x(5) < x(3) && x(3) < x(2) && x(2) === x(1) && x(2) === layout.answer.x);
  const column = (ids) => ids.map((id) => layout[id].y);
  const increasing = (ys) => ys.every((y, i) => !i || y > ys[i - 1]);
  // In storyline order: motivation, then the challenges (by position), in one column; the ideas by position.
  assert.ok(increasing(column([hex(11), hex(10), hex(9)])));
  assert.ok(increasing(column([hex(8), hex(7)])));
  assert.ok(increasing(column([hex(6), hex(5), hex(4)])));
  assert.ok(increasing(column(['answer', hex(2), 'next', hex(1)])));
  const band = shown.filter((n) => ['evidence', 'source', 'paper', 'collection'].includes(n.type)).map((n) => n.id);
  const columns = shown.map((n) => n.id).filter((id) => !band.includes(id));
  const top = Math.max(...columns.map((id) => layout[id].y));
  for (const id of band) assert.ok(layout[id].y > top, id);
  // Related-work order: under the challenge F1, under the claim F2, then Background F3.
  const order = (id) => layout[id].y * 10000 + layout[id].x;
  assert.ok(order(hex(70)) < order(hex(71)) && order(hex(71)) < order(hex(72)));
  for (const f of [70, 71, 72]) assert.ok(order(hex(f)) < order('source:' + hex(f)) && layout['source:' + hex(f)].x === layout[hex(f)].x, 'a source sits by its passage');
  const ids = Object.keys(layout);
  for (const a of ids) for (const b of ids) if (a < b) assert.ok(apart(layout[a], layout[b]), a + ' / ' + b);
  assert.deepEqual(storylineLayout(model, storyline), layout);
  // A classic map gets a place for its question, sub-questions, answer and next check too.
  const classic = { question: 'Why?', subquestions: [{ id: hex(40), text: 'Sub' }], findings: [], paperIds: [], answer: '', nextSteps: '' };
  const classicModel = researchMapModel(classic);
  assert.deepEqual(Object.keys(storylineLayout(classicModel, researchStoryline(classic))).sort(), classicModel.nodes.map((n) => n.id).sort());
  // Columns with nothing in them still leave every place a finite number, passages included.
  const sparse = freeMap([point(1, 'experiment')], {}, { findings: [passage(70, hex(80))], paperIds: [hex(80)] });
  const sparseModel = researchMapModel(sparse, { papers: [{ id: hex(80), title: 'One' }] });
  const sparseLayout = storylineLayout(sparseModel, researchStoryline(sparse));
  assert.equal(Object.keys(sparseLayout).length, sparseModel.nodes.length);
  for (const [id, p] of Object.entries(sparseLayout)) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), id + ' ' + JSON.stringify(p));
});

// A point with no position of its own (an old map's, or one from Pi) was placed by the map's layout: every save copies
// what the map shows into the saved places, so its saved place cannot tell a drag from that copy.
test('a point counts as placed by hand when its saved place differs from its own position', () => {
  const canvas = { nodes: [point(1, 'claim', { position: { x: 1, y: 2 } }), point(2, 'claim', { position: { x: 1, y: 2 } }), point(3, 'claim'), point(5, 'claim')], layout: { [hex(1)]: { x: 1, y: 2 }, [hex(2)]: { x: 5, y: 2 }, [hex(5)]: { x: 7, y: 7 }, answer: { x: 9, y: 9 } } };
  assert.equal(isHandPlaced(canvas, hex(1)), false);
  assert.equal(isHandPlaced(canvas, hex(2)), true);
  assert.equal(isHandPlaced(canvas, hex(3)), false, 'no position and no saved place: placed by the layout');
  assert.equal(isHandPlaced(canvas, hex(5)), false, 'no position: its saved place is the layout copied on save');
  assert.equal(isHandPlaced(canvas, 'answer'), false);
  assert.equal(isHandPlaced({ nodes: [point(4, 'claim', { position: { x: 0, y: 0 } })] }, hex(4)), false);
});
