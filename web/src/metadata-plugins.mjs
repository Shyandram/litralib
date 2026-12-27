import { paperDoi } from './doi-pdf.mjs';
import { publisherUrl } from '../public/publisher-links.js';
import { githubUrlsFrom } from "./github-links.mjs";
import { createArxivGate } from "./arxiv-gate.mjs";

const cache = new Map();
const CACHE_MS = 24 * 60 * 60 * 1000;
let arxivGate = null;

export const PLUGIN_DEFINITIONS = {
  crossref: {
    id: "crossref",
    name: "Crossref",
    description: "Find publication metadata by DOI or title using Crossref's public scholarly registry.",
    docsUrl: "https://www.crossref.org/documentation/retrieve-metadata/rest-api/",
    credential: "Optional contact email for the polite API pool",
  },
  semanticScholar: {
    id: "semanticScholar",
    name: "Semantic Scholar",
    description: "Find abstracts, authors, venues, identifiers, and open-access links from the Academic Graph.",
    docsUrl: "https://www.semanticscholar.org/product/api",
    credential: "Optional API key for a dedicated rate limit",
  },
  openAlex: {
    id: "openAlex",
    name: "OpenAlex",
    description: "Find works, authors, venues, abstracts, identifiers, and open-access locations in the OpenAlex research graph.",
    docsUrl: "https://help.openalex.org/api/",
    credential: "Optional free API key for a larger daily request budget",
  },
  dblp: {
    id: "dblp",
    name: "DBLP",
    description: "Search curated computer science publication, author, venue, DOI, and proceedings metadata.",
    docsUrl: "https://dblp.org/faq/How+to+use+the+dblp+search+API.html",
    credential: "No API credentials required",
  },
  arxiv: {
    id: "arxiv",
    name: "arXiv",
    description: "Search arXiv titles and identifiers, and import preprint metadata. Thank you to arXiv for use of its open access interoperability.",
    docsUrl: "https://info.arxiv.org/help/api/index.html",
    credential: "No API credentials required",
  },
  github: {
    id: "github",
    name: "GitHub",
    description: "Find public code repositories associated with a paper title using GitHub REST repository search.",
    docsUrl: "https://docs.github.com/en/rest/search/search#search-repositories",
    credential: "Optional fine-grained token with no permissions for a higher search rate limit",
    repositorySearch: true,
  },
  googleScholar: {
    id: "googleScholar",
    name: "Google Scholar",
    description: "Open an official Google Scholar search for a DOI or paper title. Automated scraping is not used.",
    docsUrl: "https://scholar.google.com/intl/us/scholar/help.html",
    credential: "No API credentials required",
    externalSearch: true,
  },
};

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function stripMarkup(value) {
  return text(value)
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function crossrefType(type) {
  return {
    "journal-article": "article",
    "proceedings-article": "inproceedings",
    "book-chapter": "incollection",
    book: "book",
    dissertation: "phdthesis",
    report: "techreport",
    proceedings: "proceedings",
  }[type] ?? "misc";
}

function yearFromParts(value) {
  const year = value?.["date-parts"]?.[0]?.[0];
  return Number.isFinite(year) ? String(year) : "";
}

function mapCrossref(item) {
  const authors = Array.isArray(item.author)
    ? item.author.map((author) => [author.given, author.family].filter(Boolean).join(" ")).filter(Boolean).join(" and ")
    : "";
  const containerTitleValues = Array.isArray(item["container-title"])
    ? item["container-title"]
    : [item["container-title"]];
  const containerTitles = containerTitleValues
    .map(text)
    .filter(Boolean);
  const genericSeries = containerTitles.find((title) => /\blecture notes in computer science\b/i.test(title)) ?? "";
  const publication = containerTitles.find((title) => title !== genericSeries) ?? containerTitles[0] ?? "";
  const reportedSeries = Array.isArray(item.series) ? item.series[0] : item.series;
  const eventName = text(item.event?.name);
  return {
    title: text(item.title?.[0]),
    authors,
    authorships: (Array.isArray(item.author) ? item.author : []).slice(0, 1000).map((author, index) => ({
      name: [author.given, author.family].map(text).filter(Boolean).join(" "),
      orcid: text(author.ORCID), authenticated: author["authenticated-orcid"] === true, position: index + 1,
      institutions: (Array.isArray(author.affiliation) ? author.affiliation : []).map(item => text(item.name)).filter(Boolean),
    })),
    type: crossrefType(item.type),
    abstract: stripMarkup(item.abstract),
    doi: text(item.DOI),
    arxiv: arxivIdFrom(text(item.DOI)),
    journal: publication,
    booktitle: eventName,
    series: text(reportedSeries) || genericSeries,
    year: yearFromParts(item.published) || yearFromParts(item.issued) || yearFromParts(item.created),
    volume: text(item.volume),
    number: text(item.issue),
    pages: text(item.page),
    publisher: text(item.publisher),
    issn: text(item.ISSN?.[0]),
    isbn: text(item.ISBN?.[0]),
    url: text(item.URL),
    githubUrls: githubUrlsFrom(item),
  };
}

function mapSemanticScholar(item) {
  const ids = item.externalIds ?? {};
  const publicationType = item.publicationTypes?.[0]?.toLowerCase() ?? "";
  const type = publicationType.includes("journal")
    ? "article"
    : publicationType.includes("conference")
      ? "inproceedings"
      : publicationType.includes("book")
        ? "book"
        : ids.ArXiv
          ? "preprint"
          : "misc";
  return {
    title: text(item.title),
    authors: Array.isArray(item.authors) ? item.authors.map((author) => text(author.name)).filter(Boolean).join(" and ") : "",
    type,
    abstract: text(item.abstract),
    doi: text(ids.DOI),
    arxiv: text(ids.ArXiv),
    journal: text(item.venue),
    year: Number.isFinite(item.year) ? String(item.year) : "",
    url: text(item.url),
    githubUrls: githubUrlsFrom(item),
  };
}

function openAlexAbstract(invertedIndex) {
  if (!invertedIndex || typeof invertedIndex !== "object") return "";
  return Object.entries(invertedIndex)
    .flatMap(([word, positions]) => (Array.isArray(positions) ? positions : []).map((position) => [Number(position), word]))
    .filter(([position]) => Number.isFinite(position))
    .sort(([left], [right]) => left - right)
    .map(([, word]) => word)
    .join(" ");
}

function openAlexType(type, sourceType = "") {
  if (["proceedings-article", "conference-paper"].includes(type) || sourceType === "conference") return "inproceedings";
  if (type === "article" || sourceType === "journal") return "article";
  if (type === "book") return "book";
  if (type === "book-chapter") return "incollection";
  if (["dissertation", "thesis"].includes(type)) return "phdthesis";
  if (["preprint", "posted-content"].includes(type) || sourceType === "repository") return "preprint";
  return "misc";
}

export function mapOpenAlexWork(item = {}) {
  const location = item.primary_location ?? {};
  const source = location.source ?? {};
  const doi = text(item.doi || item.ids?.doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  const firstPage = text(item.biblio?.first_page);
  const lastPage = text(item.biblio?.last_page);
  return {
    title: text(item.title || item.display_name),
    authors: Array.isArray(item.authorships)
      ? item.authorships.map(({ author }) => text(author?.display_name)).filter(Boolean).join(" and ")
      : "",
    type: openAlexType(text(item.type), text(source.type)),
    abstract: openAlexAbstract(item.abstract_inverted_index),
    doi,
    arxiv: arxivIdFrom(doi) || arxivIdFrom(location.landing_page_url),
    journal: text(source.display_name),
    year: Number.isFinite(item.publication_year) ? String(item.publication_year) : "",
    volume: text(item.biblio?.volume),
    number: text(item.biblio?.issue),
    pages: firstPage && lastPage && firstPage !== lastPage ? `${firstPage}-${lastPage}` : firstPage,
    issn: text(source.issn_l),
    url: text(location.landing_page_url) || text(item.open_access?.oa_url) || text(item.id),
    openAlexId: /^https:\/\/openalex\.org\/W\d+$/.test(item.id ?? '') ? item.id.split('/').at(-1) : '',
    citationCount: Number.isSafeInteger(item.cited_by_count) && item.cited_by_count >= 0 ? item.cited_by_count : null,
    retrievedAt: new Date().toISOString(),
    pdfUrl: text(item.best_oa_location?.pdf_url || location.pdf_url),
    githubUrls: githubUrlsFrom(item),
  };
}

function dblpValue(value) {
  if (typeof value === "string") return stripMarkup(value);
  return stripMarkup(value?.text);
}

function dblpType(value) {
  const type = text(value).toLocaleLowerCase();
  if (type.includes("conference") || type.includes("workshop")) return "inproceedings";
  if (type.includes("journal")) return "article";
  if (type.includes("book") && !type.includes("chapter")) return "book";
  if (type.includes("thesis")) return "phdthesis";
  return "misc";
}

export function mapDblpHit(hit = {}) {
  const info = hit.info ?? hit;
  const authors = info.authors?.author;
  const authorValues = Array.isArray(authors) ? authors : authors ? [authors] : [];
  const links = Array.isArray(info.ee) ? info.ee : info.ee ? [info.ee] : [];
  const directUrl = links.map(dblpValue).find((value) => /^https?:\/\//i.test(value));
  const doi = text(info.doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  return {
    title: dblpValue(info.title).replace(/\.$/, ""),
    authors: authorValues.map(dblpValue).filter(Boolean).join(" and "),
    authorships: authorValues.slice(0, 1000).map((author, index) => ({
      name: dblpValue(author), dblpId: text(author?.["@pid"] || author?.pid), position: index + 1,
    })),
    type: dblpType(info.type),
    doi,
    journal: dblpValue(info.venue),
    year: /^\d{4}$/.test(String(info.year ?? "")) ? String(info.year) : "",
    volume: dblpValue(info.volume),
    number: dblpValue(info.number),
    pages: dblpValue(info.pages),
    publisher: dblpValue(info.publisher),
    url: directUrl || (text(info.key) ? `https://dblp.org/rec/${encodeURIComponent(info.key)}.html` : ""),
    githubUrls: githubUrlsFrom(info),
  };
}

function xmlText(block, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return stripMarkup(block.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i"))?.[1] ?? "");
}

function xmlTexts(block, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...block.matchAll(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "gi"))]
    .map((match) => stripMarkup(match[1]))
    .filter(Boolean);
}

export function arxivIdFrom(value) {
  let candidate = text(value);
  if (!candidate) return "";
  candidate = candidate
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^10\.48550\/arxiv\./i, "")
    .replace(/^arxiv:\s*/i, "")
    .replace(/^https?:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/[?#].*$/, "")
    .replace(/\.pdf$/i, "");
  const match = candidate.match(/^((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[a-z-]+)?\/\d{7}))(?:v\d+)?$/i);
  return match?.[1] ?? "";
}

export function parseArxivFeed(xml) {
  return [...String(xml ?? "").matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map((match) => {
    const entry = match[1];
    const idUrl = xmlText(entry, "id");
    const arxiv = arxivIdFrom(idUrl);
    const published = xmlText(entry, "published");
    const journal = xmlText(entry, "arxiv:journal_ref");
    return {
      title: xmlText(entry, "title"),
      authors: xmlTexts(entry, "name").join(" and "),
      type: "preprint",
      abstract: xmlText(entry, "summary"),
      doi: xmlText(entry, "arxiv:doi"),
      arxiv,
      journal,
      year: published.match(/^\d{4}/)?.[0] ?? "",
      url: arxiv ? `https://arxiv.org/abs/${arxiv}` : idUrl,
      githubUrls: githubUrlsFrom(entry),
    };
  }).filter((paper) => paper.title);
}

// New-paper listing for Weekly papers: newest first, with the first-version date and categories.
export function parseArxivListing(xml) {
  return [...String(xml ?? "").matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map((match) => {
    const entry = match[1];
    const idUrl = xmlText(entry, "id");
    const arxiv = arxivIdFrom(idUrl);
    const version = idUrl.match(/v\d+$/i)?.[0].toLowerCase() ?? "";
    const categories = [...entry.matchAll(/<category\b[^>]*\bterm="([^"]{1,30})"/gi)].map((item) => item[1]);
    return {
      arxiv, version, title: xmlText(entry, "title").replace(/\s+/g, " "), authors: xmlTexts(entry, "name"),
      abstract: xmlText(entry, "summary").replace(/\s+/g, " "), published: xmlText(entry, "published"),
      categories: [...new Set(categories)].slice(0, 8), doi: xmlText(entry, "arxiv:doi"), journal: xmlText(entry, "arxiv:journal_ref"),
    };
  }).filter((paper) => paper.arxiv && paper.title && Number.isFinite(Date.parse(paper.published)));
}

// One page of an arXiv search, sorted by submission date, through the same arXiv gate as lookups.
export async function arxivSearchPage(searchQuery, { start = 0, max = 200, signal } = {}) {
  const params = new URLSearchParams({ search_query: searchQuery, sortBy: "submittedDate", sortOrder: "descending", start: String(start), max_results: String(max) });
  return parseArxivListing(await pacedArxivRequest((signal) => fetchText(`https://export.arxiv.org/api/query?${params}`, {
    headers: { "User-Agent": "PaperlibPrivateWeb/0.4 (personal research library)" },
  }, signal), { deadline: 300_000, signal }));
}

async function fetchJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    throw new Error(error.name === "TimeoutError" ? "Metadata provider timed out." : "Cannot reach metadata provider.");
  }
  if (response.status === 404) return null;
  if (response.status === 429) throw new Error("Metadata provider rate limit reached. Try again shortly.");
  if (!response.ok) throw new Error(`Metadata provider returned HTTP ${response.status}.`);
  return response.json();
}

// `signal` (from the arXiv gate) also cancels the request and the body read; the timeout starts here.
async function fetchText(url, options = {}, signal) {
  const composed = signal ? AbortSignal.any([AbortSignal.timeout(10_000), signal]) : AbortSignal.timeout(10_000);
  const settle = (error) => {
    if (signal?.aborted && signal.reason?.code) return signal.reason;
    return new Error(error.name === "TimeoutError" ? "Metadata provider timed out." : "Cannot reach metadata provider.");
  };
  let response;
  try {
    response = await fetch(url, { ...options, signal: composed });
  } catch (error) { throw settle(error); }
  if (response.status === 429) { await response.body?.cancel().catch(() => {}); throw new Error("Metadata provider rate limit reached. Try again shortly."); }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Metadata provider returned HTTP ${response.status}.`); }
  try { return await response.text(); } catch (error) { throw settle(error); }
}

// Every arXiv request goes through one gate: 3 s apart and one at a time. With PAPERLIB_ARXIV_GATE_DIR set it is
// shared with Writer through a lock file (src/arxiv-gate.mjs); unset, this process paces itself. `deadline`
// covers waiting for the gate only; the request's own 10-second timeout starts once it is admitted.
function pacedArxivRequest(operation, { deadline = 60_000, signal } = {}) {
  arxivGate ??= createArxivGate();
  return arxivGate.run(operation, { deadline, signal });
}

async function arxivLookup(_settings, query) {
  if (!query.arxiv && !query.title) return [];
  const params = query.arxiv
    ? new URLSearchParams({ id_list: query.arxiv, max_results: "1" })
    : new URLSearchParams({ search_query: `ti:"${query.title.replace(/["\\]/g, " ")}"`, start: "0", max_results: "5", sortBy: "relevance", sortOrder: "descending" });
  const xml = await pacedArxivRequest((signal) => fetchText(`https://export.arxiv.org/api/query?${params}`, {
    headers: { "User-Agent": "PaperlibPrivateWeb/0.4 (personal research library)" },
  }, signal));
  return parseArxivFeed(xml);
}

