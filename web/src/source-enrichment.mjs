import { piArxivId } from "../public/pi-source.js";
import { openReviewPaperUrl } from "../public/openreview-links.js";

const OFFICIAL_HOSTS = ["doi.org", "dx.doi.org", "openaccess.thecvf.com", "openreview.net", "ieeexplore.ieee.org", "dl.acm.org", "link.springer.com", "nature.com", "sciencedirect.com", "onlinelibrary.wiley.com", "proceedings.mlr.press", "proceedings.neurips.cc", "papers.nips.cc", "ojs.aaai.org", "aclanthology.org", "jmlr.org", "pubmed.ncbi.nlm.nih.gov", "pmc.ncbi.nlm.nih.gov", "academic.oup.com", "journals.sagepub.com", "tandfonline.com"];
const text = value => typeof value === "string" ? value.trim() : "";
function doi(value) {
  const id = text(value).replace(/^doi:\s*/i, "").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  return /^10\.\d{4,9}\/\S+$/i.test(id) ? id : "";
}
const arxivDoi = value => /^10\.48550\/arxiv\./i.test(value);
const baseArxiv = value => value.replace(/v\d+$/i, "").toLowerCase();
function url(value) {
  try {
    const parsed = new URL(text(value));
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) return null;
    parsed.protocol = "https:"; parsed.hash = "";
    return parsed;
  } catch { return null; }
}
function officialUrl(value) {
  const parsed = url(value);
  if (!parsed || parsed.pathname === "/") return "";
  if (["doi.org", "dx.doi.org"].includes(parsed.hostname)) {
    try { if (!doi(decodeURIComponent(parsed.pathname.slice(1)))) return ""; } catch { return ""; }
  }
  if (["openreview.net", "www.openreview.net"].includes(parsed.hostname)) return openReviewPaperUrl(parsed.href);
  return OFFICIAL_HOSTS.some(host => parsed.hostname === host || parsed.hostname === `www.${host}`) ? parsed.href : "";
}
function paperDoi(paper) {
  const parsed = url(paper.url);
  try { return doi(paper.doi) || (parsed && ["doi.org", "dx.doi.org"].includes(parsed.hostname) ? doi(decodeURIComponent(parsed.pathname.slice(1))) : ""); }
  catch { return doi(paper.doi); }
}
const preprintVenue = value => /\barxiv\b|\bcorr\b|preprint|under review|submitted to/i.test(value);
export function sourceIdentifiers(paper) { return { doi: paperDoi(paper).toLowerCase(), arxiv: baseArxiv(piArxivId(paper)) }; }

// Only bibliographic fields are eligible. Ownership, title abbreviations,
// tags, private state, attachments, notes and saved insights are never copied.
export function sourceEnrichment(existing, input, otherPapers = []) {
  const incomingArxiv = piArxivId(input), savedArxiv = piArxivId(existing);
  const incomingDoi = paperDoi(input), savedDoi = paperDoi(existing);
  const incomingOfficial = officialUrl(input.url);
  if (!incomingArxiv && !incomingDoi && !incomingOfficial) return null;
  if (incomingArxiv && savedArxiv && baseArxiv(incomingArxiv) !== baseArxiv(savedArxiv)) return null;
  if (incomingDoi && savedDoi && !arxivDoi(incomingDoi) && !arxivDoi(savedDoi) && incomingDoi.toLowerCase() !== savedDoi.toLowerCase()) return null;
  const identifiers = sourceIdentifiers(input);
  if (otherPapers.some(paper => paper.id !== existing.id && ((identifiers.doi && sourceIdentifiers(paper).doi === identifiers.doi) || (identifiers.arxiv && sourceIdentifiers(paper).arxiv === identifiers.arxiv)))) return null;
  const patch = {};
  const set = (field, value) => { if (text(existing[field]) !== value) patch[field] = value; };
  if (incomingArxiv) {
    const currentVersion = Number(savedArxiv.match(/v(\d+)$/i)?.[1] ?? 0);
    const newVersion = Number(incomingArxiv.match(/v(\d+)$/i)?.[1] ?? 0);
    if (!text(existing.arxiv) || newVersion > currentVersion) set("arxiv", incomingArxiv);
  } else if (savedArxiv && !text(existing.arxiv) && incomingOfficial) set("arxiv", savedArxiv);
  if (incomingDoi && (!savedDoi || (!text(existing.doi) && incomingDoi.toLowerCase() === savedDoi.toLowerCase()) || (arxivDoi(savedDoi) && !arxivDoi(incomingDoi)))) set("doi", incomingDoi);
  if (incomingOfficial && !officialUrl(existing.url)) set("url", incomingOfficial);
  else if (incomingArxiv && !text(existing.url)) set("url", `https://arxiv.org/abs/${incomingArxiv}`);
  const incomingPublished = Boolean((incomingOfficial || (incomingDoi && !arxivDoi(incomingDoi))) && [input.booktitle, input.journal].some(value => text(value) && !preprintVenue(value)));
  const savedPublished = [existing.booktitle, existing.journal].some(value => text(value) && !preprintVenue(value));
  if (incomingPublished && !savedPublished) {
    for (const field of ["journal", "booktitle", "publisher", "year", "month", "volume", "number", "pages", "series", "issn", "isbn"]) {
      const value = text(input[field]);
      if (value && !preprintVenue(value)) set(field, value);
      else if (["journal", "booktitle"].includes(field) && preprintVenue(text(existing[field]))) set(field, "");
    }
    set("type", ["article", "inproceedings", "proceedings", "incollection"].includes(input.type) ? input.type : text(input.booktitle) ? "inproceedings" : "article");
  }
  for (const field of ["authors", "abstract", "year"]) {
    if (!text(existing[field]) && text(input[field])) set(field, text(input[field]));
  }
  return Object.keys(patch).length ? patch : null;
}
