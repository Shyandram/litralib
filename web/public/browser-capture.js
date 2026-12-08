import { isChallengeTitle, openReviewPaperUrl } from "./openreview-links.js?v=0.22.0";

function limited(value, maximum) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function safeHttpUrl(value) {
  try {
    const url = new URL(limited(value, 2048));
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

export function readBrowserCapture(search = "") {
  const params = new URLSearchParams(search);
  if (params.get("paperlibCapture") !== "1") return null;
  const capture = {
    title: limited(params.get("title"), 1000),
    authors: limited(params.get("authors"), 2000),
    year: limited(params.get("year"), 12),
    journal: limited(params.get("journal"), 500),
    doi: limited(params.get("doi"), 300),
    arxiv: limited(params.get("arxiv"), 100),
    url: safeHttpUrl(params.get("url")),
  };
  capture.url = openReviewPaperUrl(capture.url) || capture.url;
  if (isChallengeTitle(capture.title)) for (const key of ["title", "authors", "year", "journal", "doi", "arxiv"]) capture[key] = "";
  return capture.url || capture.title || capture.doi || capture.arxiv ? capture : null;
}

export function captureClearedUrl(location = {}) {
  return `${location.pathname || "/"}${location.hash || ""}`;
}
