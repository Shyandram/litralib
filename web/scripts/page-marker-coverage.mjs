// How many overview paragraphs get a "[p.N]" page marker, across the papers that have both an insight and
// indexed PDF text. Read-only: opens the full-text index read-only and reads the insight sessions file.
// Run it on a copy of a data directory:  node scripts/page-marker-coverage.mjs /path/to/data-copy
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { overviewPageMarkers, PAGE_MATCH } from '../src/page-markers.mjs';

const dataDir = process.argv[2];
if (!dataDir) { console.error('Usage: node scripts/page-marker-coverage.mjs <data directory copy>'); process.exit(2); }
const sessions = JSON.parse(await fs.readFile(path.join(dataDir, 'codex-sessions.json'), 'utf8')).sessions ?? {};
const db = new DatabaseSync(path.join(dataDir, 'fulltext.sqlite'), { readOnly: true });
const indexed = new Set(db.prepare("SELECT paperId FROM docs WHERE status = 'indexed'").all().map((row) => row.paperId));
const pagesOf = db.prepare('SELECT p.page AS page, w.body AS body FROM pages p JOIN pages_words w ON w.rowid = p.id WHERE p.paperId = ? ORDER BY p.page');

const byField = {};
let papers = 0, papersWithMarker = 0, paragraphs = 0, marked = 0, withoutText = 0;
for (const [paperId, session] of Object.entries(sessions)) {
  const summary = session?.pi?.summary;
  if (!summary) continue;
  if (!indexed.has(paperId)) { withoutText++; continue; }
  const markers = overviewPageMarkers(summary, pagesOf.all(paperId).map((row) => ({ page: row.page, body: row.body })));
  papers++;
  let any = false;
  for (const [field, pages] of Object.entries(markers)) {
    const entry = byField[field] ??= { paragraphs: 0, marked: 0 };
    entry.paragraphs += pages.length; paragraphs += pages.length;
    const hits = pages.filter((page) => page > 0).length;
    entry.marked += hits; marked += hits;
    if (hits) any = true;
  }
  if (any) papersWithMarker++;
}
db.close();
const share = (part, whole) => whole ? Math.round((part / whole) * 1000) / 10 : 0;
console.log(JSON.stringify({
  settings: PAGE_MATCH,
  papersWithInsightAndText: papers, papersWithInsightButNoIndexedText: withoutText,
  papersWithAtLeastOneMarker: papersWithMarker, papersWithMarkerPercent: share(papersWithMarker, papers),
  paragraphs, markedParagraphs: marked, markedParagraphPercent: share(marked, paragraphs),
  byField: Object.fromEntries(Object.entries(byField).map(([field, value]) => [field, { ...value, percent: share(value.marked, value.paragraphs) }])),
}, null, 2));
