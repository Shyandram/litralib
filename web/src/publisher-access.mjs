import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { publisherTarget, maxPublisherBytes } from './publisher-reader.mjs';
import { extractPdfText } from './pi-sources.mjs';
import { publisherLinks, publisherUrl } from '../public/publisher-links.js';
import { elsevierArticle } from './elsevier-article.mjs';
import { paperDoi } from './doi-pdf.mjs';

const failure = (message, status = 422, code = 'PUBLISHER_UNAVAILABLE') => Object.assign(new Error(message), { status, code });
const outage = () => failure('Publisher temporarily unavailable (503).', 422, 'PUBLISHER_OUTAGE');
async function fetchArticle(socketPath, url, signal) {
  const res = await new Promise((resolve, reject) => {
    const req = http.request({ socketPath, method: 'POST', path: '/read', signal, headers: { 'X-Article-URL': url } }, resolve);
    req.on('error', reject);
    req.end();
  });
  const type = res.headers['content-type'];
  if (res.statusCode !== 200 || !['application/pdf', 'text/plain'].includes(type)) {
    res.destroy();
    if (res.statusCode === 503) throw outage();
    if (res.statusCode === 428) throw failure('Complete verification on the publisher site to read in your browser. Your session stays in that browser.', 422, 'PUBLISHER_VERIFICATION_REQUIRED');
    if (res.statusCode === 403) throw failure('Publisher access was denied. Open the article in your browser or check library access.', 422, 'PUBLISHER_ACCESS_DENIED');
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
  outages = new Map();
  constructor(config, { resolve = publisherTarget, download = fetchArticle, extract = extractPdfText, api = elsevierArticle, metadata, now = Date.now } = {}) {
    Object.assign(this, { config, resolve, download, extract, api, metadata, now });
  }
  async target(paper, key, signal) {
    if (this.lastTarget?.key === key && this.lastTarget.until > this.now()) return this.lastTarget.url;
    let url;
    try { url = await this.resolve(paper, signal); }
    catch { throw failure('Could not resolve the DOI. Open the DOI or check your library.'); }
    if (!url) throw failure('This publisher link is unsupported. Check the DOI or official article URL.');
    this.lastTarget = { key, url, until: this.now() + 60000 };
    return url;
  }
  async retrieve(url, signal) {
    const host = new URL(url).hostname;
    if (host === 'www.sciencedirect.com') {
      // Interactive website access stays in the reader's own browser.
      const apiKey = this.config.elsevierApiKey;
      const doc = apiKey && await this.api(url, apiKey, signal);
      if (doc) return doc;
      const message = apiKey
        ? 'The Elsevier API did not return matching full text. Open ScienceDirect in your browser.'
        : 'Open ScienceDirect in your browser. Automatic reading requires authorized Elsevier API access.';
      throw failure(message, 422, 'PUBLISHER_BROWSER_REQUIRED');
    }
    const remaining = (this.outages.get(host) || 0) - this.now();
    if (remaining > 0) throw Object.assign(outage(), { retryAfterSeconds: Math.ceil(remaining / 1000) });
    try {
      return await this.download(this.config.publisherSocket, url, signal);
    } catch (error) {
      if (error.code === 'PUBLISHER_OUTAGE') {
        error.retryAfterSeconds = 60;
        this.outages.set(host, this.now() + error.retryAfterSeconds * 1000);
      }
      throw error;
    }
  }
  async get(paper) {
    const key = JSON.stringify([paper.id, paperDoi(paper), publisherUrl(paper.url)]);
    if (this.cached?.key === key) return this.cached;
    if (this.pending) {
      if (this.pending.key === key) return this.pending.promise;
      throw failure('Publisher reader busy. Try again shortly.', 429);
    }
    const promise = this.load(paper, key);
    this.pending = { key, promise };
    try { return await promise; }
    finally { this.pending = null; }
  }
  async load(paper, key) {
    const signal = AbortSignal.timeout(65000);
    let url;
    try {
      url = await this.target(paper, key, signal);
      const doc = await this.retrieve(url, signal);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.cached = null; }, 300000);
      this.timer.unref();
      return this.cached = { ...doc, key, url };
    } catch (error) {
      const result = error.status ? error : failure('Could not reach the publisher reader. Check the local Firefox service.');
      const doi = paperDoi(paper);
      if (url || doi) {
        // Older records may have only a publisher URL. Resolve the identifier
        // on demand for institutional links, leaving the stored record alone.
        const find = !doi && this.metadata && (this.config.libKeyId || this.config.openUrlResolver);
        let record = paper;
        if (find) {
          try { record = await this.metadata(url); }
          catch { /* A registry outage must not hide the official article link. */ }
        }
        result.details = { url: url || 'https://doi.org/' + doi, ...publisherLinks(record || paper, this.config) };
        if (result.retryAfterSeconds) result.details.retryAfterSeconds = result.retryAfterSeconds;
      }
      throw result;
    }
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
    return { url: doc.url, format: doc.format ?? (doc.type === 'application/pdf' ? 'pdf' : 'html'), page, count: pages.length, text: pages[page - 1].slice(0, 32000), truncated: pages[page - 1].length > 32000 };
  }
}
