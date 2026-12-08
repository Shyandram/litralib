import { fallbackPaper } from "./capture-utils.js";
import { DEFAULT_SERVER, normalizedServerUrl } from "./server-settings.js";

const elements = {
  title: document.querySelector("#paper-title"),
  meta: document.querySelector("#paper-meta"),
  url: document.querySelector("#paper-url"),
  status: document.querySelector("#status"),
  add: document.querySelector("#add-button"),
  open: document.querySelector("#open-button"),
  settings: document.querySelector("#settings-button"),
  retry: document.querySelector("#retry-button"),
  server: document.querySelector("#server-name"),
};

let capturedPaper = null;
let opening = false;

async function serverUrl() {
  const saved = await chrome.storage.sync.get({ serverUrl: DEFAULT_SERVER });
  const server = normalizedServerUrl(saved.serverUrl);
  elements.server.textContent = new URL(server).host;
  elements.server.title = server;
  return server;
}

function extractPaperFromPage() {
  const text = (value, maximum = 2000) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, maximum) : "";
  const metas = [...document.querySelectorAll("meta")];
  const values = (...names) => {
    const wanted = new Set(names.map((name) => name.toLocaleLowerCase()));
    return metas
      .filter((meta) => wanted.has((meta.getAttribute("name") || meta.getAttribute("property") || meta.getAttribute("itemprop") || "").toLocaleLowerCase()))
      .map((meta) => text(meta.content))
      .filter(Boolean);
  };
  const first = (...names) => values(...names)[0] || "";
  const jsonLd = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const value = JSON.parse(script.textContent || "null");
      jsonLd.push(...(Array.isArray(value) ? value : [value]));
    } catch {}
  }
  const scholarly = jsonLd.flatMap((entry) => Array.isArray(entry?.["@graph"]) ? entry["@graph"] : [entry])
    .find((entry) => /ScholarlyArticle|Article|Report|TechArticle/i.test([entry?.["@type"]].flat().join(" "))) || {};
  const structuredAuthors = [scholarly.author].flat().filter(Boolean).map((author) => text(typeof author === "string" ? author : author.name)).filter(Boolean);
  const canonical = document.querySelector('link[rel="canonical"]')?.href || "";
  const pageUrl = first("citation_public_url", "og:url") || canonical || location.href;
  const doiCandidate = first("citation_doi", "prism.doi", "dc.identifier", "dc.identifier.doi") || text(scholarly.identifier?.value || scholarly.identifier || scholarly.sameAs, 300);
  const doiMatch = doiCandidate.match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i) || document.body?.innerText?.slice(0, 12000).match(/doi:\s*(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)/i);
  const doi = text(doiMatch?.[1] || doiMatch?.[0] || doiCandidate, 300).replace(/[).,;]+$/, "");
  const arxivMatch = [first("citation_arxiv_id", "arxiv"), doi, pageUrl].join(" ").match(/(?:arxiv:\s*|arxiv\.org\/(?:abs|pdf)\/|10\.48550\/arxiv\.)([a-z-]+\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?/i);
  const date = first("citation_publication_date", "citation_online_date", "citation_date", "dc.issued", "dc.date", "dc.date.issued", "prism.publicationdate", "prism.coverdate", "article:published_time") || text(scholarly.datePublished, 40);
  const authors = values("citation_author", "eprints.creators_name", "dc.creator", "dc.contributor.author");
  return {
    title: text(first("citation_title", "eprints.title", "dc.title", "og:title", "twitter:title") || scholarly.headline || scholarly.name || document.title, 1000),
    authors: text((authors.length ? authors : structuredAuthors).join("; "), 2000),
    year: date.match(/(?:19|20)\d{2}/)?.[0] || "",
    journal: text(first("citation_conference_title", "citation_journal_title", "citation_inbook_title", "prism.publicationname", "dc.relation.ispartof", "dc.source") || scholarly.isPartOf?.name, 500),
    doi,
    arxiv: arxivMatch?.[1] || "",
    url: text(pageUrl, 2048),
  };
}

function render(paper) {
  elements.title.textContent = paper.title || "Untitled paper page";
  elements.meta.textContent = [paper.authors, paper.journal, paper.year, paper.doi ? "DOI " + paper.doi : "", paper.arxiv ? "arXiv " + paper.arxiv : ""].filter(Boolean).join(" · ");
  elements.url.textContent = paper.url;
  elements.url.title = paper.url;
  elements.add.disabled = !(paper.url || paper.doi || paper.arxiv);
  elements.status.textContent = elements.add.disabled
    ? "Open a public paper page first."
    : paper.arxiv && !paper.authors
      ? "arXiv PDF recognized. LitraLib will fetch its metadata."
      : "Check details and duplicates before saving. Nothing is saved yet.";
}

async function captureCurrentTab() {
  capturedPaper = null;
  elements.add.disabled = true;
  elements.retry.hidden = true;
  elements.status.textContent = "Reading this tab…";
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error("No active tab found.");
  const fallback = fallbackPaper(tab);
  if (!fallback.url) {
    elements.title.textContent = "Open a paper page to begin";
    elements.meta.textContent = "";
    elements.url.textContent = "";
    elements.status.textContent = "Browser settings and local files cannot be captured. Open a paper website or an online PDF.";
    elements.retry.hidden = false;
    return;
  }
  try {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPaperFromPage });
    const extracted = result?.result || {};
    capturedPaper = Object.fromEntries(Object.keys(fallback).map((field) => {
      const value = field === "url" && !/^https?:\/\//i.test(extracted[field] || "") ? "" : extracted[field];
      return [field, value || fallback[field]];
    }));
  } catch {
    capturedPaper = fallback;
  }
  render(capturedPaper);
}

async function openPaperlib(capture = false) {
  if (opening || (capture && !capturedPaper)) return;
  opening = true;
  const wasDisabled = elements.add.disabled;
  elements.add.disabled = elements.open.disabled = true;
  elements.status.textContent = "Opening your library…";
  try {
    const base = await serverUrl();
    const target = new URL(base);
    if (capture) {
      target.searchParams.set("paperlibCapture", "1");
      for (const [field, value] of Object.entries(capturedPaper)) if (value) target.searchParams.set(field, value);
    }
    await chrome.tabs.create({ url: target.href });
    window.close();
  } catch (error) {
    elements.status.textContent = `Could not open the library. ${error.message} Check Server settings, then try again.`;
  } finally {
    opening = false;
    elements.add.disabled = wasDisabled;
    elements.open.disabled = false;
  }
}

elements.add.addEventListener("click", () => openPaperlib(true));
elements.open.addEventListener("click", () => openPaperlib(false));
elements.settings.addEventListener("click", () => chrome.runtime.openOptionsPage().catch(error => { elements.status.textContent = error.message; }));

async function initialize() {
  try {
    await serverUrl();
    await captureCurrentTab();
  } catch (error) {
    elements.title.textContent = "Capture is unavailable";
    elements.status.textContent = `${error.message} Check Server settings or try again.`;
    elements.add.disabled = true;
    elements.retry.hidden = false;
  }
}
elements.retry.addEventListener("click", initialize);
void initialize();