// Resolve a pasted publisher URL using its registry identifier. Never send the
// original URL (which may contain session parameters) or a paper's private fields.
export async function publisherMetadata(settings, raw, request = fetchJson) {
  if (!settings?.enabled) return null;
  const page = publisherUrl(raw);
  if (!page) return null;
  const key = 'publisher:' + page;
  const entry = cache.get(key);
  if (entry && Date.now() - entry.time < CACHE_MS) return structuredClone(entry.results);
  const { hostname, pathname } = new URL(page);
  const articleId = pathname.split('/').pop();
  const pii = hostname === 'www.sciencedirect.com' && /^[SB][0-9X]{16}$/i.test(articleId) ? articleId : '';
  let doi = hostname === 'link.springer.com' ? paperDoi({ url: page }) : '';
  if (hostname === 'www.nature.com' && /^[\w.-]+$/.test(articleId)) doi = paperDoi({ doi: '10.1038/' + articleId });
  if (!pii && !doi) return null;
  const url = 'https://api.crossref.org/works' + (pii
    ? '?' + new URLSearchParams({ filter: 'alternative-id:' + pii, rows: '2' })
    : '/' + encodeURIComponent(doi));
  const result = await request(url, { redirect: 'error', headers: { 'User-Agent': 'LitraLib (publisher metadata)' } });
  const record = result?.message;
  if (pii && (record?.['total-results'] !== 1 || record.items?.length !== 1)) return null;
  const item = pii ? record.items[0] : record;
  if (!item || publisherUrl(item.resource?.primary?.URL) !== page) return null;
  if (pii && !(Array.isArray(item['alternative-id']) && item['alternative-id'].includes(pii))) return null;
  const id = paperDoi({ doi: item.DOI });
  if (!id || (doi && id !== doi)) return null;
  const candidate = { ...mapCrossref(item), url: page };
  if (!candidate.title) return null;
  if (cache.size >= 1000) cache.delete(cache.keys().next().value);
  cache.set(key, { time: Date.now(), results: candidate });
  return structuredClone(candidate);
}

