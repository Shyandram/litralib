import fs from 'node:fs/promises';
import path from 'node:path';

// Derived full-text store for PDF pages (node:sqlite FTS5). It is rebuilt from the PDFs, never backed up.
// Words go through the unicode61 tokenizer; CJK runs, which have no spaces between words, also go to a
// trigram table so Chinese, Japanese and Korean queries of 3+ characters match inside runs.
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const RUN = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+)|([\p{L}\p{N}]+)/gu;
const MAX_RESULTS = 50;
const ROWS_PER_TERM = 50_000;
const SHORT_CJK_ROWS = 5_000;
const SNIPPET = 230;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// User text never reaches FTS5 syntax: every word becomes a quoted FTS5 string, so operators such as
// OR, NEAR, *, ^ and column filters are searched literally.
export function parseFullTextQuery(query) {
  const terms = [];
  for (const match of String(query ?? '').matchAll(/"([^"]*)"?|([^\s"]+)/g)) {
    const quoted = match[1] !== undefined;
    let words = [];
    const flush = () => {
      if (words.length) terms.push({ kind: 'words', words, phrase: quoted || words.length > 1, bare: !quoted });
      words = [];
    };
    for (const run of (quoted ? match[1] : match[2]).matchAll(RUN)) {
      if (run[1]) { flush(); terms.push({ kind: 'cjk', text: run[1] }); }
      else words.push(run[2].toLocaleLowerCase());
    }
    flush();
  }
  const last = terms.at(-1);
  // Prefix matching for the word being typed; shorter stems expand to too many terms to be useful.
  if (last?.kind === 'words' && last.bare && last.words.length === 1 && [...last.words[0]].length >= 3) last.prefix = true;
  return terms;
}

function termPattern(term) {
  if (term.kind === 'cjk') return new RegExp(escapeRegex(term.text), 'gu');
  const body = term.words.map(escapeRegex).join('[^\\p{L}\\p{N}]+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}${term.prefix ? '' : '(?![\\p{L}\\p{N}])'}`, 'giu');
}

function snippet(body, terms) {
  const patterns = terms.map(termPattern);
  let first = -1;
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    const hit = pattern.exec(body);
    if (hit && (first < 0 || hit.index < first)) first = hit.index;
  }
  const start = Math.max(0, first - 80);
  const end = Math.min(body.length, start + SNIPPET);
  const text = `${start > 0 ? '…' : ''}${body.slice(start, end).replace(/\s+/g, ' ').trim()}${end < body.length ? '…' : ''}`;
  const ranges = [];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    for (const hit of text.matchAll(pattern)) if (hit[0]) ranges.push([hit.index, hit.index + hit[0].length]);
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const highlights = [];
  for (const range of ranges) {
    const previous = highlights.at(-1);
    if (previous && range[0] <= previous[1]) previous[1] = Math.max(previous[1], range[1]);
    else highlights.push([...range]);
  }
  return { text, highlights };
}

const anyOf = (words) => words.map((word) => `"${word.replaceAll('"', '')}"`).join(' OR ');

// Avoid converting each column name on every hit when the SQLite binding supports arrays.
function readHits(statement, expression) {
  if (!statement.setReturnArrays) return statement.all(expression);
  statement.setReturnArrays(true);
  return statement.all(expression).map(([id, paperId, page, rank, matchedPages]) => ({ id, paperId, page, rank, matchedPages }));
}

// FTS emits each page once per term. Only multi-term queries need per-page state.
// Adding a match always improves that page's standing, so the best can be updated in place.
function recordHit(paper, row, multiple) {
  let page = paper.pages?.get(row.id);
  if (page) {
    page.rank += row.rank;
    page.matches++;
  } else {
    page = row;
    page.matches = 1;
    paper.matchedPages += row.matchedPages ?? 1;
    if (multiple) {
      paper.pages ??= new Map();
      paper.pages.set(row.id, page);
    }
  }
  const best = paper.best;
  if (!best || page.matches > best.matches || (page.matches === best.matches &&
    (page.rank < best.rank || (page.rank === best.rank && page.page < best.page)))) paper.best = page;
}

export class FullTextIndex {
  constructor({ file }) {
    this.file = file;
    this.db = null;
  }

