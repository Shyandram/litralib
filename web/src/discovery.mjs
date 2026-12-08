import { isIP } from 'node:net';
import { searchLibrary } from '../public/library-search.js';
import { parseAuthorNames } from '../public/author-search.js';
import { arxivIdFrom } from './metadata-plugins.mjs';

export const GUEST_CATALOG_MODES = ['external', 'selected', 'all'];
export const PAPER_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const GENERAL_PROVIDERS = ['openAlex', 'crossref', 'semanticScholar', 'dblp'];
const BIBLIOGRAPHY = ['title', 'authors', 'abstract', 'year', 'journal', 'booktitle', 'volume', 'number', 'pages', 'publisher', 'issn'];
const TYPES = new Set(['article', 'book', 'inbook', 'incollection', 'inproceedings', 'phdthesis', 'mastersthesis', 'preprint', 'misc']);

export function normalizeGuestCatalog(input) {
  const selected = Array.isArray(input?.paperIds) ? input.paperIds : [];
  const folders = Array.isArray(input?.folders) ? input.folders : [];
  return {
    mode: GUEST_CATALOG_MODES.includes(input?.mode) ? input.mode : 'external',
    paperIds: [...new Set(selected.filter(value => typeof value === 'string' && PAPER_ID.test(value)).map(value => value.toLowerCase()))].slice(0, 20_000),
    folders: [...new Set(folders.filter(value => typeof value === 'string' && value.trim() && value.length <= 100))].slice(0, 2_000),
  };
}

