import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { nycuCs115 } from './nycu-cs-115.mjs';
import ccf2026 from './ccf-2026.json' with { type: 'json' };

export const VENUE_SOURCES = {
  ccf: { name: 'CCF', url: 'https://www.ccf.org.cn/Academic_Evaluation/By_category/', host: 'ccf.org.cn' },
  nycu: { name: 'NYCU CS', url: 'https://ord.nycu.edu.tw/ord/ch/app/data/doc?detailNo=1211580162366246912&module=nycu0039&type=s', host: 'nycu.edu.tw' },
  scie: { name: 'SCIE', url: 'https://mjl.clarivate.com/', host: 'clarivate.com' },
  jcr: { name: 'JCR', url: 'https://jcr.clarivate.com/', host: 'clarivate.com' },
};
const clean = (value, max = 300) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const canonical = value => clean(value).normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\s]+/gu, ' ').trim();
const failure = message => { throw Object.assign(new Error(message), { status: 400, code: 'VENUE_CATALOG_ERROR' }); };
const dateOnly = input => /^\d{4}-\d{2}-\d{2}$/.test(input) && Number.isFinite(Date.parse(input));
const year = value => Number.isInteger(value) && value >= 1900 && value <= 3000 ? value : null;

function issn(value) {
  const code = clean(value).replace('-', '').toUpperCase();
  if (!/^\d{7}[0-9X]$/.test(code)) return '';
  const sum = [...code.slice(0, 7)].reduce((total, digit, index) => total + Number(digit) * (8 - index), 0);
  const check = (11 - sum % 11) % 11;
  return code.at(-1) === (check === 10 ? 'X' : String(check)) ? `${code.slice(0, 4)}-${code.slice(4)}` : '';
}

