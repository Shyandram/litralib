import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { isPublicPdfAddress } from "./online-pdf.mjs";

import { githubUrlsFrom } from "./github-links.mjs";
import { isChallengeTitle, openReviewPaperUrl } from "../public/openreview-links.js";
import { neuripsPaperLinks } from "../public/neurips-links.js";

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export class LinkMetadataError extends Error {
  constructor(message, code = "LINK_SCRAPE_FAILED") {
    super(message);
    this.code = code;
  }
}

export function isPrivateAddress(address) {
  return !isPublicPdfAddress(address);
}

// Bound DNS, response headers and every body read by the same request deadline.
async function beforeDeadline(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    // The caller may already have started an asynchronous transport operation.
    void Promise.resolve(promise).catch(() => {});
    throw signal.reason;
  }
  let abort;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, {once:true});
    })]);
  } finally { signal.removeEventListener('abort', abort); }
}

export async function pinnedMetadataFetch(rawUrl, {signal, headers, resolver = dns.lookup, requestImpl} = {}) {
  const {url, addresses} = await assertPublicUrl(rawUrl, resolver, signal, true);
  const selected = addresses.find(item => item.family === 4) || addresses[0];
  const request = requestImpl || (url.protocol === 'https:' ? https.request : http.request);
  return new Promise((resolve, reject) => {
    const req = request(url, {agent:false, signal, headers:{...headers, 'Accept-Encoding':'identity'},
      lookup: (_hostname, options, callback) => options?.all ? callback(null, [selected]) : callback(null, selected.address, selected.family),
    }, response => {
      const responseHeaders = new Headers();
      for (const [key,value] of Object.entries(response.headers)) {
        if (value !== undefined) responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      const empty = [204,205,304].includes(response.statusCode);
      if (empty) response.resume();
      resolve(new Response(empty ? null : Readable.toWeb(response), {status:response.statusCode, headers:responseHeaders}));
    });
    req.once('error', reject); req.end();
  });
}

async function assertPublicUrl(rawUrl, resolver, signal, includeAddresses = false) {
  let url;
  try {
    url = new URL(String(rawUrl ?? "").trim());
  } catch {
    throw new LinkMetadataError("Enter a valid public HTTP or HTTPS URL.", "INVALID_PAPER_URL");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new LinkMetadataError("Only public HTTP and HTTPS URLs are supported.", "INVALID_PAPER_URL");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await beforeDeadline(resolver(hostname, { all: true, verbatim: true }), signal).catch(error => {
    if (signal?.aborted) throw error;
    return [];
  });
  if (!addresses.length) throw new LinkMetadataError("The paper website could not be resolved.", "URL_NOT_RESOLVED");
  if (addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new LinkMetadataError("Private or local network URLs are not allowed.", "PRIVATE_URL_BLOCKED");
  }
  return includeAddresses ? {url, addresses} : url;
}

function decodeEntities(value) {
  const named = { amp: "&", apos: "'", gt: ">", lt: "<", nbsp: " ", quot: '"' };
  return String(value ?? "").replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === "#") {
      const radix = entity[1]?.toLowerCase() === "x" ? 16 : 10;
      const digits = radix === 16 ? entity.slice(2) : entity.slice(1);
      const codePoint = Number.parseInt(digits, radix);
      return Number.isFinite(codePoint) && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    }
    return named[entity.toLowerCase()] ?? match;
  });
}

function clean(value, limit = 20_000) {
  return decodeEntities(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, limit);
}

