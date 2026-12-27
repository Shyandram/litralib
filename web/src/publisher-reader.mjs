import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { requestPublicHttps } from './public-https.mjs';
import { paperDoi } from './doi-pdf.mjs';
import { publisherUrl } from '../public/publisher-links.js';
export { publisherUrl };

export const maxPublisherBytes = 50 * 1024 * 1024;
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
  if (/are you a robot\?|complet(?:e|ing) the captcha challenge|(?:confirm|verify) (?:that )?you are (?:a )?human/i.test(banner)) {
    return { url: location.href, verification: true };
  }
  const status = performance.getEntriesByType('navigation')[0]?.responseStatus;
  if (status === 503 ||
      /^(?:error[: ]+)?(?:503[: -]+)?service unavailable/im.test(banner)) {
    return { url: location.href, unavailable: true };
  }
  if (/unusual traffic detected|access denied/i.test(banner)) return { url: location.href, denied: true };
  if (/^just a moment/i.test(document.title)) return { url: location.href, challenge: true };
  if ([401, 403, 418].includes(status)) return { url: location.href, denied: true };
  const springer = ['www.nature.com', 'link.springer.com'].includes(location.hostname);
  if (springer && /this is a preview of subscription content|purchase this article to access|you do not have access to this article/i.test(text)) {
    return { url: location.href, preview: true };
  }
  const pdf = document.querySelector('meta[name="citation_pdf_url"]')?.content ||
    document.querySelector('a[data-track-action="download pdf"],a[href*="/stamp/stamp.jsp"],a[href*="/doi/pdf/"],a[href*="/content/pdf/"]')?.href;
  // Springer previews can include a long structured abstract and a full bibliography.
  // Require substantial visible paragraphs in actual article sections for HTML.
  const selector = springer ? '.c-article-body section, article section[data-title], .c-article-section'
    : '.full-text-view, .article__body, .article-body, .article-section__content, .document-text, article section, .article-text, .Body';
  const blocks = [...document.querySelectorAll(selector)].filter(n => n.getClientRects().length && !n.parentElement?.closest(selector));
  let body;
  if (springer) {
    const sections = blocks.filter(n => {
      const title = n.dataset.title || n.querySelector('h2')?.innerText || '';
      return title && !/^(?:abstract|summary|references|bibliography|related|similar|access|recommended|author information|about this article|acknowledg|rights|supplementary|additional information)/i.test(title.trim());
    });
    body = sections.map(n => n.innerText).join('\n').trim();
    if (!sections.some(n => n.querySelector('p') && n.innerText.length >= 500)) body = '';
  } else {
    body = blocks.map(n => n.innerText).filter(Boolean).join('\n').trim();
    if (!/\b(introduction|methods|results|conclusion)\b/i.test(body)) body = '';
  }
  return {
    url: location.href, pdf: pdf ? new URL(pdf, location.href).href : '',
    body: body.length >= 2500 ? body.slice(0, 1_000_000) : '',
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
    if (new URL(target).hostname === 'www.sciencedirect.com') return { error: 428 };
    const entry = this.domain && !target.startsWith('https://journals.plos.org/') ? 'https://go.openathens.net/redirector/' + this.domain + '?url=' + encodeURIComponent(target) : target;
    await this.start();
    await this.command(this.session + '/url', { url: entry });
    const origin = new URL(target).origin;
    let page;
    for (let i = 0; i < 36; i++) {
      await delay(500);
      page = await this.js('return (' + article + ')()');
      if (page.preview) return null;
      if (page.verification) return { error: 428 };
      if (page.denied) return { error: 403 };
      // Allow a short transition, never interact with a verification challenge.
      if (page.challenge) {
        if (i >= 3) return { error: 428 };
        continue;
      }
      if (page.unavailable) return { error: new URL(page.url).origin === origin ? 503 : 502 };
      if (publisherUrl(page.url) === target && (page.pdf || page.body)) break;
    }
    if (publisherUrl(page.url) !== target) return null;
    if (page.body && origin === 'https://dl.acm.org') return { bytes: Buffer.from(page.body), type: 'text/plain' };
    const springer = ['https://www.nature.com', 'https://link.springer.com'].includes(origin);
    if (page.pdf && new URL(page.pdf).origin === origin && (!springer || publisherUrl(page.pdf) === target)) {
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
