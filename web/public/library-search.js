import { abbreviatedCollection } from "./paper-collection.js?v=0.22.0";
import { authorSearchText } from "./author-search.js?v=0.22.0";

// The one library matcher. The browser (search box, command palette) and the server
// (paper lists, research picker, agent search) both use it, so a query matches the same papers everywhere.

function normalized(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function words(value) {
  const text = normalized(value);
  return text ? text.split(" ") : [];
}

function editDistanceAtMostOne(left, right) {
  if (left === right) return true;
  if (Math.abs(left.length - right.length) > 1) return false;
  let leftIndex = 0;
  let rightIndex = 0;
  let edits = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] === right[rightIndex]) {
      leftIndex += 1;
      rightIndex += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (left.length > right.length) leftIndex += 1;
    else if (right.length > left.length) rightIndex += 1;
    else {
      leftIndex += 1;
      rightIndex += 1;
    }
  }
  return edits + Number(leftIndex < left.length || rightIndex < right.length) <= 1;
}

function acronym(value) {
  return words(value).map((word) => word[0]).join("");
}

function tokenScore(queryToken, candidate) {
  if (queryToken === candidate) return 0;
  if (candidate.startsWith(queryToken)) return 1;
  if (candidate.includes(queryToken)) return 2;
  if (queryToken.length >= 4 && candidate.length >= 4 && editDistanceAtMostOne(queryToken, candidate)) return 4;
  return Number.POSITIVE_INFINITY;
}

// Same as fuzzyTextScore, for a value and needle that are already normalized and split.
function preparedTextScore(field, needle, queryTokens) {
  const text = field.value;
  if (text === needle) return 0;
  if (text.startsWith(needle)) return 1;
  if (text.includes(needle)) return 2;
  let total = 3;
  for (const queryToken of queryTokens) {
    let best = field.acronym === queryToken ? 1 : field.acronym.startsWith(queryToken) ? 2 : Number.POSITIVE_INFINITY;
    for (const candidate of field.words) best = Math.min(best, tokenScore(queryToken, candidate));
    if (!Number.isFinite(best)) return Number.POSITIVE_INFINITY;
    total += best;
  }
  return total;
}

function prepareField(scope, raw, weight) {
  const value = normalized(raw);
  if (!value) return null;
  const split = value.split(" ");
  return { scope, value, weight, words: split, acronym: split.map((word) => word[0]).join("") };
}

export function fuzzyTextScore(value, query = "") {
  const needle = normalized(query);
  if (!needle) return 0;
  const field = prepareField("other", value, 0);
  if (!field) return Number.POSITIVE_INFINITY;
  return preparedTextScore(field, needle, needle.split(" "));
}

const QUERY_SCOPES = new Set(["title", "author", "tag", "collection", "year", "type", "doi", "arxiv"]);

export function parseCommandPaletteQuery(value = "") {
  const filters = [];
  const text = String(value ?? "").replace(/(^|\s)(title|author|tag|collection|year|type|doi|arxiv):(?:"([^"]+)"|([^\s]+))/giu, (_match, prefix, scope, quoted, bare) => {
    const query = String(quoted ?? bare ?? "").trim();
    if (query && QUERY_SCOPES.has(scope.toLocaleLowerCase())) filters.push({ scope: scope.toLocaleLowerCase(), query });
    return prefix;
  }).trim().replace(/\s+/g, " ");
  return { text, filters };
}

// Parses once per search instead of once per paper.
export function compileLibraryQuery(query = "") {
  const parsed = parseCommandPaletteQuery(query);
  const needle = normalized(parsed.text);
  const filters = parsed.filters
    .map((filter) => ({ ...filter, needle: normalized(filter.query) }))
    .filter((filter) => filter.needle);
  if (!needle && !filters.length) return null;
  return { text: parsed.text, needle, tokens: needle ? needle.split(" ") : [], filters };
}

function baseFieldEntries(paper) {
  const collection = abbreviatedCollection(paper);
  return [
    ["title", paper.titleAbbr, 0],
    ["title", paper.title, 1],
    ["collection", collection.short, 1],
    ["author", authorSearchText(paper.authors), 3],
    ["collection", collection.full, 3],
    ["collection", paper.journal, 3],
    ["collection", paper.booktitle, 3],
    ["doi", paper.doi, 4],
    ["arxiv", paper.arxiv, 4],
    ["year", paper.year, 5],
    ["tag", paper.folders, 5],
    ["tag", paper.tags, 5],
    ["other", paper.githubUrls, 6],
    ["other", paper.url, 6],
    ["type", paper.type, 6],
    ["other", paper.publisher, 6],
    ["other", paper.abstract, 7],
    ["other", paper.note, 7],
  ];
}