function parseAttributes(tag) {
  const attributes = {};
  const pattern = /([:\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  for (const match of tag.matchAll(pattern)) attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? "";
  return attributes;
}

function metadataMap(html) {
  const values = new Map();
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attributes = parseAttributes(match[0]);
    const key = String(attributes.name ?? attributes.property ?? attributes.itemprop ?? "").toLowerCase();
    if (!key || attributes.content === undefined) continue;
    if (!values.has(key)) values.set(key, []);
    values.get(key).push(clean(attributes.content));
  }
  return values;
}

function first(values, ...keys) {
  for (const key of keys) {
    const value = values.get(key.toLowerCase())?.find(Boolean);
    if (value) return value;
  }
  return "";
}

function all(values, ...keys) {
  for (const key of keys) {
    const found = values.get(key.toLowerCase())?.filter(Boolean) ?? [];
    if (found.length) return found;
  }
  return [];
}

function structuredPaper(source) {
  const entries = [];
  const visit = (value) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== "object") return;
    entries.push(value);
    if (value["@graph"]) visit(value["@graph"]);
  };
  for (const match of String(source).matchAll(/<script\b[^>]*type\s*=\s*(?:"|\x27)application\/ld\+json(?:"|\x27)[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      visit(JSON.parse(match[1].replace(/^\s*<!--|-->\s*$/g, "").trim()));
    } catch {}
  }
  return entries.find((entry) => /(?:ScholarlyArticle|Article|Report|TechArticle)/i.test([entry["@type"]].flat().join(" "))) ?? {};
}

function structuredName(value) {
  if (typeof value === "string") return clean(value);
  return clean(value?.name ?? value?.headline ?? "");
}

function structuredAuthors(value) {
  return [value].flat().map(structuredName).filter(Boolean).join(" and ");
}

function doiFrom(value) {
  return clean(value).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
}

function yearFrom(value) {
  return clean(value).match(/\b(?:18|19|20|21)\d{2}\b/)?.[0] ?? "";
}

export function extractPaperMetadata(html, finalUrl) {
  const source = String(html ?? "");
  const values = metadataMap(source);
  const structured = structuredPaper(source);
  const titleElement = String(html ?? "").match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const firstPage = first(values, "citation_firstpage", "dc.citation.spage");
  const lastPage = first(values, "citation_lastpage", "dc.citation.epage");
  const journal = first(values, "citation_journal_title", "citation_conference_title", "citation_inbook_title", "prism.publicationname", "dc.relation.ispartof", "dc.source")
    || structuredName(structured.isPartOf);
  const structuredDoi = JSON.stringify([structured.identifier, structured.sameAs]).match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0] ?? "";
  const doi = doiFrom(first(values, "citation_doi", "dc.identifier.doi", "prism.doi") || structuredDoi).replace(/[).,;]+$/, "");
  const arxiv = first(values, "citation_arxiv_id");
  const metadata = {
    title: first(values, "citation_title", "bepress_citation_title", "prism.title", "dc.title", "og:title", "twitter:title")
      || structuredName(structured) || clean(titleElement, 1_000),
    authors: all(values, "citation_author", "bepress_citation_author", "dc.creator", "dc.contributor.author", "author", "parsely-author").join(" and ")
      || structuredAuthors(structured.author),
    year: yearFrom(first(values, "citation_publication_date", "citation_online_date", "citation_date", "dc.issued", "dc.date", "dc.date.issued", "prism.publicationdate", "prism.coverdate", "article:published_time") || structured.datePublished),
    type: first(values, "citation_conference_title") ? "inproceedings" : arxiv ? "preprint" : "article",
    journal,
    doi,
    arxiv,
    abstract: first(values, "citation_abstract", "bepress_citation_abstract", "dc.description", "description", "og:description", "twitter:description")
      || clean(structured.abstract ?? structured.description),
    volume: first(values, "citation_volume", "prism.volume", "dc.citation.volume"),
    number: first(values, "citation_issue", "prism.number", "dc.citation.issue"),
    pages: [firstPage, lastPage].filter(Boolean).join("--"),
    publisher: first(values, "citation_publisher", "dc.publisher", "prism.publisher") || structuredName(structured.publisher),
    issn: first(values, "citation_issn", "prism.issn"),
    isbn: first(values, "citation_isbn"),
    url: String(finalUrl),
  };
  const githubUrls = githubUrlsFrom(source, [...values.values()]);
  if (githubUrls.length) metadata.githubUrls = githubUrls;
  if (!metadata.doi) {
    const identifier = first(values, "dc.identifier");
    const match = identifier.match(/10\.\d{4,9}\/\S+/i);
    if (match) metadata.doi = doiFrom(match[0]);
  }
  const neurips = neuripsPaperLinks(String(finalUrl));
  if (neurips) {
    metadata.type = "inproceedings";
    metadata.year ||= neurips.year;
    metadata.journal ||= "Advances in Neural Information Processing Systems";
    metadata.abstract ||= clean(source.match(/<(h[2-6])\b[^>]*>\s*Abstract\s*<\/\1>\s*<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[2]);
    metadata.url = neurips.abstractUrl;
  }
  return Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== ""));
}

