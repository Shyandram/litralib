function safeHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.trim());
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function encodedIdentifier(value) {
  return encodeURIComponent(value).replaceAll("%2F", "/");
}

export function doiUrl(value) {
  if (typeof value !== "string") return "";
  const doi = value.trim().replace(/^doi:\s*/i, "").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  return doi ? `https://doi.org/${encodedIdentifier(doi)}` : "";
}

export function arxivUrl(value) {
  if (typeof value !== "string") return "";
  const identifier = value.trim()
    .replace(/^arxiv:\s*/i, "")
    .replace(/^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/\.pdf$/i, "");
  return identifier ? `https://arxiv.org/abs/${encodedIdentifier(identifier)}` : "";
}

function isArxivDoi(value) {
  return typeof value === "string" && /^\s*(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?10\.48550\/arxiv\./i.test(value);
}

function isArxivLandingUrl(value) {
  const url = safeHttpUrl(value);
  if (!url) return false;
  try {
    return /(^|\.)arxiv\.org$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function officialPaperUrl(paper = {}) {
  const savedUrl = safeHttpUrl(paper.url);
  if (savedUrl && !isArxivLandingUrl(savedUrl)) return savedUrl;
  return isArxivDoi(paper.doi) ? "" : doiUrl(paper.doi);
}

export function paperArxivUrl(paper = {}) {
  const explicit = arxivUrl(paper.arxiv);
  if (explicit) return explicit;
  if (isArxivDoi(paper.doi)) return arxivUrl(paper.doi.replace(/^.*10\.48550\/arxiv\./i, ""));
  return isArxivLandingUrl(paper.url) ? arxivUrl(paper.url) : "";
}

export function directPaperUrl(paper = {}) {
  return doiUrl(paper.doi) || officialPaperUrl(paper) || paperArxivUrl(paper);
}

export function isArxivPaper(paper = {}) {
  if (typeof paper.arxiv === "string" && paper.arxiv.trim()) return true;
  return [paper.doi, paper.url, paper.journal, paper.booktitle]
    .some((value) => typeof value === "string" && /\barxiv\b/i.test(value));
}

export function scholarTitleUrl(value) {
  const title = typeof value === "string" ? value.trim() : "";
  return title ? `https://scholar.google.com/scholar?q=${encodeURIComponent(`"${title}"`)}` : "";
}

export function paperLandingUrl(paper = {}) {
  return directPaperUrl(paper) || scholarTitleUrl(paper.title);
}