function prepareEntries(entries) {
  return entries.flatMap(([scope, rawValue, weight]) => (Array.isArray(rawValue) ? rawValue : [rawValue])
    .map((raw) => prepareField(scope, raw, weight))
    .filter(Boolean));
}

// Base fields are cached per paper object and refreshed when updatedAt changes (the store
// sometimes updates papers in place). Viewer-specific tags are small and computed per call.
const fieldCache = new WeakMap();
function baseFields(paper) {
  const cached = fieldCache.get(paper);
  if (cached && cached.updatedAt === paper.updatedAt) return cached.fields;
  const fields = prepareEntries(baseFieldEntries(paper));
  fieldCache.set(paper, { updatedAt: paper.updatedAt, fields });
  return fields;
}

function viewerFields(tags) {
  return prepareEntries([
    ["tag", tags?.tagAbbreviations, 5],
    ["tag", tags?.privateTags, 5],
    ["tag", tags?.sharedTags, 5],
  ]);
}

// Lower is better; Infinity means no match. `tags` supplies the viewer's tagAbbreviations,
// privateTags and sharedTags; it defaults to the paper itself, as the browser passes them.
export function paperSearchScore(paper, compiled, tags = paper) {
  if (!compiled) return 0;
  const fields = [...baseFields(paper), ...viewerFields(tags)];
  let scopedScore = 0;
  for (const filter of compiled.filters) {
    let best = Number.POSITIVE_INFINITY;
    for (const field of fields) {
      if (field.scope !== filter.scope) continue;
      const match = filter.scope === "year"
        ? (field.value === filter.needle ? 0 : Number.POSITIVE_INFINITY)
        : ["doi", "arxiv"].includes(filter.scope)
          ? (field.value === filter.needle ? 0 : field.value.includes(filter.needle) ? 1 : Number.POSITIVE_INFINITY)
          : preparedTextScore(field, filter.needle, filter.needle.split(" "));
      if (Number.isFinite(match)) best = Math.min(best, field.weight * 10 + match);
    }
    if (!Number.isFinite(best)) return Number.POSITIVE_INFINITY;
    scopedScore += best;
  }
  if (!compiled.needle) return scopedScore;

  let bestPhrase = Number.POSITIVE_INFINITY;
  for (const field of fields) {
    const match = preparedTextScore(field, compiled.needle, compiled.tokens);
    if (Number.isFinite(match)) bestPhrase = Math.min(bestPhrase, field.weight * 10 + match);
  }

  let crossField = 20;
  for (const queryToken of compiled.tokens) {
    let bestToken = Number.POSITIVE_INFINITY;
    for (const field of fields) {
      let match = field.acronym === queryToken ? 1 : field.acronym.startsWith(queryToken) ? 2 : Number.POSITIVE_INFINITY;
      for (const candidate of field.words) match = Math.min(match, tokenScore(queryToken, candidate));
      if (Number.isFinite(match)) bestToken = Math.min(bestToken, field.weight * 4 + match);
    }
    if (!Number.isFinite(bestToken)) return Number.isFinite(bestPhrase) ? scopedScore + bestPhrase : bestPhrase;
    crossField += bestToken;
  }
  return scopedScore + Math.min(bestPhrase, crossField);
}

function timestamp(paper) {
  const value = Date.parse(paper.updatedAt ?? paper.createdAt ?? "");
  return Number.isFinite(value) ? value : 0;
}

// All matching papers. Without `rank` the input order is kept; with it, best match first,
// then most recently modified, then title.
export function searchLibrary(papers, query = "", { rank = false, tagsFor = null } = {}) {
  const compiled = compileLibraryQuery(query);
  if (!compiled) return [...papers];
  const scored = [];
  for (const paper of papers) {
    const score = paperSearchScore(paper, compiled, tagsFor ? tagsFor(paper) : paper);
    if (Number.isFinite(score)) scored.push({ paper, score });
  }
  if (rank) scored.sort((left, right) => left.score - right.score || timestamp(right.paper) - timestamp(left.paper) || normalized(left.paper.title).localeCompare(normalized(right.paper.title)));
  return scored.map(({ paper }) => paper);
}

export function paperMatchesSearch(paper, query = "") {
  const compiled = compileLibraryQuery(query);
  return !compiled || Number.isFinite(paperSearchScore(paper, compiled));
}

export function rankCommandPalettePapers(papers, query = "", limit = 8) {
  const rawQuery = String(query ?? "").trim();
  if (!rawQuery) return [...papers].sort((left, right) => timestamp(right) - timestamp(left) || normalized(left.title).localeCompare(normalized(right.title))).slice(0, limit);
  return searchLibrary(papers, rawQuery, { rank: true }).slice(0, limit);
}
