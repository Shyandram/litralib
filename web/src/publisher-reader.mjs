import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { requestPublicHttps } from './public-https.mjs';
import { paperDoi } from './doi-pdf.mjs';

export const maxPublisherBytes = 50 * 1024 * 1024;
const sites = new Map([
  ['ieeexplore.ieee.org', /^\/document\/\d+\/?$/],
  ['dl.acm.org', /^\/doi\/10\.1145\/[\w.-]+$/],
  ['link.springer.com', /^\/(?:chapter|article)\/10\.\d+\/[\w.()-]+$/],
  ['www.nature.com', /^\/articles\/[\w.-]+$/],
  ['www.sciencedirect.com', /^\/science\/article\/pii\/[a-z0-9]+$/i],
  ['journals.plos.org', /^\/plos[a-z]+\/article$/],
  ['onlinelibrary.wiley.com', /^\/doi\/10\.\d+\/[\w.-]+$/],
]);

export function publisherUrl(raw) {
  try {
    if (typeof raw !== 'string' || raw.length > 1500) return '';
    const u = new URL(raw);
    if (!['http:', 'https:'].includes(u.protocol) || u.port || u.username || u.password) return '';
    if (u.hostname === 'linkinghub.elsevier.com' && /^\/retrieve\/pii\/[a-z0-9]+$/i.test(u.pathname)) {
      return 'https://www.sciencedirect.com/science/article/pii/' + u.pathname.split('/').pop();
    }
    if (u.hostname === 'www.sciencedirect.com') {
      u.pathname = u.pathname.replace(/^\/science\/article\/abs\/pii\//, '/science/article/pii/');
    }
    if (u.hostname === 'www.nature.com') {
      u.pathname = u.pathname.replace(/\.pdf$/i, '');
    }
    if (u.hostname === 'link.springer.com') {
      u.pathname = u.pathname.replace(/^\/content\/pdf\/(10\.\d+\/[\w.()-]+)\.pdf$/i, '/$1');
    }
    if (u.hostname === 'link.springer.com' && /^\/10\.\d+\//.test(u.pathname)) {
      u.pathname = (u.pathname.includes('_') ? '/chapter' : '/article') + u.pathname;
    }
    if (!sites.get(u.hostname)?.test(u.pathname)) return '';
    const url = 'https://' + u.hostname + u.pathname.replace(/\/$/, '');
    if (u.hostname !== 'journals.plos.org') return url;
    const id = u.searchParams.get('id');
    return /^10\.1371\/journal\.[a-z]+\.\d+$/.test(id) ? url + '?id=' + id : '';
  } catch { return ''; }
}

export async function publisherTarget(paper, signal, request = requestPublicHttps) {
  const doi = paperDoi(paper);
  const saved = publisherUrl(paper.url);
  if (!doi) return saved;
  if (saved && paperDoi({ url: saved }) === doi) return saved;
  if (doi.startsWith('10.1371/journal.pone.')) return publisherUrl('https://journals.plos.org/plosone/article?id=' + doi);
  const response = await request(new URL('https://doi.org/' + doi), { signal, headers: { Accept: 'text/html' } });
  response.destroy();
  return [301,302,303,307,308].includes(response.statusCode) ? publisherUrl(response.headers.location) : '';
}

// Runs inside an isolated Firefox tab. Only visible article sections are returned.
// The publisher may deliver a sign-in page, paywall or challenge instead of text.
function article() {
  const text = document.body?.innerText || '';
  const banner = document.title + '\n' + text.slice(0, 600);
  if (/are you a robot\?|complet(?:e|ing) the captcha challenge|confirm you are a human/i.test(banner)) {
    return { url: location.href, verification: true };
  }
  if (performance.getEntriesByType('navigation')[0]?.responseStatus === 503 ||
      /^(?:error[: ]+)?(?:503[: -]+)?service unavailable/im.test(banner)) {
    return { url: location.href, unavailable: true };
  }
  if (location.hostname === 'www.sciencedirect.com' && location.pathname.startsWith('/science/article/abs/')) {
    return { url: location.href, abstractOnly: true };
  }
  const pdf = document.querySelector('meta[name="citation_pdf_url"]')?.content ||
    document.querySelector('a[data-track-action="download pdf"],a[href*="/stamp/stamp.jsp"],a[href*="/doi/pdf/"],a[href*="/content/pdf/"]')?.href;
  const selector = '.full-text-view, .c-article-body, .article__body, .article-body, .article-section__content, .document-text, article section, .article-text, .Body, .c-article-section__content';
  const blocks = [...document.querySelectorAll(selector)];
  const body = blocks.filter(n => n.getClientRects().length && !n.parentElement?.closest(selector))
    .map(n => n.innerText).filter(Boolean).join('\n').trim();
  return {
    url: location.href, pdf: pdf ? new URL(pdf, location.href).href : '',
    body: body.length >= 2500 && /\b(introduction|methods|results|conclusion)\b/i.test(body) ? body.slice(0, 1_000_000) : '',
    challenge: /just a moment|verify you are human|unusual traffic detected|access denied/i.test(banner),
  };
}

// Retrieve the same-origin PDF linked by the article, never a URL supplied by an agent.
async function pdfBytes(link, limit) {
  const r = await fetch(link, { mode: 'same-origin', credentials: 'same-origin', signal: AbortSignal.timeout(25000) });
  if (!r.ok || !/^application\/(pdf|octet-stream)\b/i.test(r.headers.get('content-type') || '') ||
      Number(r.headers.get('content-length')) > limit) { await r.body?.cancel(); return ''; }
  const reader = r.body.getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if ((length += value.length) > limit) { await reader.cancel(); return ''; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') return '';
  const parts = [];
  for (let i = 0; i < bytes.length; i += 24576) parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  return parts.join('');
}

export class PublisherBrowser {
  constructor({ domain, driver = 'geckodriver' }) {
    if (domain && !/^[a-z0-9.-]+$/i.test(domain)) throw new Error('Invalid OpenAthens domain');
    this.domain = domain;
    this.driver = driver;
  }
  async command(path, data, method = 'POST') {
    const r = await fetch(this.base + path, {
      method, redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: data && JSON.stringify(data), signal: AbortSignal.timeout(32000),
    });
    if (!r.ok) { await r.body?.cancel(); throw new Error('Browser command failed'); }
    return (await r.json()).value;
  }
  async start() {
    if (this.session) return;
    const child = this.child = spawn(this.driver, ['--host', '127.0.0.1', '--port', '0'], { stdio: ['ignore','pipe','pipe'] });
    this.base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Driver startup timed out')), 8000);
      const read = data => {
        const port = /Listening on 127\.0\.0\.1:(\d+)/.exec(data.toString())?.[1];
        if (port) { clearTimeout(timer); resolve('http://127.0.0.1:' + port); }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.once('error', reject);
      child.once('exit', () => { clearTimeout(timer); reject(new Error('Driver exited')); });
    });
    const { sessionId } = await this.command('/session', { capabilities: { alwaysMatch: { browserName: 'firefox', pageLoadStrategy: 'eager' } } });
    this.session = '/session/' + sessionId;
    await this.command(this.session + '/timeouts', { pageLoad: 18000, script: 29000 });
  }
  async close() {
    if (this.session) await this.command(this.session, undefined, 'DELETE').catch(() => {});
    this.child?.kill();
    this.child = this.session = null;
  }
  js(script, ...args) { return this.command(this.session + '/execute/sync', { script, args }); }

  async read(target) {
    if (!target || publisherUrl(target) !== target) throw new Error('Unsupported publisher');
    const entry = this.domain && !target.startsWith('https://journals.plos.org/') ? 'https://go.openathens.net/redirector/' + this.domain + '?url=' + encodeURIComponent(target) : target;
    await this.start();
    await this.command(this.session + '/url', { url: entry });
    const origin = new URL(target).origin;
    let page;
    for (let i = 0; i < 36; i++) {
      await delay(500);
      page = await this.js('return (' + article + ')()');
      if (page.abstractOnly) return null;
      if (page.verification) return { error: 428 };
      if (page.unavailable) return { error: new URL(page.url).origin === origin ? 503 : 502 };
      if (publisherUrl(page.url) === target && (page.pdf || page.body)) break;
    }
    if (page.challenge) return { error: 403 };
    if (publisherUrl(page.url) !== target) return null;
    if (page.body && origin === 'https://dl.acm.org') return { bytes: Buffer.from(page.body), type: 'text/plain' };
    if (page.pdf && new URL(page.pdf).origin === origin) {
      let link = page.pdf;
      if (new URL(link).pathname === '/stamp/stamp.jsp') {
        await this.command(this.session + '/url', { url: link });
        link = '';
        for (let i = 0; i < 12 && !link; i++) {
          link = await this.js('return document.querySelector("iframe[src*=getPDF]")?.src || ""');
          if (!link) await delay(250);
        }
      }
      if (link && new URL(link).origin === origin && /pdf/i.test(new URL(link).pathname)) {
        const data = await this.js('return (' + pdfBytes + ')(...arguments)', link, maxPublisherBytes).catch(() => '');
        const bytes = Buffer.from(data || '', 'base64');
        if (bytes.length <= maxPublisherBytes && bytes.subarray(0,5).toString() === '%PDF-') return { bytes, type: 'application/pdf' };
      }
    }
    return page.body ? { bytes: Buffer.from(page.body), type: 'text/plain' } : null;
  }
}