async function readLimitedBody(response, maximum, signal) {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maximum) { void response.body?.cancel().catch(() => {}); throw new LinkMetadataError("The webpage is too large to index.", "PAGE_TOO_LARGE"); }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try { while (true) {
    const { done, value } = await beforeDeadline(reader.read(), signal);
    if (done) break;
    size += value.byteLength;
    if (size > maximum) {
      throw new LinkMetadataError("The webpage is too large to index.", "PAGE_TOO_LARGE");
    }
    chunks.push(value);
  }
  } finally { void reader.cancel().catch(() => {}); }
  return new TextDecoder().decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
}

export async function scrapePaperUrl(rawUrl, options = {}) {
  const resolver = options.resolver ?? dns.lookup;
  const signal = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  const fetcher = options.fetcher ?? ((url, init) => pinnedMetadataFetch(url, {...init, resolver}));
  const maximum = options.maximumBytes ?? MAX_HTML_BYTES;
  try {
    const openreview = openReviewPaperUrl(rawUrl);
    let url = await assertPublicUrl(openreview || neuripsPaperLinks(rawUrl)?.abstractUrl || rawUrl, resolver, signal);
    if (openreview) return await scrapeOpenReview(url, {...options, resolver, fetcher, maximum, signal});
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      if (/(^|\.)sciencedirect\.com\.?$/i.test(url.hostname) || url.hostname === 'linkinghub.elsevier.com') {
        const candidate = await options.publisherMetadata?.(url.href);
        if (candidate) return candidate;
        throw new LinkMetadataError('Use the paper DOI or enable Crossref to identify a ScienceDirect article.', 'PAPER_ACCESS_BLOCKED');
      }
      const response = await beforeDeadline(fetcher(url, {
        redirect: 'manual', signal,
        headers: {Accept:'text/html,application/xhtml+xml', 'User-Agent':'LitraLib (public paper metadata)'},
      }), signal);
      try {
        if ([301,302,303,307,308].includes(response.status)) {
          if (redirects === MAX_REDIRECTS) throw new LinkMetadataError('The paper URL redirected too many times.', 'TOO_MANY_REDIRECTS');
          const location = response.headers.get('location');
          if (!location) throw new LinkMetadataError('The paper website returned an invalid redirect.');
          url = await assertPublicUrl(new URL(location,url), resolver, signal);
          continue;
        }
        if (!response.ok) throw new LinkMetadataError(`The paper website returned HTTP ${response.status}.`);
        const type = response.headers.get('content-type')?.toLowerCase() ?? '';
        if (!type.includes('text/html') && !type.includes('application/xhtml+xml')) throw new LinkMetadataError('The link must point to an HTML paper or abstract page.', 'UNSUPPORTED_PAGE_TYPE');
        const metadata = extractPaperMetadata(await readLimitedBody(response, maximum, signal), url);
        if (isChallengeTitle(metadata.title) || url.pathname === '/challenge') throw new LinkMetadataError('This is a browser verification page, not paper metadata. Open the original paper page in your browser and complete verification first.', 'PAPER_ACCESS_BLOCKED');
        if (!metadata.title) throw new LinkMetadataError('No paper title metadata was found on this page.', 'METADATA_NOT_FOUND');
        return metadata;
      } finally { if (!response.body?.locked) void response.body?.cancel().catch(() => {}); }
    }
  } catch (error) {
    if (signal.aborted) throw new LinkMetadataError('The paper website timed out.', 'LINK_SCRAPE_TIMEOUT');
    if (error instanceof LinkMetadataError) throw error;
    throw new LinkMetadataError('The paper website could not be fetched.');
  }
}

