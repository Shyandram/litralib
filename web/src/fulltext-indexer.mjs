import fs from 'node:fs/promises';
import path from 'node:path';
import { paperDoi } from './doi-pdf.mjs';
import { allowedOnlinePdfUrl, onlinePdfByteLimit, onlinePdfSources, onlinePdfTimeoutMs } from '../public/online-sources.js';
import { downloadAnalysisPdf } from './analysis-pdf.mjs';
import { assertPiSandbox } from './pi-sandbox.mjs';
import { extractPdfText } from './pi-sources.mjs';

// Background queue that keeps the full-text index in step with the library's PDFs, one PDF at a time.
// Stored PDFs go first; public online PDFs (when enabled) are downloaded politely, read in the sandbox and
// deleted, so only their text is kept. Every job re-checks the paper and its source before writing, so a
// replaced, detached or deleted PDF, or a restore that happened meanwhile, never leaves old text behind.
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const SANDBOX_REASON = 'PDF text search needs the PDF sandbox (npm run build:sandbox).';
const SQLITE_REASON = "PDF text search needs Node's built-in SQLite (node:sqlite).";
const OPEN_REASON = 'PDF text search could not open its index file (fulltext.sqlite).';
const RECONCILE_EVERY = 60 * 60 * 1000;

// The optional fourth field records refused public hosts across the bounded
// retry cycle. Only consider it while the DOI and original link still match.
function doiEdition(source, row) {
  if (!source?.doi || row?.source !== 'online' || !row.key.startsWith('[')) return;
  try {
    const [doi, direct, url, refused = []] = JSON.parse(row.key);
    if (doi === source.doi && direct === source.url && Array.isArray(refused) &&
        (url === '' || allowedOnlinePdfUrl(url))) return { url, refused };
  } catch { /* An invalid derived key is stale. */ }
}

export class FullTextIndexer {
  constructor({
    index, papers, pdfDir, config, extract = extractPdfText, checkSandbox = () => assertPiSandbox(config),
    online = () => false, doiEnabled = () => false, resolveDoi, download = downloadAnalysisPdf, minGapMs = 3000, retryMs = 86_400_000, maxAttempts = 3,
    now = Date.now, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }) {
    Object.assign(this, { index, papers, pdfDir, config, extract, checkSandbox, online, doiEnabled, resolveDoi, download, minGapMs, retryMs, maxAttempts, now, sleep });
    this.state = 'off';
    this.reason = '';
    this.pending = new Set();
    this.pendingOnline = new Set();
    this.current = null;
    this.running = null;
    this.paused = false;
    this.generation = 0;
    this.lastDownloadAt = -Infinity;
    this.controller = new AbortController();
  }

  async start() {
    let opened;
    try { opened = await this.index.open(); }
    catch (error) {
      console.error('PDF text index could not be opened; rebuilding it:', error.message);
      opened = await this.index.reset().then(() => this.index.open()).catch(() => null);
    }
    if (opened === false) { this.unavailable(SQLITE_REASON); return; }
    if (!opened) { this.unavailable(OPEN_REASON); return; }
    // Hourly: re-check a sandbox that was missing, and reconcile to pick up online retries that came due.
    this.timer = setInterval(() => { void this.recheckSandbox().then(() => this.reconcile()); }, RECONCILE_EVERY);
    this.timer.unref?.();
    try { await this.checkSandbox(); } catch { this.unavailable(SANDBOX_REASON); return; }
    this.state = 'ready';
    await this.reconcile();
  }

  async recheckSandbox() {
    if (this.state !== 'unavailable' || this.reason !== SANDBOX_REASON || !this.index.db) return;
    try { await this.checkSandbox(); } catch { return; }
    this.state = 'ready';
    this.reason = '';
  }

  // An extraction reported a sandbox failure: if the sandbox still checks out, this was a one-off (say a slow
  // check on a busy host); the PDF gets no row, so the next reconcile tries it again.
  async sandboxFailed() {
    try { await this.checkSandbox(); } catch { this.unavailable(SANDBOX_REASON); }
  }

  unavailable(reason) {
    this.state = 'unavailable';
    this.reason = reason;
    this.pending.clear();
    this.pendingOnline.clear();
  }

  active() { return this.state === 'ready' && this.index.db; }

  // The file's identity: a replaced or rewritten PDF gets a new key and is extracted again.
  async storedKey(paper) {
    const name = paper?.pdf?.storedName;
    if (typeof name !== 'string' || !name || path.basename(name) !== name) return null;
    const filename = path.join(this.pdfDir, name);
    const stat = await fs.lstat(filename).catch(() => null);
    if (!stat?.isFile() || stat.isSymbolicLink()) return { filename, key: `${name}:missing`, size: 0, missing: true };
    return { filename, key: `${name}:${stat.size}:${stat.mtimeMs}`, size: stat.size };
  }

  onlineSource(paper) {
    if (!paper || paper.pdf?.storedName || !this.online()) return null;
    const url = onlinePdfSources(paper)[0]?.url || '';
    const doi = this.doiEnabled() ? paperDoi(paper) : '';
    return url || doi ? { url, doi } : null;
  }