export function parseDoi(input = '') {
  if (typeof input !== 'string') return '';
  const raw = input.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  let value;
  try { value = decodeURIComponent(raw); } catch { value = raw; }
  return /^10\.\d{4,9}\/[^\s?#]+$/i.test(value) ? value : '';
}

function doiFromQuery(input, link) {
  if (!link) return parseDoi(input);
  const direct = parseDoi(link);
  if (direct) return direct;
  return parseDoi(new URL(link).pathname.match(/\/(10\.\d{4,9}\/.+)$/i)?.[1]);
}

export function isDiscoveryIdentifier(query) {
  const link = webLink(query);
  return Boolean(link || arxivIdFrom(query) || doiFromQuery(query, link));
}

function webLink(input) {
  if (!input) return '';
  try {
    const { protocol, username, password, hostname, port, pathname } = new URL(input);
    if (!['https:', 'http:'].includes(protocol) || username || password || port || !hostname.includes('.')
      || isIP(hostname) || /\.(?:local|internal|localhost|test|invalid|lan)$/i.test(hostname)) return '';
    return `${protocol}//${hostname}${pathname}`;
  } catch { return ''; }
}

export function bibliographyRecord(paper, source = 'library') {
  const fields = Object.fromEntries(BIBLIOGRAPHY.map(field => [field, typeof paper[field] === 'string' ? paper[field] : '']));
  const doi = parseDoi(paper.doi || '');
  const arxiv = arxivIdFrom(paper.arxiv || '');
  const doiUrl = doi ? `https://doi.org/${doi.split('/').map(encodeURIComponent).join('/')}` : '';
  const arxivUrl = arxiv ? `https://arxiv.org/abs/${arxiv}` : '';
  // Only provider records supply general links to the anonymous interface.
  // A member's URL can be a private document address even in a published record.
  const publisherUrl = source === 'library' ? '' : webLink(paper.url);
  const pdfUrl = source === 'openAlex' ? webLink(paper.pdfUrl) : '';
  const openAlexId = source === 'openAlex' && /^W\d{1,18}$/.test(paper.openAlexId ?? '') ? paper.openAlexId : '';
  const citationCount = openAlexId && Number.isSafeInteger(paper.citationCount) && paper.citationCount >= 0 ? paper.citationCount : null;
  return {
    ...fields, type: TYPES.has(paper.type) ? paper.type : 'misc', doi, arxiv, source,
    ...(source === 'library' ? { id: paper.id } : {}),
    ...(openAlexId ? { openAlexId, citationCount, retrievedAt: paper.retrievedAt, pdfUrl } : {}),
    url: doiUrl || arxivUrl || publisherUrl,
    links: [
      ...(doiUrl ? [{ label: 'DOI', url: doiUrl }] : []),
      ...(arxivUrl ? [{ label: 'arXiv', url: arxivUrl }, { label: 'PDF', url: `https://arxiv.org/pdf/${arxiv}` }] : []),
      ...(publisherUrl && ![doiUrl, arxivUrl].includes(publisherUrl) ? [{ label: 'Paper page', url: publisherUrl }] : []),
      ...(pdfUrl && !arxivUrl ? [{ label: 'PDF', url: pdfUrl }] : []),
    ],
  };
}

function distinctRecords(records) {
  const doi = new Set(), arxiv = new Set(), known = new Set();
  return records.filter(record => {
    const id = record.doi.toLowerCase();
    const arxivId = record.arxiv.toLowerCase();
    // A DOI identifies a publication version. It wins over a linked arXiv ID.
    if (id ? doi.has(id) : arxiv.has(arxivId) || known.has(record.url)) return false;
    if (id) doi.add(id);
    if (arxivId && (!id || id.startsWith('10.48550/arxiv.'))) arxiv.add(arxivId);
    if (record.url) known.add(record.url);
    return true;
  });
}

export async function discoverPapers({ params, getLibrary, plugins, lookup, admitOnline }) {
  const q = (params.get('q') ?? '').trim().slice(0, 400);
  const source = params.get('source') ?? 'all';
  const author = (params.get('author') ?? '').trim().slice(0, 160).normalize('NFKC').toLocaleLowerCase();
  const validNumber = (key, fallback, maximum) => {
    const raw = params.get(key);
    if (raw === null || !/^\d+$/.test(raw)) return fallback;
    return Math.min(maximum, Number(raw));
  };
  const limit = Math.max(1, validNumber('limit', 20, 100));
  const offset = validNumber('offset', 0, 20_100);
  if (!['all', 'library', 'online'].includes(source)) throw Object.assign(new Error('Choose a search source.'), { status: 400 });
  const link = webLink(q), arxiv = arxivIdFrom(q), doi = doiFromQuery(q, link);
  const work = link?.match(/^https?:\/\/openalex\.org\/(W\d{1,18})\/?$/i)?.[1]?.toUpperCase();
  const matches = row => arxiv ? row.arxiv.toLowerCase() === arxiv.toLowerCase() : doi ? row.doi.toLowerCase() === doi.toLowerCase() : !link || row.links.some(item => item.url === link);
  const searchByAuthor = row => !author || parseAuthorNames(row.authors).some(item => item.name.normalize('NFKC').toLocaleLowerCase() === author);
  let external = [], coverage = [];
  if (source !== 'library' && !author && (arxiv || doi || q.length >= 2)) {
    const selected = (work ? ['openAlex'] : arxiv ? ['arxiv'] : GENERAL_PROVIDERS.filter(provider => provider !== 'dblp' || !link || doi)).filter(provider => plugins[provider]?.enabled);
    if (selected.length) {
      const release = admitOnline();
      try {
        const found = await Promise.allSettled(selected.map(provider => Promise.resolve().then(() => lookup(provider, plugins[provider], work ? { openAlexId: work } : arxiv ? { arxiv } : doi ? { doi } : { title: link || q }))));
        coverage = selected.map((provider, index) => ({
          provider, status: found[index].status === 'fulfilled' ? 'preview' : 'unavailable',
        }));
        external = found.flatMap((result, index) => result.status === 'fulfilled'
          ? result.value.map(row => bibliographyRecord(row, selected[index])).filter(row => row.title && (work ? row.openAlexId === work : matches(row))) : []);
      } finally { release(); }
    }
  }
  const holdings = source === 'online' ? [] : getLibrary().flatMap(paper => {
    const row = bibliographyRecord(paper);
    return searchByAuthor(row) && (matches(row) || link && webLink(paper.url) === link) ? [row] : [];
  });
  const exact = params.get('exact') === '1' && q;
  const phraseMatches = row => ['title', 'abstract', 'authors'].some(key =>
    row[key]?.normalize('NFKC').toLocaleLowerCase().includes(q.normalize('NFKC').toLocaleLowerCase()));
  const local = arxiv || doi || link ? holdings : exact ? holdings.filter(phraseMatches) : searchLibrary(holdings, q, { rank: true });
  if (exact && !arxiv && !doi && !link) external = external.filter(phraseMatches);
  const results = distinctRecords([...local, ...external]);
  return { results: results.slice(offset, offset + limit), total: results.length, offset, limit, coverage };
}
