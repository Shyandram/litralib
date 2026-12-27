// Run with Node from web/. Uses only synthetic page text and a temporary SQLite database.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FullTextIndex } from '../src/fulltext-index.mjs';
import { FullTextIndexer } from '../src/fulltext-indexer.mjs';
import { PagePassages } from '../src/page-passages.mjs';
import { surveySource } from '../src/survey-timeline.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'index-bench-'));
const index = new FullTextIndex({ file: path.join(dir, 'bench.sqlite') });
const papers = Array.from({ length: 1000 }, (_, i) => ({ id: 'study-' + i }));
const topics = ['orchard', 'reef', 'marsh', 'dune', 'forest', 'lagoon', 'prairie', 'glacier'];
const questions = topics.map((topic, i) => ({
  query: topic + ' calibration', relevant: [papers[i].id, papers[i + 8].id],
}));
const sample = papers.slice(0, 16);
const ask = new PagePassages({ index: () => index, sameDocument: () => true });
async function latency(fn) {
  const times = [];
  for (let i = 0; i < 35; i++) {
    const start = performance.now();
    await fn(i);
    if (i >= 5) times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { medianMs: +times[14].toFixed(3), p95Ms: +times[28].toFixed(3) };
}

try {
  await index.open();
  const start = performance.now();
  for (const [i, paper] of papers.entries()) {
    const pages = Array.from({ length: 8 }, (_, p) => {
      const topic = topics[i % topics.length];
      const text = ('The ' + topic + ' sensor reports humidity and wind speed. We compare the readings between stations. ').repeat(4);
      return text + 'Station ' + i + ' trial ' + p + (p === 3 ? ' calibration protocol.' : '.') +
        (i % 3 === 0 ? '不同環境下的感測器讀數與資料分析。'.repeat(6) : '');
    });
    index.replace(paper.id, { key: paper.id, source: 'stored', pages });
  }
  const buildMs = Math.round(performance.now() - start);
  index.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const bytes = (await fs.stat(index.file)).size;
  const worker = new FullTextIndexer({ index, papers: () => papers });
  worker.state = 'ready';
  // Isolate metadata lookup from filesystem latency.
  worker.storedKey = async paper => ({ key: paper.id });
  const refresh = await latency(() => worker.refresh(papers.at(-1).id));
  const search = await latency(() => index.search('sensor'));
  const shortCjk = await latency(() => index.search('環境'));
  const compound = await latency(i => index.search(topics[i % topics.length] + ' calibration'));
  const rag = await latency(i => ask.find(questions[i % questions.length].query, sample));
  const rankings = questions.map(({ query, relevant }) => ({
    query, relevant, retrieved: [...new Set(ask.find(query, sample).map(item => item.paperId))].slice(0, 10),
  }));
  index.replace('long', { key: 'long', source: 'stored', pages: Array(75).fill('Basin sediment. Basin sediment.') });
  index.replace('short', { key: 'short', source: 'stored', pages: ['The basin sediment was collected in winter.'] });
  const relevant = ['long', 'short'], query = 'basin sediment';
  rankings.push({ query, relevant, retrieved: [...new Set(ask.find(query, relevant.map(id => ({ id }))).map(item => item.paperId))] });
  const review = { title: 'A survey of tide meters', pdf: { storedName: 'tides.pdf' } };
  const pages = Array.from({ length: 24 }, (_, i) => ({
    page: i + 1, body: 'In ' + (i < 12 ? 1990 : 2000 + i) + ', the team introduced tidal instrument ' + i + '.',
  }));
  const { passages } = surveySource(review, { libraryId: 'tides' }, { source: 'stored', pages });
  const years = new Set(passages.flatMap(item => item.text.match(/\b\d{4}\b/g)));
  const recallAt10 = rankings.reduce((sum, { relevant, retrieved }) =>
    sum + relevant.filter(id => retrieved.includes(id)).length / relevant.length, 0) / rankings.length;
  console.log(JSON.stringify({ recallAt10, buildMs, bytes, refresh, search, shortCjk, compound, rag, surveyYears: years.size,
    lastPage: Math.max(...passages.map(item => item.page)), rankings }));
} finally {
  index.close();
  await fs.rm(dir, { recursive: true, force: true });
}