  // A fallback edition is bound to the DOI and original source. Keep it only in
  // the derived index so neither library metadata nor backups change.
  resolvedUrl(paper, row) {
    if (paper?.pdf?.storedName || !this.online() || !this.doiEnabled() || !paperDoi(paper)) return '';
    row ??= this.index.db && this.index.doc(paper.id);
    if (row?.source !== 'online' || !row.key.startsWith('[')) return '';
    return doiEdition(this.onlineSource(paper), row)?.url || '';
  }

  matchesSource(paper, row) {
    const source = this.onlineSource(paper);
    return Boolean(source && row?.source === 'online' && (row.key === source.url || doiEdition(source, row)));
  }

  // What one paper needs: its stored PDF read, its online source fetched, its old row dropped, or nothing.
  async needs(paper, row) {
    const file = await this.storedKey(paper);
    if (file) return !row || row.source !== 'stored' || row.key !== file.key ? 'stored' : null;
    const source = this.onlineSource(paper);
    if (!source) return row ? 'stale' : null;
    // Older failed direct downloads have not tried DOI discovery yet.
    if (source.doi && row?.key === source.url && row.status === 'failed' && ['download', 'access-denied'].includes(row.error)) return 'online';
    const due = row?.status === 'failed' && row.error !== 'access-denied' && row.attempts < this.maxAttempts && row.nextAttemptAt <= this.now();
    return !this.matchesSource(paper, row) || due ? 'online' : null;
  }

  async reconcile() {
    if (!this.active()) return;
    const generation = this.generation;
    const docs = new Map(this.index.docs().map((row) => [row.paperId, row]));
    const papers = new Map(this.papers().map((paper) => [paper.id, paper]));
    const work = { stored: [], priority: [], online: [], stale: [] };
    for (const paper of papers.values()) {
      const need = await this.needs(paper, docs.get(paper.id));
      if (need === 'online' && this.doiEnabled() && paperDoi(paper) &&
          (!onlinePdfSources(paper).length || docs.get(paper.id)?.status === 'failed')) work.priority.push(paper.id);
      else if (need) work[need].push(paper.id);
    }
    if (generation !== this.generation || !this.active()) return;
    for (const row of docs.values()) if (!papers.has(row.paperId)) work.stale.push(row.paperId);
    for (const id of work.stale) this.index.remove(id);
    for (const id of work.stored) this.enqueue(id);
    // Resolve previously unreachable DOI records ahead of a large preprint import.
    for (const id of [...work.priority, ...work.online]) this.enqueue(id, { online: true });
  }

  // After a paper is added or edited: queue it only if its PDF or online source changed.
  async refresh(paperId) {
    if (!this.active()) return;
    const generation = this.generation;
    const paper = this.papers().find((item) => item.id === paperId);
    const need = await this.needs(paper, this.index.doc(paperId));
    if (generation !== this.generation || !this.active() || !need) return;
    if (need === 'stale') this.index.remove(paperId);
    else this.enqueue(paperId, { online: need === 'online' });
  }

  enqueue(paperId, { online = false } = {}) {
    if (!this.active()) return;
    (online ? this.pendingOnline : this.pending).add(paperId);
    this.kick();
  }

  remove(paperId) {
    this.pending.delete(paperId);
    this.pendingOnline.delete(paperId);
    if (this.index.db) this.index.remove(paperId);
  }

  // Called after the "Index online PDFs" switch changes.
  async onlineChanged() {
    if (!this.index.db) return;
    if (!this.online()) {
      this.pendingOnline.clear();
      for (const row of this.index.docs()) if (row.source === 'online') this.index.remove(row.paperId);
      return;
    }
    await this.reconcile();
  }

  kick() {
    if (this.running || this.paused || !this.active() || !(this.pending.size || this.pendingOnline.size)) return;
    this.running = (async () => {
      while ((this.pending.size || this.pendingOnline.size) && !this.paused && this.active()) {
        const online = !this.pending.size;
        const queue = online ? this.pendingOnline : this.pending;
        const [paperId] = queue;
        queue.delete(paperId);
        this.current = paperId;
        try { await this.indexOne(paperId, this.generation); }
        catch (error) { console.error('PDF text indexing failed:', error.message); }
        finally { this.current = null; }
      }
    })().finally(() => { this.running = null; this.kick(); });
  }

  async indexOne(paperId, generation) {
    const paper = this.papers().find((item) => item.id === paperId);
    const file = await this.storedKey(paper);
    if (generation !== this.generation) return;
    if (!file) return this.indexOnline(paper, paperId, generation);
    const base = { source: 'stored', key: file.key };
    if (file.missing) { this.index.mark(paperId, { ...base, status: 'failed', error: 'missing' }); return; }
    if (file.size >= MAX_PDF_BYTES) { this.index.mark(paperId, { ...base, status: 'too-large', error: 'too-large' }); return; }
    let result, failure;
    try { result = await this.extract(file.filename, { signal: this.controller.signal, config: this.config }); }
    catch (error) { failure = error; }
    if (failure?.reason === 'sandbox') return this.sandboxFailed();
    // Write only if nothing changed while the extractor ran.
    if (generation !== this.generation || !this.active()) return;
    const now = await this.storedKey(this.papers().find((item) => item.id === paperId));
    if (generation !== this.generation || !this.active() || now?.key !== file.key) return;
    this.save(paperId, base, result, failure);
  }

