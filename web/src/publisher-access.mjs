import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { publisherTarget, maxPublisherBytes } from './publisher-reader.mjs';
import { extractPdfText } from './pi-sources.mjs';
import { paperDoi } from './doi-pdf.mjs';

const failure = (message, status = 422) => Object.assign(new Error(message), { status, code: 'PUBLISHER_UNAVAILABLE' });
async function fetchArticle(socketPath, url, signal) {
  const res = await new Promise((resolve, reject) => {
    const req = http.request({ socketPath, method: 'POST', path: '/read', signal, headers: { 'X-Article-URL': url } }, resolve);
    req.on('error', reject);
    req.end();
  });
  const type = res.headers['content-type'];
  if (res.statusCode !== 200 || !['application/pdf', 'text/plain'].includes(type)) {
    res.destroy();
    if (res.statusCode === 503) throw failure('The publisher reports a service outage (503). Try the official link later.');
    if (res.statusCode === 403) throw failure('The publisher requires browser verification or denied access. Open the official article link.');
    if (res.statusCode === 429) throw failure('Publisher reader busy. Try again shortly.', 429);
    throw failure('The publisher did not provide full text. Check institutional sign-in or try the official article link.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of res) {
    if ((size += chunk.length) > maxPublisherBytes) throw failure('Publisher file exceeds the size limit.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.length || (type === 'application/pdf' && bytes.subarray(0, 5).toString() !== '%PDF-')) throw failure('Invalid publisher file.');
  return { type, bytes };
}

// Only one recent document in memory. Licensed articles never enter the shared search index.
export class PublisherAccess {
  constructor(config, { resolve = publisherTarget, download = fetchArticle, extract = extractPdfText } = {}) {
    Object.assign(this, { config, resolve, download, extract });
  }
  async get(paper) {
    const key = JSON.stringify([paper.id, paperDoi(paper), paper.url]);
    if (this.cached?.key === key) return this.cached;
    if (this.pending) {
      if (this.pending.key === key) return this.pending.promise;
      throw failure('Publisher reader busy. Try again shortly.', 429);
    }
    const signal = AbortSignal.timeout(65000);
    const promise = (async () => {
      const url = await this.resolve(paper, signal);
      if (!url) throw failure('This publisher link is unsupported. Check the DOI or official article URL.');
      const doc = await this.download(this.config.publisherSocket, url, signal);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.cached = null; }, 300000);
      this.timer.unref();
      return this.cached = { ...doc, key, url };
    })();
    this.pending = { key, promise };
    try { return await promise; }
    catch (error) { throw error.status ? error : failure('Could not reach the publisher reader. Check the local Firefox service.'); }
    finally { this.pending = null; }
  }
  async pages(doc) {
    if (doc.type === 'text/plain') return doc.bytes.toString().match(/[\s\S]{1,8000}/gu) || [];
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'publisher-'));
    try {
      const filename = path.join(directory, 'article.pdf');
      await fs.writeFile(filename, doc.bytes, { mode: 0o600 });
      return (await this.extract(filename, { config: this.config, signal: AbortSignal.timeout(30000) })).pages;
    } finally { await fs.rm(directory, { recursive: true, force: true }); }
  }
  async read(paper, page) {
    const doc = await this.get(paper);
    doc.pages ??= this.pages(doc);
    const pages = await doc.pages.catch(() => { doc.pages = null; throw failure('PDF text extraction failed. Open the publisher document in the library.'); });
    if (page > pages.length) throw failure('Page outside document.', 400);
    return { url: doc.url, format: doc.type === 'application/pdf' ? 'pdf' : 'html', page, count: pages.length, text: pages[page - 1].slice(0, 32000), truncated: pages[page - 1].length > 32000 };
  }
}
