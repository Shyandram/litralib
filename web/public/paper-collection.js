import { isArxivPaper } from "./paper-links.js?v=0.22.0";

const COMMON_COLLECTION_ABBREVIATIONS = [
  [/winter conference on applications of computer vision/i, "WACV"],
  [/computer vision and pattern recognition workshops?/i, "CVPRW"],
  [/computer vision and pattern recognition/i, "CVPR"],
  [/international conference on computer vision workshops?/i, "ICCVW"],
  [/international conference on computer vision/i, "ICCV"],
  [/\beccv(?:\s+\d{4})?\s+workshops?\b/i, "ECCVW"],
  [/\beccv\b/i, "ECCV"],
  [/european conference on computer vision workshops?/i, "ECCVW"],
  [/european conference on computer vision/i, "ECCV"],
  [/neural information processing systems/i, "NeurIPS"],
  [/international conference on machine learning/i, "ICML"],
  [/learning representations/i, "ICLR"],
  [/pattern analysis and machine intelligence/i, "TPAMI"],
  [/transactions on image processing/i, "TIP"],
  [/transactions on graphics/i, "TOG"],
  [/international journal of computer vision/i, "IJCV"],
  [/journal of machine learning research/i, "JMLR"],
  [/association for computational linguistics/i, "ACL"],
  [/empirical methods in natural language processing/i, "EMNLP"],
  [/joint conference on artificial intelligence/i, "IJCAI"],
  [/conference on artificial intelligence/i, "AAAI"],
  [/circuits and systems for video technology/i, "TCSVT"],
  [/visualization and computer graphics/i, "TVCG"],
  [/transactions on multimedia/i, "TMM"],
  [/communications of the acm/i, "CACM"],
];

const WORKSHOP = /\bworkshops?\b/i;
const KNOWN = (value) => COMMON_COLLECTION_ABBREVIATIONS.some(([pattern]) => pattern.test(value.replace(/[{}]/g, "")));

function publicationVenue(paper = {}) {
  const candidates = [paper.booktitle, paper.journal, paper.series, paper.organization, paper.note]
    .filter((value) => typeof value === "string" && value.trim())
    .map((value) => value.trim());
  // A field naming the workshop wins: imported records often carry the main conference in booktitle and
  // the workshop (from the DOI) in journal.
  const conference = candidates.find((value) => KNOWN(value) && WORKSHOP.test(value)) ?? candidates.find(KNOWN);
  if (conference) return conference;
  return candidates.find((value) => !/\barxiv\b|\bcorr\b|\blecture notes in computer science\b/i.test(value)) ?? "";
}

// Workshop evidence outside the venue text: a CVF open-access address (".../CVPR2026W/NTIRE/...") or an IEEE
// workshop DOI ("10.1109/cvprw..."). Returns { base: "CVPR", name: "NTIRE" | "" } or null.
const CVF_WORKSHOP = /openaccess\.thecvf\.com\/content\/(CVPR|ICCV|WACV)\d{4}W\/([A-Za-z0-9+-]{2,16})\//i;
const CVF_WORKSHOP_OLD = /openaccess\.thecvf\.com\/content_(cvpr|iccv)(?:w_\d{4}|_\d{4}_workshops)\//i;
const IEEE_WORKSHOP_DOI = /^10\.1109\/(cvpr|iccv|wacv)w\d/i;
function workshopEvidence(paper = {}) {
  const urls = [paper.url, paper.pdfUrl, ...(Array.isArray(paper.urls) ? paper.urls : []), ...(Array.isArray(paper.links) ? paper.links : [])].filter((value) => typeof value === "string");
  for (const url of urls) {
    const match = url.match(CVF_WORKSHOP);
    if (match) return { base: match[1].toUpperCase(), name: match[2].toUpperCase() };
    const old = url.match(CVF_WORKSHOP_OLD);
    if (old) return { base: old[1].toUpperCase(), name: "" };
  }
  const doi = typeof paper.doi === "string" ? paper.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "") : "";
  const fromDoi = doi.match(IEEE_WORKSHOP_DOI);
  return fromDoi ? { base: fromDoi[1].toUpperCase(), name: "" } : null;
}

// Challenge series held at workshops, named in a workshop paper's title ("NTIRE 2017 challenge on ...").
const SERIES = /\b(NTIRE|AIM|MIPI|CLIC|PBVS|UG2\+?)\s+20\d\d\b/i;

function abbreviation(full) {
  const parenthetical = full.match(/[([]([A-Z][A-Z0-9-]{1,11})[)\]]/)?.[1];
  if (parenthetical) return { full, short: parenthetical };
  const searchable = full.replace(/[{}]/g, "");
  const known = COMMON_COLLECTION_ABBREVIATIONS.find(([pattern]) => pattern.test(searchable));
  if (known) return { full, short: known[1] };
  if (searchable.length <= 16) return { full, short: searchable };
  const ignored = new Set(["a", "an", "and", "for", "in", "of", "on", "the", "to", "with", "ieee", "acm"]);
  const words = searchable.match(/[A-Za-z0-9]+/g) ?? [];
  const initials = words.filter((word) => !ignored.has(word.toLowerCase())).map((word) => word[0]).join("").toUpperCase();
  return { full, short: initials.length >= 2 && initials.length <= 10 ? initials : `${searchable.slice(0, 13).trim()}…` };
}

export function abbreviatedCollection(paper = {}) {
  const venue = publicationVenue(paper);
  let publication = venue ? { ...abbreviation(venue), kind: "publication" } : null;
  // Workshop papers: a main-conference label becomes the workshop label (CVPR -> CVPRW), and a known
  // workshop or challenge series is added (CVPRW-NTIRE).
  const evidence = workshopEvidence(paper);
  if (evidence && (!publication || publication.short === evidence.base)) {
    publication = { full: `${venue || evidence.base} · ${evidence.name ? `${evidence.name} workshop` : "Workshops"}`, short: `${evidence.base}W`, kind: "publication" };
  }
  if (publication && /^[A-Z]+W$/.test(publication.short)) {
    const series = evidence?.name || (typeof paper.title === "string" ? paper.title.match(SERIES)?.[1]?.toUpperCase() : "");
    if (series && series !== publication.short) publication = { ...publication, short: `${publication.short}-${series}` };
  }
  const preprint = isArxivPaper(paper)
    ? { full: paper.arxiv ? `arXiv:${paper.arxiv}` : paper.url || paper.doi || "arXiv", short: "arXiv", kind: "preprint" }
    : null;
  const primary = publication || preprint || { full: "Library", short: "Library", kind: "library" };
  return { ...primary, publication, preprint, properties: [publication, preprint].filter(Boolean) };
}
