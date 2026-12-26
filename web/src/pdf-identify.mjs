import { arxivIdFrom } from './metadata-plugins.mjs';

// Which paper a PDF is, from its first page. A record is accepted only when its title is a whole title on that
// page, above the abstract: an identifier alone may belong to a cited paper, and a search always finds something.
const FIELDS = ['title', 'authors', 'year', 'type', 'journal', 'booktitle', 'doi', 'arxiv', 'abstract', 'url', 'githubUrls', 'volume', 'number', 'pages', 'publisher', 'issn', 'isbn'];
const DOI = /\b10\.\d{4,9}\/[A-Z0-9._;()/:%+-]+/gi;
const TITLE_LINES = 5;
const key = (value) => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// The part of the page that names the paper: everything above the abstract, or the first lines without one.
function headLines(text) {
  // The arXiv stamp stands in the margin and is often read out in the middle of the title.
  const lines = String(text ?? '').split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line && !/^arXiv:\s*\S+\s*\[/i.test(line));
  const end = lines.findIndex((line) => /^(?:abstract|a b s t r a c t|summary|摘要)\b|^摘要|^(?:1|I)\.? +introduction\b/i.test(line));
  return lines.slice(0, end > 0 ? Math.min(end, 60) : 25);
}

export function describePdf({ text = '', name = '', embedded = {} }) {
  const lines = headLines(text), titles = new Set();
  for (let start = 0; start < lines.length; start++) for (let count = 1; count <= TITLE_LINES && start + count <= lines.length; count++) titles.add(key(lines.slice(start, start + count).join(' ')));
  const stamp = String(text).match(/\barXiv:\s*((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[a-z-]+)?\/\d{7}))(?:v\d+)?/i);
  // The stamp in the margin names this PDF; an arXiv number in running text may be a citation.
  const stamped = Boolean(stamp && /^arXiv:\s*\S+(?:v\d+)?\s*\[/i.test(String(text).slice(stamp.index)));
  const fromName = arxivIdFrom(name.match(/^(\d{4}\.\d{4,5})(?:v\d+)?(?=\D|$)/)?.[1] ?? '');
  const dois = [...new Set([embedded.doi, ...(String(text).match(DOI) ?? [])].filter(Boolean).map((doi) => doi.replace(/[),.;]+$/, '').toLowerCase()))].filter((doi) => !doi.startsWith('10.48550/')).slice(0, 3);
  return { lines, titles, head: ` ${String(text).slice(0, 4000).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()} `, stamped, arxiv: stamped ? stamp[1] : fromName || embedded.arxiv || '', dois, embedded };
}

export function isPaperTitle(description, title) {
  const wanted = key(title);
  return wanted.length >= 3 && description.titles.has(wanted);
}

export function hasAuthor(description, authors) {
  return String(authors ?? '').split(/\s+and\s+|;/i).some((name) => {
    const surname = (name.includes(',') ? name.split(',')[0] : name.trim().split(/\s+/).at(-1) ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
    // A whole name: "Li" is not in "limited", but "Li1" and "Li†" are the author with a footnote mark.
    return surname.length >= 2 && new RegExp(`(?<!\\p{L})${surname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'u').test(description.head);
  });
}

// Titles to search for when no identifier settles it: the embedded one when it is on the page, then the first lines.
function titleGuesses({ lines, titles, embedded }) {
  const usable = lines.filter((line) => !/^(?:arXiv:|published|accepted|under review|submitted|received|editors?:|preprint|proceedings|journal|vol\b|ieee|https?:|\d+$)/i.test(line));
  const guesses = [embedded.title && titles.has(key(embedded.title)) ? embedded.title : '', usable.slice(0, 2).join(' '), usable[0] ?? ''];
  return [...new Set(guesses.map((title) => title.replace(/(\p{L})- (\p{Ll})/gu, '$1$2').trim()).filter((title) => title.length >= 8))].slice(0, 2);
}

// lookup(provider, query) resolves to records; providers are the enabled ones. A source that fails is left out.
// Returns { match: one merged record or null, candidates: every record found, for a person to choose from }.
export async function identifyPdf(description, { providers, lookup }) {
  const candidates = [];
  const ask = async (requests) => {
    const answers = await Promise.allSettled(requests.filter(([provider]) => providers.includes(provider)).map(([provider, query]) => lookup(provider, query).then((records) => records.map((item) => ({ ...item, _provider: provider })))));
    const found = answers.flatMap((answer) => answer.status === 'fulfilled' ? answer.value : []);
    for (const item of found) if (!candidates.some((other) => other._provider === item._provider && key(other.title) === key(item.title) && other.doi === item.doi)) candidates.push(item);
    return found;
  };
  let accepted = (await ask([
    ...description.dois.map((doi) => ['crossref', { doi }]),
    ...(description.dois.length && !providers.includes('crossref') ? description.dois.map((doi) => ['openAlex', { doi }]) : []),
    ...(description.arxiv ? [['arxiv', { arxiv: description.arxiv }]] : []),
  ])).filter((item) => isPaperTitle(description, item.title));
  if (!accepted.length) for (const title of titleGuesses(description)) {
    accepted = (await ask(['crossref', 'openAlex', 'semanticScholar', 'dblp', 'arxiv'].map((provider) => [provider, { title }])))
      .filter((item) => isPaperTitle(description, item.title) && hasAuthor(description, item.authors));
    if (accepted.length) break;
  }
  if (!accepted.length) return { match: null, candidates };
  const [first] = accepted, match = {};
  for (const field of FIELDS) for (const item of accepted) if (key(item.title) === key(first.title) && !match[field]?.length && item[field]?.length) match[field] = item[field];
  return { match, candidates };
}
