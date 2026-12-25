// Compares evidence retrieval without and with PDF page text ("Ask these papers") on labelled questions.
// Read-only and local: no model request. Run it on a copy of a data directory made with the service stopped, and
// keep real questions, labels and data out of the repository.
//   node scripts/eval-page-passages.mjs <data directory copy> <cases.json> [split]
// cases.json: [{ id, split, type, question, papers: [paper id], pages?: [page of the first paper] }]
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onlinePdfSources } from '../public/online-sources.js';
import { FullTextIndex } from '../src/fulltext-index.mjs';
import { PagePassages } from '../src/page-passages.mjs';
import { ResearchGraphRag } from '../src/research-graphrag.mjs';
import { paperResearchEvidence } from '../src/research-workspaces.mjs';

const [dataDir, casesFile, split] = process.argv.slice(2);
if (!dataDir || !casesFile) { console.error('Usage: node scripts/eval-page-passages.mjs <data directory copy> <cases.json> [split]'); process.exit(2); }
const json = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
const { papers } = await json(path.join(dataDir, 'library.json'));
const { sessions = {} } = await json(path.join(dataDir, 'codex-sessions.json'));
const cases = (await json(casesFile)).filter((item) => !split || item.split === split);
const index = new FullTextIndex({ file: path.join(dataDir, 'fulltext.sqlite') });
index.db = new DatabaseSync(index.file, { readOnly: true });
const byId = new Map(papers.map((paper) => [paper.id, paper]));
const summary = (id) => sessions[id]?.pi?.summary;
const rag = new ResearchGraphRag({
  papers: () => papers, summary, identityFor: () => null,
  research: { context: (id) => paperResearchEvidence(byId.get(id), summary(id), true) },
  pi: { authorize: () => false, usage: { overview: () => ({}) } },
  pagePassages: new PagePassages({ index: () => index, sameDocument: (paper, doc) => paper.pdf?.storedName ? doc.key.startsWith(`${paper.pdf.storedName}:`) : doc.key === onlinePdfSources(paper)[0]?.url }),
});

const rows = [];
for (const item of cases) for (const mode of ['before', 'after']) {
  const started = performance.now();
  const { evidence } = rag.retrieve({ question: item.question, fullText: mode === 'after' }, { accountId: 'evaluation', role: 'admin' });
  const ms = performance.now() - started;
  const fromPages = evidence.filter((entry) => entry.evidence.kind === 'page'), others = evidence.filter((entry) => entry.evidence.kind !== 'page');
  const relevant = (list) => list.some((entry) => item.papers.includes(entry.evidence.paperId));
  rows.push({ id: item.id, type: item.type, mode, ms, any: evidence.length > 0, paper: relevant(evidence), byPages: relevant(fromPages), byOthers: relevant(others),
    ...(item.pages ? { page: fromPages.some((entry) => entry.evidence.paperId === item.papers[0] && item.pages.includes(entry.evidence.source.page)) } : {}) });
}
index.db.close();
const share = (list, key) => `${list.filter((row) => row[key]).length}/${list.length}`;
const table = [];
for (const type of [...new Set(cases.map((item) => item.type)), 'all']) for (const mode of ['before', 'after']) {
  const list = rows.filter((row) => row.mode === mode && (type === 'all' || row.type === type)), times = list.map((row) => row.ms).sort((a, b) => a - b);
  table.push({ type, mode, 'right paper': share(list, 'paper'), 'right page': share(list.filter((row) => 'page' in row), 'page'), 'no evidence': `${list.filter((row) => !row.any).length}/${list.length}`, 'median ms': Math.round(times[times.length >> 1]) });
}
console.table(table);
for (const item of cases) {
  const [before, after] = ['before', 'after'].map((mode) => rows.find((row) => row.id === item.id && row.mode === mode));
  if (!after.paper || after.page === false || before.paper && !after.byOthers) console.log(item.id, item.type, JSON.stringify({ paperBefore: before.paper, paperAfter: after.paper, page: after.page, byPages: after.byPages, byOthers: after.byOthers }));
}
