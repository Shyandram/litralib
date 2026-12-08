import { arxivIdFrom, mapOpenAlexWork } from './metadata-plugins.mjs';

const WORK_ID = /^W\d{1,18}$/;
const AUTHOR_ID = /^A\d{1,18}$/;
const DOI = /^10\.\d{4,9}\/[^\s,#?|]+$/i;
const VALID_AUTHOR = /^(?:\d{4}-){3}\d{3}[\dX]$/i;
const day = 24 * 60 * 60 * 1000;
const clean = (value, length = 300) => typeof value === 'string' ? value.trim().slice(0, length) : '';
const identifier = (value, pattern) => {
  const id = clean(value).replace(/^https:\/\/openalex\.org\//i, '').toUpperCase();
  return pattern.test(id) ? id : '';
};

export const openAlexWorkId = value => identifier(value, WORK_ID);
export const openAlexAuthorId = value => identifier(value, AUTHOR_ID);
const doiValue = value => clean(value).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').toLowerCase();

export function orcidId(value) {
  const id = clean(value).replace(/^https?:\/\/orcid\.org\//i, '').toUpperCase();
  if (!VALID_AUTHOR.test(id)) return '';
  const digits = id.replaceAll('-', '');
  const total = [...digits.slice(0, -1)].reduce((sum, digit) => (sum + Number(digit)) * 2, 0);
  const check = (12 - total % 11) % 11;
  return digits.at(-1) === (check === 10 ? 'X' : String(check)) ? id : '';
}

export function openAlexAuthorships(item) {
  if (!Array.isArray(item?.authorships)) return [];
  const identifiers = new Map();
  for (const row of item.authorships) {
    const id = orcidId(row.author?.orcid);
    if (id) identifiers.set(id, (identifiers.get(id) ?? 0) + 1);
  }
  return item.authorships.slice(0, 1000).flatMap((row, index) => {
    const name = clean(row?.raw_author_name || row?.author?.display_name);
    if (!name) return [];
    const orcid = orcidId(row.author?.orcid);
    return [{
      name, openAlexId: openAlexAuthorId(row.author?.id), orcid: identifiers.get(orcid) === 1 ? orcid : '',
      institutions: (Array.isArray(row.institutions) ? row.institutions : []).slice(0, 25).map(item => clean(item?.display_name)).filter(Boolean),
      position: index + 1,
    }];
  });
}

function hasDoi(work, doi) {
  return doiValue(work?.doi || work?.ids?.doi) === doi || (work?.locations ?? []).some(location => doiValue(location?.doi) === doi);
}

function hasArxiv(work, arxiv) {
  return hasDoi(work, `10.48550/arxiv.${arxiv}`) || [work?.primary_location, ...(work?.locations ?? [])].some(location => arxivIdFrom(location?.landing_page_url).toLowerCase() === arxiv);
}

const citedWorks = raw => [...new Set((Array.isArray(raw?.referenced_works) ? raw.referenced_works : []).map(openAlexWorkId).filter(Boolean))];
const validCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const resultRows = payload => Array.isArray(payload?.results) ? payload.results : [];
const iso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';

export class OpenAlexReferences {
  constructor({ settings, fetcher = globalThis.fetch, now = Date.now } = {}) {
    this.settings = settings;
    this.fetcher = fetcher;
    this.now = now;
    this.cache = new Map();
    this.fetchedAt = new WeakMap();
    this.matched = new Map();
  }

  async request(entity, params) {
    const plugin = this.settings();
    if (!plugin?.enabled) return null;
    const url = new URL(`https://api.openalex.org/${entity}`);
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
    }
    const key = url.href;
    const previous = this.cache.get(key);
    if (previous && previous.until > this.now()) return previous.result;
    const headers = { Accept: 'application/json', ...(plugin.apiKey ? { Authorization: `Bearer ${plugin.apiKey}` } : {}) };
    const result = (async () => {
      const response = await this.fetcher(url, { headers, signal: AbortSignal.timeout(10_000), redirect: 'error' });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('OpenAlex is unavailable.');
      const payload = await response.json();
      const timestamp = new Date(this.now()).toISOString();
      for (const row of [payload, ...resultRows(payload)]) if (row && typeof row === 'object') this.fetchedAt.set(row, timestamp);
      return payload;
    })();
    if (this.cache.size >= 1000) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(key, { result, until: this.now() + day });
    try { return await result; }
    catch (error) { if (this.cache.get(key)?.result === result) this.cache.delete(key); throw error; }
  }

  workRecord(raw) {
    const record = mapOpenAlexWork(raw);
    return {
      ...record, openAlexId: openAlexWorkId(raw.id), citationCount: validCount(raw.cited_by_count), isReview: raw.type === 'review',
      retrievedAt: this.fetchedAt.get(raw) ?? new Date(this.now()).toISOString(),
      authorships: openAlexAuthorships(raw), published: iso(raw.publication_date),
      pdfUrl: clean(raw.best_oa_location?.pdf_url || raw.primary_location?.pdf_url, 1500),
    };
  }

  async match(record) {
    const id = openAlexWorkId(record.openAlexId);
    const doi = doiValue(record.doi);
    const arxiv = arxivIdFrom(record.arxiv || record.url).toLowerCase();
    if (id) {
      const work = await this.request(`works/${id}`);
      return openAlexWorkId(work?.id) === id ? work : null;
    }
    if (doi && DOI.test(doi)) {
      const payload = await this.request('works', { filter: `doi:${doi}`, per_page: 5 });
      const exact = resultRows(payload).filter(item => openAlexWorkId(item.id) && hasDoi(item, doi));
      return exact.length === 1 ? exact[0] : null;
    }
    if (!arxiv) return null;
    const payload = await this.request('works', { filter: `doi:10.48550/arxiv.${arxiv}`, per_page: 5 });
    const exact = resultRows(payload).filter(item => openAlexWorkId(item.id) && hasArxiv(item, arxiv));
    return exact.length === 1 ? exact[0] : null;
  }

  async inspect(record, { direction = '', offset = 0 } = {}) {
    if (!this.settings()?.enabled) return { status: 'disabled', source: 'OpenAlex' };
    let work;
    try { work = await this.match(record); }
    catch { return { status: 'unavailable', source: 'OpenAlex' }; }
    if (!work) return { status: 'unmatched', source: 'OpenAlex' };
    const id = openAlexWorkId(work.id);
    const references = citedWorks(work).filter(reference => reference !== id);
    const citationCount = validCount(work.cited_by_count);
    const result = {
      status: 'matched', source: 'OpenAlex', retrievedAt: this.fetchedAt.get(work) ?? new Date(this.now()).toISOString(), citationCount,
      openAlexId: id, authorships: openAlexAuthorships(work), referencedCount: references.length,
      work: this.workRecord(work),
      versions: (Array.isArray(work.locations) ? work.locations : []).slice(0, 50).flatMap(location => {
        const doi = doiValue(location.doi), arxiv = arxivIdFrom(location.landing_page_url);
        return doi || arxiv ? [{ doi: DOI.test(doi) ? doi : '', arxiv, version: clean(location.version, 60), venue: clean(location.source?.display_name) }] : [];
      }),
    };
    const cacheKey = this.matchKey(record);
    if (cacheKey) {
      if (this.matched.size >= 5_000) this.matched.delete(this.matched.keys().next().value);
      this.matched.set(cacheKey, { openAlexId: id, citationCount, authorships: result.authorships, retrievedAt: result.retrievedAt });
    }
    if (!['references', 'citations'].includes(direction)) return result;
    const limit = 20;
    const position = Math.min(9980, Math.floor(Math.max(0, Number(offset) || 0) / limit) * limit);
    const knownReferences = direction === 'references' ? references.slice(position, position + limit) : [];
    try {
      let related = [];
      if (direction === 'references' && knownReferences.length) {
        const payload = await this.request('works', { filter: `openalex:${knownReferences.join('|')}`, per_page: limit });
        const byId = new Map(resultRows(payload).map(raw => [openAlexWorkId(raw.id), raw]));
        related = knownReferences.map(key => byId.get(key) ?? { id: key });
      } else if (direction === 'citations' && citationCount !== 0) {
        const payload = await this.request('works', { filter: `cites:${id}`, per_page: limit, page: position / limit + 1 });
        related = resultRows(payload).filter(item => openAlexWorkId(item.id) !== id && citedWorks(item).includes(id));
      }
      result.edges = related.map(raw => ({ direction, from: direction === 'references' ? id : openAlexWorkId(raw.id),
        to: direction === 'references' ? openAlexWorkId(raw.id) : id, work: this.workRecord(raw) }));
      result.nextOffset = (direction === 'references' ? references.length : citationCount ?? 0) > position + limit ? position + limit : null;
    } catch { result.edges = []; result.edgeStatus = 'unavailable'; }
    return result;
  }

  matchKey(record) {
    return openAlexWorkId(record.openAlexId) || doiValue(record.doi) || arxivIdFrom(record.arxiv || record.url).toLowerCase();
  }

  cached(record) { return this.matched.get(this.matchKey(record)); }

  async author(id) {
    const key = openAlexAuthorId(id);
    if (!key || !this.settings()?.enabled) return null;
    const record = await this.request(`authors/${key}`);
    if (openAlexAuthorId(record?.id) !== key) return null;
    return { id: key, name: clean(record.display_name), variants: (record.display_name_alternatives ?? []).slice(0, 30).map(name => clean(name)).filter(Boolean),
      orcid: orcidId(record.orcid), publicationCount: validCount(record.works_count), citationCount: validCount(record.cited_by_count), source: 'OpenAlex', retrievedAt: new Date(this.now()).toISOString() };
  }

  async search(q, { fromYear, toYear, authorId, cursor = '' } = {}) {
    const plugin = this.settings();
    if (!plugin?.enabled) return { status: 'disabled', results: [], total: null, cursor: null };
    const author = openAlexAuthorId(authorId);
    if (cursor && cursor !== '*' && (!plugin.apiKey || !/^[A-Za-z0-9+\/=._:-]{1,1500}$/.test(cursor))) return { status: 'limited', results: [], total: null, cursor: null };
    const filter = [fromYear && `from_publication_date:${fromYear}-01-01`, toYear && `to_publication_date:${toYear}-12-31`,
      author && `author.id:${author}`].filter(Boolean).join(',');
    try {
      const payload = await this.request('works', { search: q, filter, per_page: 20, cursor: cursor || '*' });
      const next = clean(payload?.meta?.next_cursor, 1500);
      const results = resultRows(payload).map(raw => this.workRecord(raw)).filter(item => item.openAlexId && item.title);
      return { status: !plugin.apiKey && next ? 'preview' : 'ok', results, total: validCount(payload?.meta?.count), cursor: plugin.apiKey && next ? next : null };
    } catch { return { status: 'unavailable', results: [], total: null, cursor: null }; }
  }
}
