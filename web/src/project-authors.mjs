import crypto from 'node:crypto';
import { parseAuthorNames } from '../public/author-search.js';
import { openAlexAuthorId, orcidId } from './openalex-references.mjs';
import { requireProject } from './project-store.mjs';

const normalize = value => typeof value === 'string' ? value.normalize('NFKC').trim().toLocaleLowerCase() : '';
const doiKey = value => normalize(value).replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '');
const dblpKey = value => typeof value === 'string' && /^[\dA-Za-z][\dA-Za-z._-]*\/[\dA-Za-z][\dA-Za-z._-]{0,100}$/.test(value) ? value : '';
const boundedText = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
export const authorEdition = paper => JSON.stringify([doiKey(paper.doi), normalize(paper.arxiv), normalize(paper.openAlexId)]);

export function reviewAuthorId(item) {
  return item.orcid ? `orcid:${item.orcid}` : item.openAlexId ? `openalex:${item.openAlexId}` : item.dblpId ? `dblp:${item.dblpId}` : '';
}

function optionsFrom(raw, source, work) {
  return (Array.isArray(raw) ? raw : []).slice(0, 1000).flatMap((item, index, items) => {
    const rawOrcid = orcidId(item.orcid);
    const orcid = rawOrcid && items.filter(other => orcidId(other.orcid) === rawOrcid).length === 1 ? rawOrcid : '';
    const name = boundedText(item.name, 500), position = Number(item.position) || index + 1;
    const candidate = { name, position, orcid, openAlexId: openAlexAuthorId(item.openAlexId), dblpId: dblpKey(item.dblpId), source, work,
      authenticated: item.authenticated === true, institutions: (Array.isArray(item.institutions) ? item.institutions : []).slice(0, 30).map(value => boundedText(value, 300)).filter(Boolean) };
    const authority = reviewAuthorId(candidate);
    if (!name || !authority) return [];
    return [{ ...candidate, key: crypto.createHash('sha256').update(JSON.stringify([authority, source, work, position, name])).digest('hex').slice(0, 24) }];
  });
}

export async function authorReviewOptions(paper, { references, plugins, lookup }) {
  const doi = doiKey(paper.doi);
  const originals = parseAuthorNames(paper.authors, { deduplicate: false }).map(({ name }, index) => ({ name, position: index + 1 }));
  const responses = await Promise.allSettled([
    references.inspect(paper),
    ...['crossref', 'dblp'].map(async provider => doi && plugins[provider]?.enabled ? lookup(provider, plugins[provider], { doi }) : []),
  ]);
  const report = responses[0].status === 'fulfilled' ? responses[0].value : {};
  const availability = [{ source: 'OpenAlex', status: report.status || 'unavailable' }];
  const sourceData = optionsFrom(report.authorships, 'OpenAlex', report.openAlexId);
  for (const [index, provider] of ['crossref', 'dblp'].entries()) {
    const result = responses[index + 1];
    const exact = result.status === 'fulfilled' ? result.value.filter(row => doi && doiKey(row.doi) === doi) : [];
    availability.push({ source: provider, status: result.status !== 'fulfilled' ? 'unavailable' : exact.length === 1 ? 'matched' : 'unmatched' });
    if (exact.length === 1) sourceData.push(...optionsFrom(exact[0].authorships, provider, doi));
  }
  const options = originals.map(original => ({
    ...original, choices: sourceData.filter(item => item.position === original.position || normalize(item.name) === normalize(original.name))
      .map(item => ({ ...item, nameMatch: normalize(item.name) === normalize(original.name) })),
  }));
  return { options, availability, edition: authorEdition(paper), checkedAt: report.retrievedAt || new Date().toISOString() };
}

export function setAuthorReview(entry, input, candidates) {
  const position = Number(input?.position);
  const slot = candidates.options.find(item => item.position === position);
  requireProject(slot, 'Choose an author on the original paper.');
  const choice = input?.key && slot.choices.find(item => item.key === input.key);
  requireProject(input?.key === '' || choice, 'Choose an author match from the sources for this publication.');
  const reviews = entry.authorReviews ??= [];
  const previous = reviews.findIndex(item => item.position === position);
  const authorship = { position, original: slot.name, edition: candidates.edition, checkedAt: candidates.checkedAt, match: choice || null };
  if (previous >= 0) reviews[previous] = authorship;
  else reviews.push(authorship);
  return authorship;
}