async function crossrefLookup(settings, query) {
  const params = new URLSearchParams();
  if (settings.email) params.set("mailto", settings.email);
  let url;
  let search = false;
  if (query.doi) {
    url = `https://api.crossref.org/works/${encodeURIComponent(query.doi)}`;
  } else {
    search = true;
    params.set("query.bibliographic", query.title);
    params.set("rows", "5");
    url = "https://api.crossref.org/works";
  }
  if ([...params].length) url += `?${params}`;
  const payload = await fetchJson(url, {
    headers: { "User-Agent": `PaperlibPrivateWeb/0.2${settings.email ? ` (mailto:${settings.email})` : ""}` },
  });
  if (!payload) return [];
  return (search ? payload.message?.items ?? [] : [payload.message]).filter(Boolean).map(mapCrossref);
}

async function semanticScholarLookup(settings, query) {
  const fields = "title,authors,year,abstract,venue,externalIds,url,publicationTypes";
  let url;
  if (query.doi) {
    url = `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(`DOI:${query.doi}`)}?fields=${fields}`;
  } else {
    const params = new URLSearchParams({ query: query.title, limit: "5", fields });
    url = `https://api.semanticscholar.org/graph/v1/paper/search?${params}`;
  }
  const headers = settings.apiKey ? { "x-api-key": settings.apiKey } : {};
  const payload = await fetchJson(url, { headers });
  if (!payload) return [];
  return (Array.isArray(payload.data) ? payload.data : [payload]).filter(Boolean).map(mapSemanticScholar);
}

