import { abbreviatedCollection } from "./paper-collection.js?v=0.22.0";

export const PAPER_SORT_OPTIONS = [
  { id: "modified-desc", label: "Modified: newest" },
  { id: "modified-asc", label: "Modified: oldest" },
  { id: "added-desc", label: "Added: newest" },
  { id: "added-asc", label: "Added: oldest" },
  { id: "year-desc", label: "Year: newest" },
  { id: "year-asc", label: "Year: oldest" },
  { id: "title-asc", label: "Title: A to Z" },
  { id: "title-desc", label: "Title: Z to A" },
  { id: "collection-asc", label: "Collection: A to Z" },
  { id: "collection-desc", label: "Collection: Z to A" },
  { id: "tags-asc", label: "Tags: A to Z" },
  { id: "tags-desc", label: "Tags: Z to A" },
  { id: "slides-desc", label: "Slides: available first" },
  { id: "slides-asc", label: "Slides: unavailable first" },
  { id: "author-asc", label: "Author: A to Z" },
  { id: "priority-desc", label: "Priority: high to low" },
  { id: "priority-asc", label: "Priority: low to high" },
];

export const DEFAULT_PAPER_SORT = "added-desc";

export const TABLE_HEADER_SORT_DEFAULTS = Object.freeze({
  title: "title-asc",
  year: "year-desc",
  collection: "collection-asc",
  tags: "tags-asc",
  slides: "slides-desc",
});

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function validPaperSort(value) {
  return PAPER_SORT_OPTIONS.some(({ id }) => id === value) ? value : DEFAULT_PAPER_SORT;
}

export function nextTableHeaderSort(cycle = {}, field, baseline = DEFAULT_PAPER_SORT) {
  const primary = TABLE_HEADER_SORT_DEFAULTS[field];
  if (!primary) return { sort: validPaperSort(baseline), cycle: { field: "", step: 0 } };
  const step = cycle.field === field ? Number(cycle.step || 0) + 1 : 1;
  if (step >= 3) return { sort: validPaperSort(baseline), cycle: { field: "", step: 0 } };
  const reverse = primary.endsWith("-asc") ? field + "-desc" : field + "-asc";
  return { sort: step === 1 ? primary : reverse, cycle: { field, step } };
}

function text(paper, field) {
  return typeof paper?.[field] === "string" ? paper[field].trim() : "";
}

function compareText(field, direction = 1) {
  return (left, right) => direction * collator.compare(text(left, field), text(right, field));
}

function compareNumber(field, direction = 1) {
  return (left, right) => {
    const a = Number(left?.[field]);
    const b = Number(right?.[field]);
    const aValid = Number.isFinite(a) && a > 0;
    const bValid = Number.isFinite(b) && b > 0;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return aValid ? direction * (a - b) : 0;
  };
}

function compareDate(field, direction = 1) {
  return (left, right) => {
    const a = Date.parse(left?.[field] ?? "");
    const b = Date.parse(right?.[field] ?? "");
    const aValid = Number.isFinite(a);
    const bValid = Number.isFinite(b);
    if (aValid !== bValid) return aValid ? -1 : 1;
    return aValid ? direction * (a - b) : 0;
  };
}

function compareDerived(selector, direction = 1) {
  return (left, right) => {
    const a = String(selector(left) ?? "").trim();
    const b = String(selector(right) ?? "").trim();
    if (Boolean(a) !== Boolean(b)) return a ? -1 : 1;
    return direction * collator.compare(a, b);
  };
}

function displayedTitle(paper) {
  return text(paper, "titleAbbr") || text(paper, "title");
}

function collectionName(paper) {
  const collection = abbreviatedCollection(paper);
  return collection.short || collection.full;
}

function tagNames(paper) {
  return ["folders", "privateTags", "sharedTags", "tags"]
    .flatMap((field) => Array.isArray(paper?.[field]) ? paper[field] : [])
    .map((value) => String(value ?? "").trim())
    .filter(Boolean)
    .sort(collator.compare)
    .join("; ");
}

function compareSlides(direction = 1) {
  return (left, right) => direction * (Number(Boolean(left?.slides)) - Number(Boolean(right?.slides)));
}

const COMPARATORS = {
  "modified-desc": compareDate("updatedAt", -1),
  "modified-asc": compareDate("updatedAt", 1),
  "added-desc": compareDate("createdAt", -1),
  "added-asc": compareDate("createdAt", 1),
  "year-desc": compareNumber("year", -1),
  "year-asc": compareNumber("year", 1),
  "title-asc": compareDerived(displayedTitle, 1),
  "title-desc": compareDerived(displayedTitle, -1),
  "collection-asc": compareDerived(collectionName, 1),
  "collection-desc": compareDerived(collectionName, -1),
  "tags-asc": compareDerived(tagNames, 1),
  "tags-desc": compareDerived(tagNames, -1),
  "slides-desc": compareSlides(-1),
  "slides-asc": compareSlides(1),
  "author-asc": compareText("authors", 1),
  "priority-desc": compareNumber("priority", -1),
  "priority-asc": compareNumber("priority", 1),
};

export function sortPapers(papers, requestedSort = DEFAULT_PAPER_SORT) {
  const comparator = COMPARATORS[validPaperSort(requestedSort)];
  const titleTieBreaker = compareText("title");
  return [...papers].sort((left, right) => comparator(left, right) || titleTieBreaker(left, right));
}
