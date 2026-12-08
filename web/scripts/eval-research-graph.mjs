import fs from 'node:fs/promises';
import path from 'node:path';
import { retrieveResearchGraph } from '../src/research-graph.mjs';
import { researchGraphDocuments, researchGraphQueries } from '../tests/fixtures/research-graph-cases.mjs';
const output = path.resolve(process.argv[2] || '/tmp/paperlib-graph-evaluation');
await fs.mkdir(path.join(output, 'corpus'), { recursive: true });
const contexts = researchGraphDocuments.map(item => ({ id: item.id, title: item.id, status: 'current', fields: { results: [item.text] }, versions: { results: 'fixture-v1' }, source: { title: item.id }, insightSource: { title: item.id } }));
const keywordsFor = id => researchGraphDocuments.find(item => item.id === id).keywords;
const rankings = { direct: {}, graph: {} };
for (const query of researchGraphQueries) for (const [mode, hops] of [['direct', 0], ['graph', 2]]) {
  const result = retrieveResearchGraph(contexts, query.query, { keywordsFor, hops });
  rankings[mode][query.query] = result.evidence.map(item => [item.evidence.paperId, item.score]);
}
await fs.writeFile(path.join(output, 'queries.json'), JSON.stringify(researchGraphQueries.map(({ id, query }) => ({ id, query }))));
await fs.writeFile(path.join(output, 'ground-truth.json'), JSON.stringify(Object.fromEntries(researchGraphQueries.map(item => [item.id, item.relevant]))));
await fs.writeFile(path.join(output, 'rankings.json'), JSON.stringify(rankings));
const metrics = {};
for (const mode of ['direct', 'graph']) {
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
  const scores = researchGraphQueries.map(query => { const ranked = rankings[mode][query.query].map(([id]) => id); return { precision3: ranked.slice(0, 3).filter(id => query.relevant.includes(id)).length / 3, recall10: ranked.slice(0, 10).filter(id => query.relevant.includes(id)).length / query.relevant.length }; });
  metrics[mode] = { precisionAt3: mean(scores.map(score => score.precision3)), recallAt10: mean(scores.map(score => score.recall10)) };
}
await fs.writeFile(path.join(output, 'standard-metrics.json'), JSON.stringify(metrics, null, 2));
for (const item of researchGraphDocuments) await fs.writeFile(path.join(output, 'corpus', item.id + '.txt'), item.text);
console.log('Synthetic graph retrieval evaluation written to ' + output);