  async indexOnline(paper, paperId, generation) {
    const source = this.onlineSource(paper);
    if (!source) { if (this.index.doc(paperId)) this.index.remove(paperId); return; }
    const current = () => {
      const latest = this.onlineSource(this.papers().find(item => item.id === paperId));
      return generation === this.generation && this.active() && latest?.url === source.url && latest.doi === source.doi;
    };
    const wait = this.lastDownloadAt + this.minGapMs - this.now();
    if (wait > 0) await this.sleep(wait);
    if (!current()) return;
    this.lastDownloadAt = this.now();
    const previous = this.index.doc(paperId);
    const attempts = this.matchesSource(paper, previous) && !(source.doi && previous.key === source.url) ? previous.attempts : 0;
    let download, result, failure;
    let key = source.doi ? JSON.stringify([source.doi, source.url, '']) : source.url;
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(onlinePdfTimeoutMs(source.url))]);
    // A newly enabled DOI lookup may find another public provider. Do not
    // repeat a refused direct request or try another URL on the same host.
    const refused = new Set(doiEdition(source, previous)?.refused);
    if (source.url && previous?.key === source.url && previous.error === 'access-denied') {
      refused.add(new URL(source.url).hostname);
    }
    let failed = false;
    const fetchPdf = async url => {
      const host = new URL(url).hostname;
      if (refused.has(host)) return;
      try { return await this.download(url, { signal, maxBytes: onlinePdfByteLimit(url), refusedHosts: refused }); }
      catch (error) {
        if (!source.doi || signal.aborted) throw error;
        if (error.reason === 'access-denied') refused.add(host);
        else failed = true;
      }
    };
    try {
      if (source.url) {
        download = await fetchPdf(source.url);
        if (download) key = source.url;
      }
      if (!download && source.doi && current()) {
        for await (const url of this.resolveDoi(source.doi, signal)) {
          if (!current()) return;
          if (!allowedOnlinePdfUrl(url) || url === source.url) continue;
          download = await fetchPdf(url);
          if (download) {
            key = JSON.stringify([source.doi, source.url, url]);
            break;
          }
        }
      }
      if (!current()) return;
      if (!download) throw Object.assign(new Error('No usable PDF'), { reason: failed ? 'download' : refused.size ? 'access-denied' : 'no-open-pdf' });
      result = await this.extract(download.filename, { signal: this.controller.signal, config: this.config });
    } catch (error) { failure = error.reason ? error : { reason: 'download' }; }
    finally { await download?.release?.().catch(() => {}); }
    if (failure?.reason === 'sandbox') return this.sandboxFailed();
    if (!current()) return;
    if (!download && source.doi && refused.size) key = JSON.stringify([source.doi, source.url, '', [...refused]]);
    this.save(paperId, { source: 'online', key }, result, failure, { attempts: attempts + 1, nextAttemptAt: this.now() + this.retryMs });
  }

  save(paperId, base, result, failure, retry = {}) {
    if (failure) this.index.mark(paperId, { ...base, ...retry, status: failure.reason === 'too-large' ? 'too-large' : 'failed', error: failure.reason || 'failed' });
    else this.index.replace(paperId, { ...base, pages: result.pages, truncated: result.truncated });
  }

  // Before a restore: in-flight work is abandoned and writes nothing.
  pause() {
    this.paused = true;
    this.generation++;
    this.pending.clear();
    this.pendingOnline.clear();
    this.controller.abort();
    this.controller = new AbortController();
  }

  async resume({ rebuild = false } = {}) {
    this.paused = false;
    await this.recheckSandbox();
    if (rebuild && this.index.db) this.index.drop();
    await this.reconcile();
    this.kick();
  }

  async idle() {
    while (this.running) await this.running;
  }

  status() {
    if (this.state === 'off') return { status: 'off' };
    const counts = this.index.db ? this.index.counts() : { indexed: 0, noText: 0, failed: 0, tooLarge: 0, total: 0 };
    if (this.state === 'unavailable') return { status: 'unavailable', reason: this.reason, ...counts, pending: 0 };
    const queued = [...this.pending, ...this.pendingOnline, ...(this.current ? [this.current] : [])];
    const known = new Set(this.index.scopedDocs(queued).map(row => row.paperId));
    const pending = queued.length;
    return { status: pending ? 'indexing' : 'ready', ...counts, pending, total: counts.total + queued.filter((id) => !known.has(id)).length };
  }

  async close() {
    clearInterval(this.timer);
    this.pause();
    await this.idle();
    this.index.close();
  }
}
