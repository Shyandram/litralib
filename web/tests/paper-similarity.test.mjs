import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPaperGraph, filterPaperGraph, rankPaperConnections, paperMindMap } from '../public/paper-graph-model.js';

const summary = (problem, method, results) => ({ problem: [problem], method: [method], results: [results], fingerprint: 'recorded-version', createdAt: '2026-10-18T00:00:00Z' });
const cooling = summary('Urban trees reduce local heat during summer drought.', 'Compare tree canopy shading and evaporative cooling with paired temperature sensors.', 'Cooling depends on water availability and canopy density.');
const related = summary('Urban trees reduce heat during drought in dry cities.', 'Compare canopy shading and evaporative cooling with paired temperature sensors across dry cities.', 'Canopy density and water availability explain cooling variation.');
const unrelated = summary('Recover blurred photographs with unknown camera motion.', 'Train convolutional networks using image patches and pixel losses.', 'Sharper photographs improve visual quality.');
function fixture(extra = {}) {
  const papers = [
    { id: 'seed', title: 'Urban heat', folders: ['General', 'Same collection'] },
    { id: 'insight-match', title: 'Cooling in another field', folders: ['Other collection'] },
    { id: 'tag-match', title: 'Camera deblurring', folders: ['General', 'Same collection'] },
    { id: 'missing', title: 'Unread paper', folders: ['General'] },
  ];
  const summaries = { seed: cooling, 'insight-match': related, 'tag-match': unrelated };
  return buildPaperGraph(papers, { insightsFor: id => ({ status: summaries[id] ? 'current' : 'missing', summary: summaries[id] }), ...extra });
}

test('Matching insight content outranks identical tags and connects papers without common tags', () => {
  const graph = fixture({ maxEdges: 0 });
  const ranked = rankPaperConnections(graph, 'seed');
  assert.equal(ranked[0].node.id, 'insight-match');
  assert.equal(ranked[0].edge.basis, 'insights');
  assert.ok(ranked[0].edge.insightScore > .35);
  assert.ok(ranked[0].edge.reasons.some(reason => reason.field === 'method'));
  const reason = ranked[0].edge.reasons.find(reason => reason.field === 'method');
  assert.match(reason.excerpts.seed, /evaporative cooling/);
  assert.match(reason.excerpts['insight-match'], /temperature sensors/);
  assert.equal(reason.sources.seed.version, 'recorded-version');
  assert.equal(paperMindMap(graph, 'seed', { maxNodes: 2 }).nodes[1].id, 'insight-match');
  assert.equal(fixture().edges.some(edge => [edge.source, edge.target].includes('insight-match') && [edge.source, edge.target].includes('seed')), true);
});

test('Evidence filters change candidates and ranking; scope and search preserve insight matches', () => {
  const graph = fixture();
  const tags = filterPaperGraph(graph, { kind: 'tags' });
  assert.equal(rankPaperConnections(tags, 'seed')[0].node.id, 'tag-match');
  assert.equal(rankPaperConnections(tags, 'seed').some(item => item.node.id === 'insight-match'), false);
  assert.equal(filterPaperGraph(tags).edges.some(edge => edge.basis === 'insights'), false);
  const insights = filterPaperGraph(graph, { kind: 'keywords' });
  assert.deepEqual(rankPaperConnections(insights, 'seed').map(item => item.node.id), ['insight-match']);
  const scoped = filterPaperGraph(graph, { paperIds: ['seed', 'insight-match'] });
  assert.equal(scoped.edges.length, 1);
  assert.equal(rankPaperConnections(graph, 'seed', { search: 'evaporative' })[0].node.id, 'insight-match');
});

test('A qualifying sparse insight match ranks before a tag-only fallback', () => {
  const graph = fixture({ insightsFor: id => id === 'missing' || id === 'tag-match' ? null : { status: 'current', summary: { results: ['Canopy cooling during drought depends on water availability.'] } } });
  const matches = rankPaperConnections(graph, 'seed');
  assert.equal(matches[0].node.id, 'insight-match');
  assert.equal(matches[0].edge.insightCoverage, .16);
  assert.ok(matches[0].edge.insightScore <= .160001);
});

test('Dense insight-only overview stays bounded without isolating most papers on tied scores', () => {
  const papers = Array.from({ length: 80 }, (_, i) => ({ id: String(i), title: 'Paper ' + i, folders: [] }));
  const graph = buildPaperGraph(papers, { insightsFor: () => ({ status: 'current', summary: cooling }) });
  const linked = new Set(graph.edges.flatMap(edge => [edge.source, edge.target]));
  assert.ok(linked.size >= 70);
  for (const node of graph.nodes) assert.ok(graph.edges.filter(edge => edge.source === node.id || edge.target === node.id).length <= 8);
  assert.equal(rankPaperConnections(graph, '79').length, 79);
});

