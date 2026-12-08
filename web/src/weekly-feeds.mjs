import { isIP } from 'node:net';
import { SaxesParser } from 'saxes';
import { arxivIdFrom } from './metadata-plugins.mjs';
import { requestPublicHttps } from './public-https.mjs';

export const WEEKLY_SOURCE_LIMIT = 12;
// Release feeds of large projects (full notes in every entry) and busy arXiv listings run to about 2 MB.
export const WEEKLY_FEED_MAX_BYTES = 4 * 1024 * 1024;
const MAX_BYTES = WEEKLY_FEED_MAX_BYTES;
const TRACKING = /^(?:utm_.+|fbclid|gclid|mc_cid|mc_eid)$/i;
const cut = (value, limit) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '');
const invalid = (message) => Object.assign(new Error(message), { status: 400, code: 'INVALID_WEEKLY_SOURCES' });

function publicLink(value, base) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return null;
  try {
    const url = new URL(value.trim(), base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    if (!url.hostname.includes('.') || isIP(url.hostname) || /\.(?:localhost|local|internal)\.?$/i.test(url.hostname)) return null;
    return url;
  } catch { return null; }
}

function feedUrl(value, base) {
  const url = publicLink(value, base);
  return url?.protocol === 'https:' ? url : null;
}

export function weeklySourceUrl(source) {
  return source.type === 'github' ? source.url + '/releases.atom' : source.url;
}

export function validateWeeklySources(input) {
  if (!Array.isArray(input) || input.length > WEEKLY_SOURCE_LIMIT) throw invalid('Keep at most ' + WEEKLY_SOURCE_LIMIT + ' research update sources.');
  const names = new Set(), urls = new Set();
  return input.map((source) => {
    const name = cut(source?.name, 61);
    const type = source?.type;
    const url = feedUrl(source?.url);
    if (!name || name.length > 60 || names.has(name.toLowerCase())) throw invalid('Give each source a unique name of 1–60 characters.');
    if (!['feed', 'github'].includes(type)) throw invalid('Choose RSS / Atom or GitHub releases for each source.');
    if (!url || url.hash) throw invalid('Use a public HTTPS feed or repository URL without credentials or a fragment.');
    if (type === 'github') {
      if (url.hostname !== 'github.com' || url.search || !/^\/[a-z\d][a-z\d-]*\/[a-z\d_.-]+\/?$/i.test(url.pathname)) {
        throw invalid('Use a public GitHub repository URL, for example https://github.com/owner/project.');
      }
      url.pathname = url.pathname.replace(/\/$/, '').toLowerCase();
    }
    const clean = { type, name, url: url.href };
    const endpoint = weeklySourceUrl(clean);
    if (urls.has(endpoint)) throw invalid('A research update feed can only be added once.');
    names.add(name.toLowerCase());
    urls.add(endpoint);
    return clean;
  });
}

export async function readWeeklyFeed(raw, { signal, request = requestPublicHttps } = {}) {
  const timeout = AbortSignal.timeout(8000);
  signal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let url = feedUrl(raw);
  for (let redirects = 0; url && redirects <= 3; redirects++) {
    const response = await request(url, { signal, headers: {
      Accept: 'application/atom+xml, application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.3',
      'User-Agent': 'LitraLib (weekly research updates)',
    } });
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      response.destroy();
      url = feedUrl(response.headers.location, url);
      continue;
    }
    if (response.statusCode !== 200 || Number(response.headers['content-length']) > MAX_BYTES) {
      response.destroy();
      throw new Error('The source did not return a readable feed within 4 MB.');
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) {
        response.destroy();
        throw new Error('The source feed exceeds 4 MB.');
      }
      chunks.push(chunk);
    }
    return { xml: Buffer.concat(chunks).toString('utf8'), url: url.href };
  }
  throw new Error('The feed redirected outside public HTTPS or too many times.');
}

function canonicalLink(value, base) {
  const url = publicLink(value, base);
  if (!url) return '';
  const arxiv = arxivIdFrom(url.href);
  if (arxiv) return 'https://arxiv.org/abs/' + arxiv;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING.test(key)) url.searchParams.delete(key);
  }
  return url.href;
}

