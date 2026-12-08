// Motivation and Challenge are research-map node types everywhere a type is listed: the server's accepted types, the
// palette, both label maps, the canvas drop list and Pi review's known types. They can start an evidence search but
// are not starting points for Pi design or research runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { normalizeResearchCanvas } from '../src/research-workspaces.mjs';
import { analysisNodeTypes } from '../public/research-analysis-model.js';

const read = (file) => fs.readFile(new URL('../' + file, import.meta.url), 'utf8');
const TYPES = ['motivation', 'challenge'];

test('a map keeps Motivation and Challenge nodes; an unknown type is still refused', () => {
  const workspace = { subquestions: [], findings: [], paperIds: [], answer: '', nextSteps: '' };
  const node = (type) => ({ id: crypto.randomUUID(), type, label: 'L ' + type, details: 'D', interpretation: '' });
  const canvas = { version: 1, includeLegacy: false, nodes: TYPES.map(node), edges: [], layout: {} };
  assert.deepEqual(normalizeResearchCanvas(canvas, workspace, true).nodes.map((n) => n.type), TYPES);
  assert.throws(() => normalizeResearchCanvas({ ...canvas, nodes: [node('verified-source')] }, workspace, true), { status: 400 });
});

test('every list of node types names both', async () => {
  const html = await read('public/research.html'), page = await read('public/research-page.js'), view = await read('public/research-graph-view.js');
  for (const type of TYPES) {
    assert.ok(analysisNodeTypes.includes(type), 'Pi review knows ' + type);
    assert.match(html, new RegExp(`data-node-type="${type}"`), 'palette has ' + type);
    assert.match(page.slice(page.indexOf('const nodeTypes = {'), page.indexOf('function rememberLayout')), new RegExp(`\\b${type}: '`), 'editor label for ' + type);
    assert.match(view, new RegExp(`\\b${type}: '${type.toUpperCase()}'`), 'canvas label for ' + type);
    assert.match(view, new RegExp(`node\\[type="${type}"\\]`), 'canvas outline for ' + type);
    const drop = view.slice(view.indexOf("'application/x-research-node'"));
    assert.match(drop.slice(0, drop.indexOf('.includes(type)')), new RegExp(`'${type}'`), 'drop accepts ' + type);
  }
  assert.ok(html.indexOf('data-node-type="motivation"') < html.indexOf('data-node-type="challenge"') && html.indexOf('data-node-type="challenge"') < html.indexOf('data-node-type="question"'), 'paper order in the palette');
});

test('Pi design and research runs do not start from a Motivation or Challenge', async () => {
  const lists = [
    (await read('src/research-runs.mjs')).match(/const ANCHOR_TYPES = \[[^\]]*\]/)[0],
    (await read('public/research-page.js')).match(/const designAnchors = \[[^\]]*\]/)[0],
    (await read('public/research-analysis-view.js')).match(/const anchorTypes = \[[^\]]*\]/)[0],
  ];
  for (const list of lists) for (const type of TYPES) assert.ok(!list.includes(type), list);
});