test('Field alignment rejects coincidental cross-field overlap and generic boilerplate', () => {
  const papers = [{ id: 'a', title: 'A', folders: [] }, { id: 'b', title: 'B', folders: [] }];
  const graph = buildPaperGraph(papers, { insightsFor: id => ({ status: 'current', summary: id === 'a' ? { problem: ['watershed drainage hydrology'], method: ['paper proposes a novel approach with improved experimental results'] } : { method: ['watershed drainage hydrology'], results: ['paper proposes a novel approach with improved experimental results'] } }) });
  assert.equal(rankPaperConnections(graph, 'a').length, 0);
});

test('Missing, stale and restricted insights do not contribute text or vectors', () => {
  for (const status of ['missing', 'outdated', 'restricted']) {
    const graph = fixture({ insightsFor: id => ({ status: id === 'seed' ? 'current' : status, summary: cooling }) });
    const node = graph.nodes.find(node => node.id === 'insight-match');
    assert.deepEqual(node.insight.fields, {});
    assert.equal(rankPaperConnections(graph, 'seed').some(item => item.edge.basis === 'insights'), false);
    assert.ok(rankPaperConnections(graph, 'seed').length > 0);
    assert.equal(rankPaperConnections(filterPaperGraph(graph, { kind: 'keywords' }), 'seed').length, 0);
  }
});

test('Chinese insight content produces field-specific matches', () => {
  const papers = [{ id: 'a', title: '甲', folders: [] }, { id: 'b', title: '乙', folders: [] }, { id: 'c', title: '丙', folders: [] }];
  const graph = buildPaperGraph(papers, { insightsFor: id => ({ status: 'current', summary: id === 'c' ? { problem: ['電腦影像去除模糊'], method: ['卷積網路訓練'] } : { problem: ['都市樹木如何降低夏季溫度與熱島效應'], method: ['比較樹冠遮蔭與蒸散冷卻，使用溫度感測器進行觀測'] } }) });
  assert.deepEqual(rankPaperConnections(graph, 'a').map(item => item.node.id), ['b']);
});

test('Opposing findings remain topical matches without an agreement judgment', () => {
  const papers = [{ id: 'a', title: 'Positive', folders: [] }, { id: 'b', title: 'Negative', folders: [] }];
  const graph = buildPaperGraph(papers, { insightsFor: id => ({ status: 'current', summary: { results: [id === 'a' ? 'Canopy density increases cooling during severe drought.' : 'Canopy density does not increase cooling during severe drought.'] } }) });
  const edge = rankPaperConnections(graph, 'a')[0].edge;
  assert.equal(edge.basis, 'insights');
  assert.equal(Object.hasOwn(edge, 'agreement'), false);
  assert.match(edge.reasons[0].excerpts.b, /does not/);
});

test('Repeated text and sparse fields cannot manufacture full insight similarity', () => {
  const papers = [{ id: 'a', title: 'A', folders: [] }, { id: 'b', title: 'B', folders: [] }];
  const graph = buildPaperGraph(papers, { insightsFor: () => ({ status: 'current', summary: { method: ['canopy shading '.repeat(500)] } }) });
  const edge = rankPaperConnections(graph, 'a')[0].edge;
  assert.ok(edge.insightScore <= .300001);
  assert.equal(edge.insightCoverage, .30);
  assert.ok(Object.keys(graph.nodes[0].insight.fields.method.vector).length <= 120);
  assert.ok(edge.reasons[0].excerpts.a.length <= 400);
});

test('A late insight match survives the node cap without any shared topics', () => {
  const many = Array.from({ length: 620 }, (_, i) => ({ id: String(i), title: 'Other ' + i, folders: [] }));
  many.push({ id: 'match', title: 'Match', folders: [] }, { id: 'seed', title: 'Seed', folders: [] });
  const graph = buildPaperGraph(many, { maxNodes: 30, focusId: 'seed', insightsFor: id => ['seed', 'match'].includes(id) ? { status: 'current', summary: cooling } : null });
  assert.deepEqual(graph.nodes.slice(0, 2).map(node => node.id), ['seed', 'match']);
  assert.equal(rankPaperConnections(graph, 'seed')[0].node.id, 'match');
});

test('Lexical similarity deliberately does not claim synonym-only semantic retrieval', () => {
  const graph = buildPaperGraph([{ id: 'a', title: 'A', folders: [] }, { id: 'b', title: 'B', folders: [] }], { insightsFor: id => ({ status: 'current', summary: { problem: [id === 'a' ? 'Automobiles decelerate on icy roads.' : 'Cars brake on frozen streets.'] } }) });
  assert.equal(rankPaperConnections(graph, 'a').length, 0);
});