function sourceLink(catalog, input) {
  const source = VENUE_SOURCES[catalog];
  let url;
  try { url = new URL(input || source.url); } catch { failure('Choose a valid official source link.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port
    || (url.hostname !== source.host && !url.hostname.endsWith(`.${source.host}`))) failure('Choose a link from the official catalog provider.');
  return url.href;
}

function normalizeEntry(input, catalog) {
  const kind = input?.kind;
  const title = clean(input?.title, 400);
  if (!title || !['conference', 'journal'].includes(kind)) failure('Every entry needs a venue title and type.');
  if (catalog === 'nycu' && kind !== 'conference' || ['scie', 'jcr'].includes(catalog) && kind !== 'journal') {
    failure('The venue type must match the catalog.');
  }
  const aliases = Array.isArray(input.aliases) ? [...new Set(input.aliases.map(value => clean(value)).filter(Boolean))].slice(0, 40) : [];
  const rawNumbers = Array.isArray(input.issns) ? input.issns : [];
  const issns = [...new Set(rawNumbers.map(issn).filter(Boolean))];
  if (rawNumbers.some(value => !issn(value)) || ['scie', 'jcr'].includes(catalog) && !issns.length) failure('Add valid ISSN or eISSN identifiers.');
  const ranks = { ccf: ['A', 'B', 'C'], nycu: ['top', 'important'], scie: ['indexed', 'not-indexed'], jcr: ['Q1', 'Q2', 'Q3', 'Q4'] };
  if (!ranks[catalog].includes(input.rank)) failure('An entry has an unsupported rating.');
  const category = clean(input.category, 200);
  const position = Number.isInteger(input.position) && input.position > 0 ? input.position : null;
  const total = Number.isInteger(input.total) && input.total > 0 ? input.total : null;
  if (catalog === 'jcr' && (!category || position && (!total || position > total))) failure('A JCR quartile needs a subject category and a valid rank if supplied.');
  return { title, kind, aliases, issns, rank: input.rank, category, position, total };
}

export function prepareVenueEdition(input) {
  const catalog = clean(input?.catalog, 10);
  if (!Object.hasOwn(VENUE_SOURCES, catalog)) failure('Choose a supported venue catalog.');
  const edition = clean(input.edition, 100), checkedAt = clean(input.checkedAt, 10);
  const coveredYear = year(input.coveredYear);
  if (!edition || !dateOnly(checkedAt) || input.coveredYear !== undefined && input.coveredYear !== null && !coveredYear) {
    failure('Provide an edition, a valid check date, and an optional year covered by the data.');
  }
  if (!Array.isArray(input.entries) || !input.entries.length || input.entries.length > 60_000) failure('Provide between 1 and 60,000 catalog entries.');
  const sourceUrl = sourceLink(catalog, input.sourceUrl);
  const entries = input.entries.map(entry => normalizeEntry(entry, catalog));
  return { catalog, edition, checkedAt, coveredYear, sourceUrl, entries };
}

const bundled = [ccf2026, nycuCs115];
const initial = () => ({ version: 1, editions: bundled.map(prepareVenueEdition) });
const compareEdition = (a, b) => b.checkedAt.localeCompare(a.checkedAt) || b.edition.localeCompare(a.edition);
const editionSummary = ({ entries, ...edition }) => ({ ...edition, entries: entries.length });

export class VenueCatalog {
  constructor(file) {
    this.file = file;
    this.data = initial();
    this.queue = Promise.resolve();
  }

  async initialize() {
    try { this.data = this.prepareRestore(JSON.parse(await fs.readFile(this.file, 'utf8'))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const edition of bundled) {
      if (!this.data.editions.some(item => item.catalog === edition.catalog)) this.data.editions.push(prepareVenueEdition(edition));
    }
  }

  snapshot() { return structuredClone(this.data); }
  prepareRestore(raw) {
    if (raw?.version !== 1 || !Array.isArray(raw.editions)) failure('The venue catalog backup is invalid.');
    const editions = raw.editions.map(prepareVenueEdition);
    const ids = editions.map(item => item.catalog + '/' + item.edition);
    if (new Set(ids).size !== ids.length) failure('The venue catalog contains a repeated edition.');
    return { version: 1, editions };
  }

  list() { return this.data.editions.map(editionSummary).sort(compareEdition); }

  async persist(next) {
    const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    try {
      await fs.writeFile(temporary, JSON.stringify(next), { mode: 0o600 });
      await fs.rename(temporary, this.file);
    } finally { await fs.rm(temporary, { force: true }); }
    this.data = next;
  }

  enqueue(operation) {
    const task = this.queue.then(operation);
    this.queue = task.catch(() => {});
    return task;
  }

  replaceSnapshot(next) { return this.enqueue(() => this.persist(next)); }

  ingest(input) {
    const item = prepareVenueEdition(input);
    return this.enqueue(async () => {
      const previous = this.data.editions.find(row => row.catalog === item.catalog && row.edition === item.edition);
      if (previous) {
        if (JSON.stringify(previous) !== JSON.stringify(item)) failure('Use a distinct edition name when changing a catalog.');
        return editionSummary(previous);
      }
      await this.persist({ version: 1, editions: [...this.data.editions, item] });
      return editionSummary(item);
    });
  }

  ratings(paper, { edition } = {}) {
    const publicationYear = year(Number(paper.year));
    const kind = paper.type === 'inproceedings' ? 'conference' : paper.type === 'article' ? 'journal' : '';
    const venues = new Set([paper.booktitle, paper.journal].filter(Boolean).flatMap(value => {
      const name = value.replace(/^proceedings of (?:the )?/i, '').replace(/^\d{4}\s+/, '');
      return [canonical(name), canonical(name.replace(/\s*\([^()]{1,32}\)$/, ''))];
    }).filter(Boolean));
    const knownIssns = new Set([paper.issn, ...(Array.isArray(paper.issns) ? paper.issns : [])].map(issn).filter(Boolean));
    return Object.entries(VENUE_SOURCES).map(([catalog, { name, url }]) => {
      const base = { catalog, name, sourceUrl: url };
      if (kind === 'conference' && ['scie', 'jcr'].includes(catalog) || kind === 'journal' && catalog === 'nycu') return { ...base, status: 'not-applicable' };
      const all = this.data.editions.filter(item => item.catalog === catalog).sort(compareEdition);
      const historical = ['scie', 'jcr'].includes(catalog) && publicationYear && all.find(item => item.coveredYear === publicationYear);
      const selected = edition ? all.find(item => item.edition === edition) : historical || all[0];
      if (!kind || !selected) return { ...base, status: 'unverified' };
      const scope = historical && selected.coveredYear === publicationYear ? 'publication-year' : 'catalog-edition';
      const provenance = { ...base, edition: selected.edition, checkedAt: selected.checkedAt, sourceUrl: selected.sourceUrl, coveredYear: selected.coveredYear, scope };
      const matches = selected.entries.filter(entry => entry.kind === kind && (
        entry.issns.some(number => knownIssns.has(number))
        || ['ccf', 'nycu'].includes(catalog) && [entry.title, ...entry.aliases].some(name => venues.has(canonical(name)))
      ));
      if (!matches.length) return { ...provenance, status: 'unverified' };
      const names = new Set(matches.map(item => canonical(item.title)));
      if (names.size > 1) return { ...provenance, status: 'ambiguous' };
      const grades = matches.map(({ rank, category, position, total }) => ({ rank, category, position, total }));
      if (kind === 'conference') {
        if (['workshop', 'short', 'findings', 'demo'].includes(paper.track)
          || /\b(?:workshops?|findings|short papers?|demonstrations?)\b/i.test(paper.booktitle || paper.journal)) return { ...provenance, status: 'not-applicable' };
        if (paper.track !== 'main') return { ...provenance, status: 'track-unverified', catalogGrades: grades };
      }
      return { ...provenance, status: 'verified', grades };
    });
  }
}