const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function htmlText(value) {
  return value.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#x[\da-f]+|#\d+);/gi, (whole, entity) => {
      const key = entity.toLowerCase();
      if (Object.hasOwn(HTML_ENTITIES, key)) return HTML_ENTITIES[key];
      const code = key.startsWith('#x') ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : whole;
    });
}

const ARXIV_LINK = /https?:\/\/(?:(?:export\.)?arxiv\.org\/(?:abs|pdf)\/|(?:dx\.)?doi\.org\/10\.48550\/arxiv\.)(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?(?:\.pdf)?(?=$|[^\p{L}\p{N}_])/giu;

// Read only item fields. Feed markup and DTDs never reach the browser or the model.
export function parseWeeklyFeed(xml, url) {
  const stack = [], rows = [];
  let row, field;
  const parser = new SaxesParser({ xmlns: true });
  parser.on('doctype', () => { throw new Error('Feed DTDs are unsupported.'); });
  parser.on('opentag', (tag) => {
    const name = tag.local.toLowerCase();
    stack.push(name);
    if (stack.length > 48) throw new Error('Feed markup is too deeply nested.');
    if (stack.length === 1 && !['feed', 'rss', 'rdf'].includes(name)) {
      throw new Error('The source is not an RSS or Atom feed.');
    }
    if (['feed/entry', 'rss/channel/item', 'rdf/item'].includes(stack.join('/'))) {
      row = { depth: stack.length, fields: Object.create(null), links: [], markupLinks: [] };
    } else if (row && stack.length === row.depth + 1) {
      field = { name, text: '' };
      if (name === 'link' && tag.attributes.href) {
        row.links.push({ href: tag.attributes.href.value, rel: tag.attributes.rel?.value ?? 'alternate' });
      }
    } else if (field && ['content', 'summary', 'description', 'encoded'].includes(field.name)) {
      if (name === 'a' && tag.attributes.href) row.markupLinks.push(tag.attributes.href.value);
      if (['p', 'div', 'li', 'br'].includes(name)) append(' ');
    }
  });
  const append = (text) => {
    if (field && field.text.length < 16_000 && !stack.includes('script') && !stack.includes('style')) {
      field.text += text.slice(0, 16_000 - field.text.length);
    }
  };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    if (row && stack.length === row.depth + 1 && field) {
      if (field.text.trim() && !Object.hasOwn(row.fields, field.name)) row.fields[field.name] = field.text.trim();
      field = undefined;
    } else if (row && stack.length === row.depth) {
      rows.push(row);
      row = undefined;
    }
    stack.pop();
  });
  parser.write(xml).close();
  return rows.flatMap(({ fields, links, markupLinks }) => {
    const title = cut(htmlText(fields.title ?? ''), 240);
    const content = fields.description || fields.summary || fields.encoded || fields.content || '';
    const rawLinks = [fields.link, ...links.filter(({ rel }) => rel === 'alternate').map(({ href }) => href)];
    const fallback = [fields.guid, fields.id].filter((value) => /^https?:\/\//i.test(value ?? ''));
    const link = [...rawLinks, ...fallback].map((value) => canonicalLink(value, url)).find(Boolean);
    const published = Date.parse(fields.pubdate || fields.published || fields.date || fields.updated);
    if (!title || !link || !Number.isFinite(published)) return [];
    const references = [...new Set([
      ...links.filter(({ rel }) => rel === 'related').map(({ href }) => arxivIdFrom(href)),
      ...markupLinks.map(arxivIdFrom),
      ...[...content.matchAll(ARXIV_LINK)].map(([href]) => arxivIdFrom(href)),
    ].filter(Boolean))];
    const arxiv = arxivIdFrom(link) || (references.length === 1 ? references[0] : '');
    const discussion = canonicalLink(fields.comments, url);
    return [{ title, url: link, excerpt: cut(htmlText(content), 700), published: new Date(published).toISOString(), arxiv, discussion }];
  });
}
