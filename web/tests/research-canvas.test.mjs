import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  normalizeResearchCanvas,
  normalizeResearchWorkspaces,
} from '../src/research-workspaces.mjs';
import { investigationMarkdown } from '../public/research-model.js';
const experiment = crypto.randomUUID(),
  question = crypto.randomUUID();
const workspace = {
  id: crypto.randomUUID(),
  ownerId: 'admin',
  question: 'Pilot experiment',
  paperIds: [],
  subquestions: [],
  findings: [],
  answer: '',
  nextSteps: '',
};
const canvas = {
  version: 1,
  includeLegacy: false,
  nodes: [
    {
      id: experiment,
      type: 'experiment',
      label: 'Observed lower cooling',
      details: 'Pilot measurement',
      interpretation: 'Possible water stress',
      origin: 'verified-paper',
      position: { x: 250, y: 100 },
    },
    {
      id: question,
      type: 'question',
      label: 'What explains the change?',
      details: '',
      interpretation: '',
    },
  ],
  edges: [
    {
      id: crypto.randomUUID(),
      source: experiment,
      target: question,
      relation: 'motivates',
    },
  ],
  layout: { [question]: { x: 600, y: 200 } },
};
test('Canvas normalization preserves manual observations, links and positions, with user authorship', () => {
  const result = normalizeResearchCanvas(canvas, workspace, true);
  assert.equal(result.nodes[0].origin, 'user');
  assert.equal(result.nodes[0].interpretation, 'Possible water stress');
  assert.deepEqual(result.layout[question], { x: 600, y: 200 });
  const normalized = normalizeResearchWorkspaces([{ ...workspace, canvas }])[0];
  assert.deepEqual(normalized.canvas, result);
  const brief = investigationMarkdown(normalized);
  assert.match(brief, /Pilot measurement/);
  assert.match(brief, /Possible water stress/);
  assert.match(brief, /motivates/);
  assert.match(brief, /not independently verified paper excerpts/);
  assert.equal(normalizeResearchWorkspaces([workspace])[0].canvas, undefined);
});
test('Canvas validation rejects broken links, duplicate IDs, unknown node types and invalid coordinates', () => {
  for (const change of [
    (c) => (c.edges[0].target = crypto.randomUUID()),
    (c) => (c.edges[0].target = experiment),
    (c) => c.nodes.push(c.nodes[0]),
    (c) => (c.nodes[0].type = 'verified-source'),
    (c) => (c.nodes[0].position.x = Infinity),
    (c) => (c.layout['foreign-node'] = { x: 1, y: 2 }),
    (c) => (c.nodes = Array(61).fill(c.nodes[0])),
    (c) => (c.edges = Array(181).fill(c.edges[0])),
  ]) {
    const value = structuredClone(canvas);
    change(value);
    assert.throws(() => normalizeResearchCanvas(value, workspace, true), {
      status: 400,
    });
  }
});
