import test from 'node:test';
import assert from 'node:assert/strict';
import { researchMapModel } from '../public/research-map-model.js';
const draft = {
  question: 'When does cooling work?',
  subquestions: [{ id: 'branch', text: 'What changes under drought?' }],
  findings: Array.from({ length: 5 }, (_, i) => ({
    id: 'e' + i,
    subquestionId: 'branch',
    position: i ? 'unresolved' : 'challenges',
    note: 'My interpretation',
    evidence: {
      paperId: 'paper',
      state: i ? 'current' : 'outdated',
      kind: 'insight',
      quote: 'A captured quote',
      source: { title: 'Source paper' },
    },
  })),
  answer: 'A conditional answer',
  nextSteps: 'Compare sites',
};
test('Research map preserves directed source provenance, assessments and answer/next-step nodes', () => {
  const model = researchMapModel(draft);
  assert.equal(model.nodes.find((n) => n.id === 'e0').position, 'challenges');
  assert.equal(model.nodes.find((n) => n.id === 'e0').label, 'A captured quote');
  assert.equal(model.nodes.find((n) => n.id === 'source:e0').state, 'outdated');
  for (const [source, target] of [
    ['question', 'branch'],
    ['branch', 'e0'],
    ['e0', 'source:e0'],
    ['question', 'answer'],
    ['answer', 'next'],
  ])
    assert.ok(
      model.edges.some((e) => e.source === source && e.target === target),
    );
  assert.equal(model.nodes.filter((n) => n.type === 'evidence').length, 3);
  assert.ok(model.nodes.some((n) => n.id === 'more:branch'));
  assert.equal(
    researchMapModel(draft, { expanded: new Set(['branch']) }).nodes.filter(
      (n) => n.type === 'evidence',
    ).length,
    5,
  );
});
test('Evidence statements stay separate from interpretations and paper sources, including matching statements across papers', () => {
  const value = structuredClone(draft);
  value.findings = value.findings.slice(0, 2);
  value.findings[0].note = 'My interpretation, not the recorded statement';
  value.findings[1].evidence.paperId = 'another-paper';
  value.findings[1].evidence.source.title = 'Another source paper';
  const model = researchMapModel(value);
  assert.deepEqual(model.nodes.filter(n => n.type === 'evidence').map(n => n.label), ['A captured quote', 'A captured quote']);
  assert.deepEqual(model.nodes.filter(n => n.type === 'source').map(n => n.label.split('\n')[0]), ['Source paper', 'Another source paper']);
  for (const id of ['e0', 'e1']) assert.ok(model.edges.some(edge => edge.source === id && edge.target === 'source:' + id));
  value.findings[0].evidence = { ...value.findings[0].evidence, quote: '', source: null, state: 'restricted' };
  assert.equal(researchMapModel(value).nodes.find(n => n.id === 'e0').label, 'Source excerpt unavailable');
});
test('Unkept retrieval candidates never enter the canvas or affect its layout', () => {
  const before = JSON.stringify(draft);
  const retrieval = { target: 'branch', evidence: Array.from({ length: 300 }, (_, i) => ({
    id: 'E' + i, title: 'Candidate', evidence: { paperId: 'new' },
  })) };
  const baseline = researchMapModel(draft);
  assert.deepEqual(researchMapModel(draft, { retrieval }), baseline);
  assert.deepEqual(researchMapModel(draft, { retrieval, expanded: new Set(['candidates']) }), baseline);
  assert.equal(JSON.stringify(draft), before);
});

test('Answer citations connect only visible saved evidence to the answer without changing the source tree', () => {
  const value = structuredClone(draft);
  value.answer = 'Conditional result [evidence e0]';
  const model = researchMapModel(value);
  assert.ok(
    model.edges.some(
      (edge) =>
        edge.kind === 'citation' &&
        edge.source === 'e0' &&
        edge.target === 'answer',
    ),
  );
  assert.ok(
    model.edges.some(
      (edge) => edge.source === 'e0' && edge.target === 'source:e0',
    ),
  );
});

test('A free canvas starts empty and permits experiments before questions with explicit relationships', () => {
  const value = {
    question: 'Map title',
    subquestions: [],
    findings: [],
    answer: '',
    nextSteps: '',
    canvas: { version: 1, includeLegacy: false, nodes: [], edges: [] },
  };
  assert.deepEqual(
    researchMapModel(value).nodes.map((n) => n.type),
    ['empty'],
  );
  value.canvas.nodes.push(
    {
      id: 'experiment',
      type: 'experiment',
      label: 'Observed cooling loss',
      details: '',
      position: { x: 40, y: 90 },
    },
    {
      id: 'derived-question',
      type: 'question',
      label: 'Does drought limit cooling?',
      details: '',
    },
  );
  value.canvas.edges.push({
    id: 'motivation',
    source: 'experiment',
    target: 'derived-question',
    relation: 'motivates',
  });
  const model = researchMapModel(value);
  assert.deepEqual(
    model.nodes.map((n) => n.id),
    ['experiment', 'derived-question'],
  );
  assert.equal(model.edges[0].relation, 'motivates');
  assert.deepEqual(model.nodes[0].canvasPosition, { x: 40, y: 90 });
  assert.equal(
    model.nodes.some((n) => n.id === 'answer' || n.id === 'next'),
    false,
  );
});