async function openAlexLookup(settings, query) {
  const headers = settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {};
  if (query.openAlexId) {
    const payload = await fetchJson(`https://api.openalex.org/works/${query.openAlexId}`, { headers });
    return payload ? [mapOpenAlexWork(payload)] : [];
  }
  const params = new URLSearchParams({ per_page: query.doi ? "1" : "5" });
  if (query.doi) {
    params.set("filter", `doi:${query.doi}`);
  } else {
    params.set("search", query.title);
  }
  const payload = await fetchJson(`https://api.openalex.org/works?${params}`, { headers });
  if (!payload) return [];
  return (Array.isArray(payload.results) ? payload.results : []).map(mapOpenAlexWork);
}

async function dblpLookup(_settings, query) {
  const value = query.doi || query.title;
  if (!value) return [];
  const params = new URLSearchParams({
    q: value,
    format: "json",
    h: "5",
    c: "0",
  });
  const payload = await fetchJson(`https://dblp.org/search/publ/api?${params}`, {
    headers: { "User-Agent": "PaperlibPrivateWeb/0.15 (personal research library)" },
  });
  const hits = payload?.result?.hits?.hit;
  return (Array.isArray(hits) ? hits : hits ? [hits] : []).map(mapDblpHit);
}

export function googleScholarSearchUrl(rawQuery = {}) {
  const doi = text(rawQuery.doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").slice(0, 300);
  const title = text(rawQuery.title).slice(0, 1000);
  const query = doi || (title ? `"${title}"` : "");
  if (!query) throw new Error("Enter a DOI or title before searching Google Scholar.");
  return `https://scholar.google.com/scholar?${new URLSearchParams({ q: query })}`;
}

const LOOKUPS = {
  crossref: crossrefLookup,
  semanticScholar: semanticScholarLookup,
  openAlex: openAlexLookup,
  dblp: dblpLookup,
  arxiv: arxivLookup,
};

export async function lookupMetadata(id, settings, rawQuery = {}) {
  if (!PLUGIN_DEFINITIONS[id] || !LOOKUPS[id]) throw new Error("Unknown metadata plugin.");
  if (!settings?.enabled) throw new Error("Metadata plugin is disabled.");
  const title = text(rawQuery.title).slice(0, 1000);
  const query = {
    doi: text(rawQuery.doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").slice(0, 300),
    title,
    arxiv: arxivIdFrom(rawQuery.arxiv) || arxivIdFrom(title),
    openAlexId: id === "openAlex" && /^W\d{1,18}$/.test(String(rawQuery.openAlexId)) ? rawQuery.openAlexId : "",
  };
  if (!query.doi && !query.title && !query.arxiv && !query.openAlexId) throw new Error("Enter a DOI, arXiv identifier, or title before looking up metadata.");
  const key = `${id}:${query.openAlexId || query.arxiv || query.doi || query.title.toLocaleLowerCase()}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < CACHE_MS) return structuredClone(cached.results);
  const results = (await LOOKUPS[id](settings, query)).filter((paper) => paper.title);
  if (cache.size >= 1_000) cache.delete(cache.keys().next().value);
  cache.set(key, { time: Date.now(), results });
  return structuredClone(results);
}
