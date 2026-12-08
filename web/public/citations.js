import { parseAuthorNames } from "./author-search.js?v=0.22.0";

export const CITATION_STYLES = [
  { id: "apa", label: "APA" },
  { id: "mla", label: "MLA" },
  { id: "chicago", label: "Chicago" },
  { id: "harvard", label: "Harvard" },
  { id: "vancouver", label: "Vancouver" },
  { id: "ieee", label: "IEEE" },
];

function clean(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function end(value, mark = ".") {
  const text = clean(value);
  return text && !/[.!?]$/.test(text) ? `${text}${mark}` : text;
}

function people(value) {
  return parseAuthorNames(value);
}

function initials(given, dots = true) {
  return clean(given).split(/[\s-]+/).filter(Boolean).map((part) => `${part[0]?.toUpperCase() ?? ""}${dots ? "." : ""}`).join(dots ? " " : "");
}

function naturalName(person) {
  return [person.given, person.family].filter(Boolean).join(" ");
}

function invertedName(person, initialOnly = false, dots = true) {
  const given = initialOnly ? initials(person.given, dots) : person.given;
  return [person.family, given].filter(Boolean).join(", ");
}

function apaAuthors(list) {
  const names = list.map((person) => invertedName(person, true));
  if (names.length < 2) return names[0] ?? "Unknown author";
  if (names.length === 2) return `${names[0]}, & ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, & ${names.at(-1)}`;
}

function proseAuthors(list, etAl = false) {
  if (!list.length) return "Unknown author";
  if (etAl && list.length > 2) return `${invertedName(list[0])}, et al.`;
  const names = list.map((person, index) => index === 0 ? invertedName(person) : naturalName(person));
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

function harvardAuthors(list) {
  const names = list.map((person) => `${person.family}, ${initials(person.given)}`.trim());
  if (!names.length) return "Unknown author";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function vancouverAuthors(list) {
  const names = list.slice(0, 6).map((person) => `${person.family} ${initials(person.given, false)}`.trim());
  if (!names.length) return "Unknown author";
  return `${names.join(", ")}${list.length > 6 ? ", et al" : ""}`;
}

function locator(paper, { doiLabel = false } = {}) {
  const doi = clean(paper.doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  if (doi) return doiLabel ? `doi:${doi}` : `https://doi.org/${doi}`;
  return clean(paper.url) || (paper.arxiv ? `https://arxiv.org/abs/${clean(paper.arxiv)}` : "");
}

function volumeIssue(paper) {
  const volume = clean(paper.volume);
  const issue = clean(paper.number);
  return `${volume}${issue ? `(${issue})` : ""}`;
}

function apa(paper, authors) {
  const venue = clean(paper.journal || paper.booktitle);
  const publication = [venue, volumeIssue(paper), clean(paper.pages)].filter(Boolean).join(", ");
  return [
    `${apaAuthors(authors)} (${clean(paper.year) || "n.d."}).`,
    end(paper.title),
    publication ? end(publication) : "",
    locator(paper),
  ].filter(Boolean).join(" ");
}

function mla(paper, authors) {
  const venue = clean(paper.journal || paper.booktitle);
  const details = [
    venue,
    paper.volume ? `vol. ${clean(paper.volume)}` : "",
    paper.number ? `no. ${clean(paper.number)}` : "",
    clean(paper.year),
    paper.pages ? `pp. ${clean(paper.pages)}` : "",
  ].filter(Boolean).join(", ");
  return [end(proseAuthors(authors, true)), `“${clean(paper.title)}.”`, details ? end(details) : "", locator(paper)].filter(Boolean).join(" ");
}

function chicago(paper, authors) {
  const venue = clean(paper.journal || paper.booktitle);
  const publication = [venue, volumeIssue(paper), paper.year ? `(${clean(paper.year)})` : "", paper.pages ? `: ${clean(paper.pages)}` : ""].filter(Boolean).join(" ").replace(/ \: /, ": ");
  return [end(proseAuthors(authors)), `“${clean(paper.title)}.”`, publication ? end(publication) : "", locator(paper)].filter(Boolean).join(" ");
}

function harvard(paper, authors) {
  const venue = clean(paper.journal || paper.booktitle);
  const publication = [venue, volumeIssue(paper), paper.pages ? `pp. ${clean(paper.pages)}` : ""].filter(Boolean).join(", ");
  return [
    `${harvardAuthors(authors)} (${clean(paper.year) || "n.d."})`,
    `‘${clean(paper.title)}’,`,
    publication ? end(publication) : "",
    locator(paper),
  ].filter(Boolean).join(" ");
}

function vancouver(paper, authors) {
  const venue = clean(paper.journal || paper.booktitle);
  const issue = volumeIssue(paper);
  const publication = `${clean(paper.year)}${issue ? `;${issue}` : ""}${paper.pages ? `:${clean(paper.pages)}` : ""}`;
  return [end(vancouverAuthors(authors)), end(paper.title), venue ? end(venue) : "", publication ? end(publication) : "", locator(paper, { doiLabel: true })].filter(Boolean).join(" ");
}

function ieee(paper, authors) {
  const name = (person) => [initials(person.given), person.family].filter(Boolean).join(" ");
  const names = authors.map(name);
  const authorText = !names.length ? "Unknown author" : names.length > 6 ? `${names[0]} et al.` : names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const doi = clean(paper.doi).replace(/^doi:\s*/i, "").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  const conference = paper.type === "inproceedings" || (!clean(paper.journal) && Boolean(clean(paper.booktitle)));
  const venue = clean(paper.journal || paper.booktitle);
  const publication = [
    venue ? `${conference ? "in " : ""}${venue}` : paper.arxiv ? `arXiv preprint arXiv:${clean(paper.arxiv)}` : "",
    conference ? clean(paper.year) : "",
    paper.volume ? `vol. ${clean(paper.volume)}` : "",
    paper.number ? `no. ${clean(paper.number)}` : "",
    paper.pages ? `${/[-–]/.test(clean(paper.pages)) ? "pp." : "p."} ${clean(paper.pages).replace(/--/g, "-")}` : "",
    conference ? "" : clean(paper.year),
    doi ? `doi: ${doi}` : "",
  ].filter(Boolean).join(", ");
  const citation = `[1] ${authorText}, “${clean(paper.title).replace(/[.!?]$/, "")},”${publication ? " " + publication : ""}.`;
  return doi ? citation : [citation, locator(paper) ? `[Online]. Available: ${locator(paper)}` : ""].filter(Boolean).join(" ");
}

const FORMATTERS = { apa, mla, chicago, harvard, vancouver, ieee };

export function formatCitation(paper, style = "apa") {
  const formatter = FORMATTERS[style] ?? FORMATTERS.apa;
  return formatter(paper ?? {}, people(paper?.authors));
}