  async open() {
    let DatabaseSync;
    try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return false; }
    try { return await this.create(DatabaseSync); }
    catch (error) { this.close(); throw error; }
  }

  async create(DatabaseSync) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    // SQLite gives its -wal and -shm files the database file's permissions, so create it 0600 first.
    const handle = await fs.open(this.file, 'a', 0o600);
    await handle.close();
    await fs.chmod(this.file, 0o600);
    this.db = new DatabaseSync(this.file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS docs (paperId TEXT PRIMARY KEY, source TEXT NOT NULL, key TEXT NOT NULL, status TEXT NOT NULL,
        pages INTEGER NOT NULL DEFAULT 0, chars INTEGER NOT NULL DEFAULT 0, truncated INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0, nextAttemptAt INTEGER NOT NULL DEFAULT 0, extractedAt TEXT, error TEXT);
      CREATE TABLE IF NOT EXISTS pages (id INTEGER PRIMARY KEY, paperId TEXT NOT NULL, page INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS pages_paper ON pages(paperId);
    `);
    // Leave older, self-contained FTS tables intact until the derived file is recreated.
    const tables = new Set(this.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name));
    this.legacy = tables.has('pages_words') && !tables.has('page_text');
    if (!this.legacy) this.db.exec(`
      CREATE TABLE IF NOT EXISTS page_text (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS pages_words USING fts5(body, content='page_text', content_rowid='id', tokenize = 'unicode61 remove_diacritics 2');
      CREATE VIRTUAL TABLE IF NOT EXISTS pages_cjk USING fts5(body, tokenize = 'trigram', content='');
    `);
    this.write = {
      doc: this.db.prepare(`INSERT INTO docs (paperId, source, key, status, pages, chars, truncated, attempts, nextAttemptAt, extractedAt, error)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(paperId) DO UPDATE SET source = excluded.source, key = excluded.key, status = excluded.status, pages = excluded.pages,
            chars = excluded.chars, truncated = excluded.truncated, attempts = excluded.attempts, nextAttemptAt = excluded.nextAttemptAt,
            extractedAt = excluded.extractedAt, error = excluded.error`),
      page: this.db.prepare('INSERT INTO pages (paperId, page) VALUES (?, ?)'),
      body: this.legacy ? null : this.db.prepare('INSERT INTO page_text (id, body) VALUES (?, ?)'),
      removeBody: this.legacy ? null : this.db.prepare('DELETE FROM page_text WHERE id IN (SELECT id FROM pages WHERE paperId = ?)'),
      words: this.db.prepare('INSERT INTO pages_words (rowid, body) VALUES (?, ?)'),
      cjk: this.db.prepare('INSERT INTO pages_cjk (rowid, body) VALUES (?, ?)'),
      hasPages: this.db.prepare('SELECT 1 FROM pages WHERE paperId = ? LIMIT 1'),
      removeWords: this.db.prepare('DELETE FROM pages_words WHERE rowid IN (SELECT id FROM pages WHERE paperId = ?)'),
      oldCjk: this.legacy ? null : this.db.prepare(`SELECT p.id, t.body FROM pages p
        CROSS JOIN pages_cjk c ON c.rowid = p.id CROSS JOIN page_text t ON t.id = p.id WHERE p.paperId = ?`),
      removeCjk: this.legacy
        ? this.db.prepare('DELETE FROM pages_cjk WHERE rowid IN (SELECT id FROM pages WHERE paperId = ?)')
        : this.db.prepare("INSERT INTO pages_cjk(pages_cjk, rowid, body) VALUES('delete', ?, ?)"),
      removePages: this.db.prepare('DELETE FROM pages WHERE paperId = ?'),
    };
    for (const suffix of ['-wal', '-shm']) await fs.chmod(this.file + suffix, 0o600).catch(() => {});
    return true;
  }

  close() {
    this.write = null;
    this.db?.close();
    this.db = null;
  }

  // A derived file: when it cannot be opened it is deleted and built again from the PDFs.
  async reset() {
    this.close();
    for (const suffix of ['', '-wal', '-shm']) await fs.rm(this.file + suffix, { force: true });
  }

  transaction(work) {
    this.db.exec('BEGIN');
    try { work(); this.db.exec('COMMIT'); }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  removePages(paperId) {
    if (!this.write.hasPages.get(paperId)) return;
    if (this.legacy) this.write.removeCjk.run(paperId);
    else {
      // Supply exactly the indexed tokens to FTS5 so BM25 statistics stay correct
      // after replacement. Remove the original text only after both indexes are updated.
      for (const { id, body } of this.write.oldCjk.all(paperId)) {
        const cjk = body.match(CJK);
        if (cjk) this.write.removeCjk.run(id, cjk.join(' '));
      }
    }
    this.write.removeWords.run(paperId);
    this.write.removeBody?.run(paperId);
    this.write.removePages.run(paperId);
  }

  saveDoc(paperId, row) {
    this.write.doc
      .run(paperId, row.source, row.key, row.status, row.pages ?? 0, row.chars ?? 0, row.truncated ? 1 : 0, row.attempts ?? 0, row.nextAttemptAt ?? 0, new Date().toISOString(), row.error ?? null);
  }

  replace(paperId, { source, key, pages, truncated = false }) {
    this.transaction(() => {
      this.removePages(paperId);
      let chars = 0;
      pages.forEach((text, index) => {
        if (!text.trim()) return;
        const id = Number(this.write.page.run(paperId, index + 1).lastInsertRowid);
        this.write.body?.run(id, text);
        this.write.words.run(id, text);
        const cjk = text.match(CJK);
        if (cjk) this.write.cjk.run(id, cjk.join(' '));
        chars += text.length;
      });
      this.saveDoc(paperId, { source, key, status: chars ? 'indexed' : 'no-text', pages: pages.length, chars, truncated });
    });
  }

  mark(paperId, { source, key, status, error = null, attempts = 0, nextAttemptAt = 0 }) {
    this.transaction(() => {
      this.removePages(paperId);
      this.saveDoc(paperId, { source, key, status, error, attempts, nextAttemptAt });
    });
  }

  remove(paperId) {
    this.transaction(() => {
      this.removePages(paperId);
      this.db.prepare('DELETE FROM docs WHERE paperId = ?').run(paperId);
    });
  }

  drop() {
    this.transaction(() => {
      if (this.legacy) this.db.exec('DELETE FROM pages_cjk; DELETE FROM pages_words;');
      else this.db.exec(`
        INSERT INTO pages_cjk(pages_cjk) VALUES('delete-all');
        INSERT INTO pages_words(pages_words) VALUES('delete-all');
        DELETE FROM page_text;
      `);
      this.db.exec('DELETE FROM pages; DELETE FROM docs;');
    });
  }

  // One indexed paper's page texts in page order, for local page matching: { source, key, pages: [{ page, body }] }.
  pageTexts(paperId) {
    if (!this.db) return null;
    const doc = this.db.prepare('SELECT source, key, status FROM docs WHERE paperId = ?').get(paperId);
    if (doc?.status !== 'indexed') return null;
    const pages = this.db.prepare('SELECT p.page AS page, w.body AS body FROM pages p JOIN pages_words w ON w.rowid = p.id WHERE p.paperId = ? ORDER BY p.page')
      .all(paperId).map((row) => ({ page: row.page, body: row.body }));
    return { source: doc.source, key: doc.key, pages };
  }

  // One page's text with the document it came from, or null.
  pageText(paperId, page) {
    return this.db.prepare(`SELECT p.paperId AS paperId, p.page AS page, d.source AS source, d.key AS key, w.body AS body FROM pages p
      JOIN docs d ON d.paperId = p.paperId JOIN pages_words w ON w.rowid = p.id WHERE p.paperId = ? AND p.page = ?`).get(paperId, page) ?? null;
  }

  // For questions: the pages of these papers that contain any of the words, best bm25 first. The paper filter is
  // applied before the limit, so a small set of papers is never crowded out by the rest of the library.
  pagesMatching(words, paperIds, limit, { distinctPapers = false } = {}) {
    if (!words.length || !paperIds.length) return [];
    // Only fetch text for the shortlist. The optional second pass selects a single
    // best page per missing paper, even when several long papers dominate the ranks.
    const matches = `SELECT p.id, p.paperId, bm25(pages_words) AS score
      FROM pages_words JOIN pages p ON p.id = pages_words.rowid
      WHERE pages_words MATCH ? AND p.paperId IN (SELECT value FROM json_each(?))`;
    const selected = distinctPapers
      ? `WITH hits AS MATERIALIZED (${matches})
         SELECT id, score FROM (SELECT *, row_number() OVER (PARTITION BY paperId ORDER BY score, id) AS position FROM hits)
         WHERE position = 1 ORDER BY score, id LIMIT ?`
      : `${matches} ORDER BY score, p.id LIMIT ?`;
    return this.db.prepare(`WITH selected AS MATERIALIZED (${selected})
      SELECT p.paperId, p.page, d.source, d.key, w.body FROM selected s
      JOIN pages p ON p.id = s.id JOIN docs d ON d.paperId = p.paperId JOIN pages_words w ON w.rowid = p.id
      ORDER BY s.score, s.id`).all(anyOf(words), JSON.stringify(paperIds), limit);
  }

  // How many pages contain each word, given as its spellings, and how many pages there are.
  pageFrequencies(groups) {
    const count = this.db.prepare('SELECT COUNT(*) AS count FROM pages_words WHERE pages_words MATCH ?');
    return { total: this.db.prepare('SELECT COUNT(*) AS count FROM pages').get().count, counts: groups.map((words) => count.get(anyOf(words)).count) };
  }

  doc(paperId) {
    return this.db.prepare('SELECT * FROM docs WHERE paperId = ?').get(paperId);
  }

  scopedDocs(ids) {
    if (!ids.length) return [];
    return this.db.prepare('SELECT paperId, source, key, status FROM docs WHERE paperId IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(ids));
  }

  docs() {
    return this.db.prepare('SELECT * FROM docs ORDER BY paperId').all().map((row) => ({ ...row }));
  }

  counts() {
    const result = { indexed: 0, noText: 0, failed: 0, tooLarge: 0, total: 0 };
    const names = { indexed: 'indexed', 'no-text': 'noText', failed: 'failed', 'too-large': 'tooLarge' };
    for (const row of this.db.prepare('SELECT status, COUNT(*) AS count FROM docs GROUP BY status').all()) {
      if (names[row.status]) result[names[row.status]] += row.count;
      result.total += row.count;
    }
    return result;
  }

  termRows(term, single) {
    if (term.kind === 'cjk' && [...term.text].length < 3) {
      // Short runs have no trigrams. Scan only CJK page IDs and read the original body.
      const hits = `SELECT p.id, p.paperId, p.page, -1.0 AS rank
        FROM pages_cjk c ${this.legacy ? '' : 'CROSS JOIN page_text t ON t.id = c.rowid'} CROSS JOIN pages p ON p.id = c.rowid
        WHERE instr(${this.legacy ? 'c' : 't'}.body, ?) > 0 LIMIT ${SHORT_CJK_ROWS}`;
      // All ranks tie. SQLite returns the row with the minimum page alongside MIN(page).
      return readHits(this.db.prepare(single
        ? `SELECT id, paperId, min(page) AS page, rank, count(*) AS matchedPages FROM (${hits}) GROUP BY paperId`
        : hits), term.text);
    }
    const table = term.kind === 'cjk' ? 'pages_cjk' : 'pages_words';
    const expression = term.kind === 'cjk' ? `"${term.text}"` : `"${term.words.join(' ')}"${term.prefix ? '*' : ''}`;
    const statement = this.db.prepare(`SELECT p.id, p.paperId, p.page, bm25(${table}) AS rank FROM ${table} JOIN pages p ON p.id = ${table}.rowid
      WHERE ${table} MATCH ? LIMIT ${ROWS_PER_TERM}`);
    return readHits(statement, expression);
  }

  // Every term must appear in the paper, not necessarily on one page. A paper's best page holds the most
  // terms (then the best bm25); its score is the sum of each term's best page rank.
  search(query, { limit = MAX_RESULTS, sources = null, matchDocument } = {}) {
    const terms = parseFullTextQuery(query);
    if (!terms.length || !this.db) return { results: [] };
    let papers = new Map();
    for (const [i, term] of terms.entries()) {
      const hits = new Map();
      for (const row of this.termRows(term, terms.length === 1)) {
        if (i && !papers.has(row.paperId)) continue;
        let paper = hits.get(row.paperId);
        if (!paper) {
          paper = papers.get(row.paperId) ?? { paperId: row.paperId, score: 0, matchedPages: 0 };
          paper.bestRank = 0;
          hits.set(row.paperId, paper);
        }
        paper.bestRank = Math.min(paper.bestRank, row.rank);
        recordHit(paper, row, terms.length > 1);
      }
      if (!hits.size) return { results: [] };
      for (const paper of hits.values()) paper.score += paper.bestRank;
      papers = hits;
    }
    const count = Math.max(1, Math.min(MAX_RESULTS, Math.trunc(Number(limit) || MAX_RESULTS)));
    const doc = this.db.prepare('SELECT source, key FROM docs WHERE paperId = ?');
    const ranked = [];
    // Check visibility in rank order before consuming a slot. Stop once the page is full.
    for (const { paperId, best, matchedPages, score } of [...papers.values()]
      .sort((a, b) => a.score - b.score || a.paperId.localeCompare(b.paperId))) {
      const document = doc.get(paperId);
      const source = document?.source ?? 'stored';
      if (sources && !sources.includes(source) || matchDocument && !matchDocument(paperId, document)) continue;
      ranked.push({ paperId, page: best.page, id: best.id, matchedPages, score, source });
      if (ranked.length >= count) break;
    }
    const body = this.db.prepare('SELECT body FROM pages_words WHERE rowid = ?');
    return { results: ranked.map(({ id, ...result }) => ({ ...result, snippet: snippet(body.get(id).body, terms) })) };
  }
}
