import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestNext, suggestionLine } from '../public/reading-suggestions.js';

const paper = (id, readingStatus = '', createdAt = '2026-01-01') => ({ id, title: `Paper ${id}`, readingStatus, createdAt });
const edge = (source, target, relevance, label = 'diffusion', kind = 'topic') => ({ source, target, relevance, reasons: [{ label, kind }] });
// The shape rankPaperConnections returns: each seed's complete, ranked list.
const connections = (edges) => (id) => edges.flatMap((item) => item.source === id ? [{ node: { id: item.target }, edge: item }] : item.target === id ? [{ node: { id: item.source }, edge: item }] : []);

test('suggestions rank papers you have not started by connections to what you read', () => {
  const papers = [paper('a', 'done'), paper('b', 'reading'), paper('c'), paper('d'), paper('e', 'want'), paper('f')];
  const edges = [edge('a', 'c', 0.4), edge('d', 'b', 0.9, 'Method', 'insight'), edge('c', 'b', 0.3), edge('a', 'e', 0.9), edge('e', 'f', 0.2)];
  const result = suggestNext(papers, connections(edges));
  assert.deepEqual(result.map((item) => item.paper.id), ['d', 'c', 'f']);
  assert.equal(result[0].because.id, 'b');
  assert.equal(suggestionLine(result[0]), 'Connected to Paper b: similar method.');
  assert.equal(result[1].because.id, 'a', 'the strongest single link names the reason');
  assert.equal(suggestionLine(result[1]), 'Connected to Paper a: both about diffusion.');
  assert.ok(result.every((item) => !item.paper.readingStatus), 'never suggests a paper that already has a status');
});

test('with nothing marked yet, suggestions fall back to the newest papers you have not started', () => {
  const papers = [paper('old', '', '2025-01-01'), paper('new', '', '2026-06-01'), paper('mid', '', '2026-01-01')];
  const result = suggestNext(papers, connections([edge('old', 'new', 1)]), { limit: 2 });
  assert.deepEqual(result.map((item) => item.paper.id), ['new', 'mid']);
  assert.equal(suggestionLine(result[0]), 'Newest in the library that you have not started.');
});

test('suggestions are empty when every connected paper already has a status', () => {
  const papers = [paper('a', 'done'), paper('b', 'done')];
  assert.deepEqual(suggestNext(papers, connections([edge('a', 'b', 1)])), []);
});

test('suggestions use at most maxSeeds seeds, reading first', () => {
  const papers = [paper('w', 'want'), paper('r', 'reading'), paper('x'), paper('y')];
  const result = suggestNext(papers, connections([edge('w', 'x', 1), edge('r', 'y', 0.1)]), { maxSeeds: 1 });
  assert.deepEqual(result.map((item) => item.paper.id), ['y']);
});