export function openReviewMetadata(note) {
  const value = key => {
    const field = note?.content?.[key];
    return field && typeof field === "object" && !Array.isArray(field) ? field.value : field;
  };
  const title = clean(value("title"), 1000);
  if (!title || isChallengeTitle(title) || note.replyto || !openReviewPaperUrl(`https://openreview.net/forum?id=${note.forum || note.id}`)) throw new LinkMetadataError("No public submission metadata was found.", "METADATA_NOT_FOUND");
  const venue = clean(value("venue"), 1000);
  const venueId = clean(value("venueid"), 1000);
  const invitations = [note.invitation, ...(note.invitations ?? [])].filter(Boolean).join(" ");
  const venueYear = yearFrom(`${venueId} ${venue} ${invitations}`);
  const date = Number(note.pdate ?? note.cdate ?? note.tcdate);
  const year = venueYear || (Number.isFinite(date) && date > 0 ? String(new Date(date).getUTCFullYear()) : "");
  const unpublished = !venue || /(?:submitted|under review|withdrawn|rejected|submission)/i.test(venue);
  const metadata = {
    title, authors: (Array.isArray(value("authors")) ? value("authors") : []).map(author => clean(author, 200)).filter(Boolean).join(" and "),
    abstract: clean(value("abstract")), year, type: unpublished ? "preprint" : /transactions|journal/i.test(venue) ? "article" : "inproceedings",
    journal: unpublished ? "" : venue, url: openReviewPaperUrl(`https://openreview.net/forum?id=${note.forum || note.id}`),
    doi: doiFrom(value("doi")),
  };
  const githubUrls = githubUrlsFrom([value("code"), value("code_url"), value("abstract"), value("supplementary_material")].filter(Boolean).join(" "));
  if (githubUrls.length) metadata.githubUrls = githubUrls;
  return Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== ""));
}

async function scrapeOpenReview(url, options) {
  let id = url.searchParams.get("id"), lastError;
  for (const host of ["api2.openreview.net", "api.openreview.net"]) {
    try {
      for (let depth = 0; depth < 2; depth++) {
        const endpoint = await assertPublicUrl(`https://${host}/notes?id=${encodeURIComponent(id)}`, options.resolver, options.signal);
        const signal = options.signal;
        const response = await beforeDeadline(options.fetcher(endpoint, { redirect: "manual", signal, headers: { Accept: "application/json", "User-Agent": "Paperlib-Private (+public paper metadata)" } }), signal);
        try {
        if (response.status === 403 || response.status === 401) throw new LinkMetadataError("OpenReview requires browser verification or this submission is not public. Open the original forum page in your browser; use its title or browser-extension capture after verification. No challenge-page metadata was imported.", "PAPER_ACCESS_BLOCKED");
        if (!response.ok) throw new LinkMetadataError(`OpenReview returned HTTP ${response.status}.`, response.status === 429 ? "OPENREVIEW_RATE_LIMITED" : "METADATA_NOT_FOUND");
        const body = JSON.parse(await readLimitedBody(response, options.maximum, signal));
        const note = body.notes?.find(item => item.id === id);
        if (!note) throw new LinkMetadataError("No public OpenReview submission was found.", "METADATA_NOT_FOUND");
        if (note.replyto && note.forum && note.forum !== id && /^[A-Za-z0-9_-]{1,128}$/.test(note.forum)) { id = note.forum; continue; }
        return openReviewMetadata(note);
        } finally { if (!response.body?.locked) void response.body?.cancel().catch(() => {}); }
      }
    } catch (error) { lastError = error; }
  }
  throw lastError instanceof LinkMetadataError ? lastError : new LinkMetadataError("OpenReview metadata could not be fetched. Try again later or capture the verified paper page in your browser.");
}
