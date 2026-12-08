import { arxivIdFrom } from './metadata-plugins.mjs';
import { bibliographyRecord, parseDoi } from './discovery.mjs';
import { requireProject } from './project-store.mjs';

const fields = ['authors', 'abstract', 'year', 'journal', 'booktitle', 'volume', 'number', 'pages', 'publisher', 'issn', 'url', 'arxiv'];
const doi = value => String(value ?? '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').trim().toLowerCase();
const arxiv = value => arxivIdFrom(value).toLowerCase();
const formalDoi = value => {
  const id = parseDoi(value).toLowerCase();
  return id.startsWith('10.48550/arxiv.') ? '' : id;
};

export async function findProjectPublication(identifier, { lookup, plugins, references }) {
  const exact = parseDoi(identifier);
  const preprint = arxiv(identifier);
  requireProject(exact || preprint, 'Enter a DOI or arXiv identifier.');
  const provider = exact ? 'crossref' : 'arxiv';
  if (plugins[provider]?.enabled) {
    try {
      const rows = await lookup(provider, plugins[provider], exact ? { doi: exact } : { arxiv: preprint });
      const matches = rows.filter(row => exact ? doi(row.doi) === doi(exact) : arxiv(row.arxiv) === preprint);
      if (matches.length === 1) {
        const record = matches[0];
        return { ...bibliographyRecord(exact ? record : { ...record, doi: '' }, provider),
          ...(preprint && !exact && formalDoi(record.doi) ? { publishedDoi: formalDoi(record.doi) } : {}) };
      }
    } catch { /* OpenAlex can supply an exact identifier match when the first catalog is unavailable. */ }
  }
  const report = await references.inspect(exact ? { doi: exact } : { arxiv: preprint });
  if (report.work && (exact ? doi(report.work.doi) === doi(exact) : arxiv(report.work.arxiv) === preprint && !formalDoi(report.work.doi))) {
    return bibliographyRecord(report.work, 'openAlex');
  }
  requireProject(false, report.status === 'unavailable' ? 'The identifier source is temporarily unavailable.' : 'No exact publication match for that identifier.',
    report.status === 'unavailable' ? 503 : 404);
}

export function projectWorkMatch(paper, proof) {
  const id = formalDoi(paper.doi);
  return id ? proof.dois.includes(id) : proof.preprints.includes(arxiv(paper.arxiv || paper.url));
}

export function projectWorkProof(report) {
  const locations = [report.work, ...report.versions ?? []].filter(Boolean);
  return {
    id: report.openAlexId, retrievedAt: report.retrievedAt,
    dois: [...new Set(locations.map(item => formalDoi(item.doi)).filter(Boolean))],
    preprints: [...new Set(locations.map(item => arxiv(item.arxiv) || arxiv(item.doi)).filter(Boolean))],
  };
}

export async function enrichProjectRecord(paper, { lookup, plugins, references }) {
  const identifier = doi(paper.doi), preprint = arxiv(paper.arxiv || paper.url);
  const edition = [identifier, preprint, paper.title];
  if (!identifier && !preprint) return { status: 'needs-identifier', edition };
  let candidate, source, error = false;
  try {
    if (identifier && plugins.crossref?.enabled) {
      const exact = (await lookup('crossref', plugins.crossref, { doi: identifier })).filter(row => doi(row.doi) === identifier);
      if (exact.length === 1) [candidate, source] = [exact[0], 'crossref'];
    } else if (preprint && plugins.arxiv?.enabled) {
      const exact = (await lookup('arxiv', plugins.arxiv, { arxiv: preprint })).filter(row => arxiv(row.arxiv) === preprint);
      if (exact.length === 1) [candidate, source] = [exact[0], 'arxiv'];
    }
  } catch { error = true; }
  if (!candidate) {
    const result = await references.inspect(paper);
    if (result.status === 'matched' && result.work && (!identifier || doi(result.work.doi) === identifier)) [candidate, source] = [result.work, 'openAlex'];
    else error ||= result.status === 'unavailable';
  }
  if (!candidate) return { status: error ? 'unavailable' : 'unmatched', edition };
  const relatedDoi = preprint && !identifier && formalDoi(candidate.doi);
  const retrievedAt = new Date().toISOString();
  if (relatedDoi && source === 'openAlex') {
    return { status: 'related-edition', edition, source, retrievedAt, publishedDoi: relatedDoi, metadata: {}, links: [], conflicts: [] };
  }
  const authoritative = bibliographyRecord(relatedDoi ? { ...candidate, doi: '' } : candidate, source), metadata = {}, conflicts = [];
  for (const field of fields) {
    const value = authoritative[field];
    if (!value) continue;
    if (!paper[field]) metadata[field] = value;
    else if (['year', 'journal', 'booktitle', 'issn'].includes(field) && paper[field] !== value) {
      conflicts.push({ field, existing: paper[field], reported: value });
    }
  }
  return {
    status: Object.keys(metadata).length ? 'enriched' : 'no-missing-fields', edition, metadata, conflicts, source,
    links: authoritative.links, retrievedAt,
    ...(relatedDoi ? { publishedDoi: relatedDoi } : {}),
  };
}

export function sameProjectEdition(current, [identifier, preprint, title]) {
  return Boolean(current && doi(current.doi) === identifier && arxiv(current.arxiv || current.url) === preprint && current.title === title);
}
