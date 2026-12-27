import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { normalizeAuthorNames } from "../public/author-search.js";
import { githubUrlsFrom } from "./github-links.mjs";
import { searchLibrary } from "../public/library-search.js";
import { normalizeTagVocabulary } from "./tag-vocabulary.mjs";
import { importTopics } from "./import-topics.mjs";
import { normalizeTagUndo } from "./tag-curator.mjs";
import { sourceEnrichment, sourceIdentifiers } from "./source-enrichment.mjs";
import { normalizeAnnotationOwners } from "./reader-annotations.mjs";
import { normalizeCommunityComments } from "./community-comments.mjs";

export const MAX_LIBRARY_PAPERS = 20_000;
export class LibraryStoreError extends Error {
  constructor(message) { super(message); this.status = 409; this.code = 'LIBRARY_LIMIT_REACHED'; }
}

const STRING_FIELDS = [
  "title",
  "titleAbbr",
  "authors",
  "type",
  "abstract",
  "doi",
  "arxiv",
  "issn",
  "isbn",
  "journal",
  "booktitle",
  "year",
  "month",
  "volume",
  "number",
  "pages",
  "publisher",
  "series",
  "edition",
  "editor",
  "howpublished",
  "organization",
  "school",
  "institution",
  "address",
  "note",
];

function cleanText(value, limit = 20_000) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function cleanList(value, limit = 100) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => cleanText(item, 100)).filter(Boolean))].slice(0, limit);
}

function publicTagsFromPapers(papers) {
  return cleanList(papers.flatMap((paper) => paper.folders ?? []), Infinity).sort((a, b) => a.localeCompare(b));
}

function cleanFolderAbbreviations(value, folders = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const validFolders = new Set(folders);
  return Object.fromEntries(
    Object.entries(value)
      .map(([folder, abbreviation]) => [cleanText(folder, 100), cleanText(abbreviation, 24)])
      .filter(([folder, abbreviation]) => validFolders.has(folder) && abbreviation),
  );
}

function cleanPrivateTagsMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([accountId, tags]) => [cleanText(accountId, 80), cleanList(tags)])
      .filter(([accountId, tags]) => accountId && tags.length),
  );
}

function cleanPriorityMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([accountId, level]) => [cleanText(accountId, 80), Number.parseInt(level, 10)])
      .filter(([accountId, level]) => accountId && Number.isInteger(level) && level >= 1 && level <= 3),
  );
}

export const READING_STATUSES = ["want", "reading", "done"];

function cleanReadingStatusMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([accountId, status]) => [cleanText(accountId, 80), String(status)])
      .filter(([accountId, status]) => accountId && READING_STATUSES.includes(status)),
  );
}

function priorityFromLegacyRating(value) {
  const rating = Number.parseInt(value, 10);
  if (!Number.isFinite(rating) || rating <= 0) return 0;
  if (rating <= 2) return 1;
  if (rating <= 4) return 2;
  return 3;
}

function cleanHttpUrl(value) {
  const raw = cleanText(value, 4_000);
  if (!raw) return "";
  try {
    const url = new URL(raw);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function hasCompleteReference(input) {
  return Boolean(
    cleanText(input?.title, 1_000) && normalizeAuthorNames(input?.authors) && cleanText(input?.year, 12),
  );
}

function normalizedDoi(value) {
  return cleanText(value, 4_000)
    .toLocaleLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "")
    .replace(/^doi:\s*/, "")
    .replace(/[),.;]+$/, "")
    .trim();
}

export function normalizedArxiv(value) {
  const raw = cleanText(value, 4_000).toLocaleLowerCase().replace(/^arxiv:\s*/, "");
  const fromUrl = raw.match(/arxiv\.org\/(?:abs|pdf)\/([^?#]+)/)?.[1] ?? raw;
  return fromUrl.replace(/\.pdf$/, "").replace(/v\d+$/, "").replace(/[),.;]+$/, "").trim();
}

function normalizedTitle(value) {
  return cleanText(value, 1_000)
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizePaper(input, existing = {}) {
  const paper = { ...existing };
  for (const field of STRING_FIELDS) {
    if (!Object.hasOwn(input, field)) continue;
    paper[field] = field === "authors" ? normalizeAuthorNames(input[field]).slice(0, 2_000) : cleanText(input[field]);
  }
  paper.titleAbbr = cleanText(paper.titleAbbr, 80);
  if (Object.hasOwn(input, "url")) paper.url = cleanHttpUrl(input.url);
  if (Object.hasOwn(input, "githubUrls")) paper.githubUrls = githubUrlsFrom(input.githubUrls);
  if (Object.hasOwn(input, "folders")) paper.folders = cleanList(input.folders);
  if (Object.hasOwn(input, "tags")) paper.folders = cleanList([...(paper.folders ?? []), ...cleanList(input.tags)]);
  paper.tags = [];
  if (Object.hasOwn(input, "rating")) {
    const rating = Number.parseInt(input.rating, 10);
    paper.rating = Number.isFinite(rating) ? Math.min(5, Math.max(0, rating)) : 0;
  }
  paper.type ||= paper.arxiv ? "preprint" : "article";
  paper.title ||= "Untitled paper";
  paper.authors ||= "";
  paper.year ||= "";
  paper.tags ||= [];
  paper.folders ||= [];
  paper.githubUrls ||= [];
  paper.rating ??= 0;
  paper.ownerId = cleanText(existing.ownerId, 80) || "admin";
  paper.privateTagsByOwner = cleanPrivateTagsMap(existing.privateTagsByOwner);
  paper.starredBy = cleanList(existing.starredBy, Infinity);
  paper.priorityByOwner = cleanPriorityMap(existing.priorityByOwner);
  paper.readingStatusByOwner = cleanReadingStatusMap(existing.readingStatusByOwner);
  if (existing.readerAnnotationsByOwner) paper.readerAnnotationsByOwner = existing.readerAnnotationsByOwner;
  if (!paper.starredBy.length && existing.flagged) paper.starredBy = ["admin"];
  delete paper.flagged;
  return paper;
}

export class LibraryStore {
  constructor({ databaseFile, pdfDir }) {
    this.databaseFile = databaseFile;
    this.pdfDir = pdfDir;
    this.data = { version: 5, papers: [], folders: [], folderAbbreviations: {}, privateTagNames: {}, tagVocabulary: normalizeTagVocabulary() };
    this.writeQueue = Promise.resolve();
    this.mutationQueue = Promise.resolve();
    this.annotationQueue = Promise.resolve();
    this.communityQueue = Promise.resolve();
  }

  async initialize() {
    await fs.mkdir(path.dirname(this.databaseFile), { recursive: true });
    await fs.mkdir(this.pdfDir, { recursive: true });
    // The retired inverted index; search now runs on the shared matcher.
    await fs.rm(path.join(path.dirname(this.databaseFile), "search-index.json"), { force: true });
    let parsed;
    try { parsed = JSON.parse(await fs.readFile(this.databaseFile, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`Cannot load library database: ${error.message}`);
      await this.persist(); return;
    }
    try { this.data = this.prepareRestore(parsed, { strictIds: false, enforceLimit: false }); }
    catch (error) { throw new Error(`Cannot load library database: ${error.message}`); }
    const storedFolders = cleanList(parsed.folders, Infinity);
    const storedAbbreviations = cleanFolderAbbreviations(parsed.folderAbbreviations, storedFolders);
    if (JSON.stringify(storedFolders) !== JSON.stringify(this.data.folders)
      || JSON.stringify(storedAbbreviations) !== JSON.stringify(this.data.folderAbbreviations)
      || parsed.version !== 5) await this.persist();
    await this.cleanupFiles();
  }

  prepareRestore(input = {}, { strictIds = true, enforceLimit = true } = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input) || !Array.isArray(input.papers)) throw new Error("Library backup must contain a papers array.");
    if (enforceLimit && input.papers.length > MAX_LIBRARY_PAPERS) throw new Error("Library backup contains more than 20,000 papers.");
    const migrateLegacyPriority = !Number.isFinite(Number(input.version)) || Number(input.version) < 4;
    const seenIds = new Set();
    const papers = input.papers.map((paper, index) => {
      if (!paper || typeof paper !== "object" || Array.isArray(paper)) throw new Error(`Paper ${index + 1} is invalid.`);
      const id = cleanText(paper.id, 80);
      if (!id || (strictIds && !/^[a-f0-9-]{20,}$/i.test(id)) || seenIds.has(id)) throw new Error(`Paper ${index + 1} has an invalid or duplicate ID.`);
      seenIds.add(id);
      const createdAt = cleanText(paper.createdAt, 50) || new Date().toISOString();
      const existing = {
        id,
        createdAt,
        updatedAt: cleanText(paper.updatedAt, 50) || createdAt,
        ownerId: cleanText(paper.ownerId, 80) || "admin",
        privateTagsByOwner: cleanPrivateTagsMap(paper.privateTagsByOwner),
        starredBy: cleanList(paper.starredBy, Infinity),
        priorityByOwner: cleanPriorityMap(paper.priorityByOwner),
        readingStatusByOwner: cleanReadingStatusMap(paper.readingStatusByOwner),
        flagged: Boolean(paper.flagged),
        ...(paper.readerAnnotationsByOwner !== undefined ? { readerAnnotationsByOwner: normalizeAnnotationOwners(paper.readerAnnotationsByOwner) } : {}),
      };
      if (migrateLegacyPriority && !Object.keys(existing.priorityByOwner).length) {
        const level = priorityFromLegacyRating(paper.rating);
        if (level) existing.priorityByOwner = { admin: level };
      }
      if (paper.pdf !== undefined) {
        if (!paper.pdf || typeof paper.pdf !== "object" || Array.isArray(paper.pdf)) throw new Error(`Paper ${index + 1} has invalid PDF metadata.`);
        const storedName = cleanText(paper.pdf.storedName, 300);
        if (!storedName || storedName !== path.basename(storedName)) throw new Error(`Paper ${index + 1} has unsafe PDF metadata.`);
        existing.pdf = {
          name: cleanText(paper.pdf.name, 180) || "paper.pdf",
          storedName,
          size: Math.max(0, Number.parseInt(paper.pdf.size, 10) || 0),
          uploadedAt: cleanText(paper.pdf.uploadedAt, 50),
        };
      }
      if (paper.slides !== undefined) {
        if (!paper.slides || typeof paper.slides !== "object" || Array.isArray(paper.slides)) throw new Error(`Paper ${index + 1} has invalid slide PDF metadata.`);
        const storedName = cleanText(paper.slides.storedName, 300);
        if (!storedName || storedName !== path.basename(storedName)) throw new Error(`Paper ${index + 1} has unsafe slide PDF metadata.`);
        existing.slides = {
          name: cleanText(paper.slides.name, 180) || "slides.pdf",
          storedName,
          size: Math.max(0, Number.parseInt(paper.slides.size, 10) || 0),
          uploadedAt: cleanText(paper.slides.uploadedAt, 50),
        };
      }
      if (paper.communityComments) existing.communityComments = normalizeCommunityComments(paper.communityComments);
      return normalizePaper(paper, existing);
    });
    const folders = publicTagsFromPapers(papers);
    const folderAbbreviations = cleanFolderAbbreviations(input.folderAbbreviations, folders);
    const privateTagNames = cleanPrivateTagsMap(input.privateTagNames);
    for (const paper of papers) {
      for (const [accountId, tags] of Object.entries(paper.privateTagsByOwner)) {
        privateTagNames[accountId] = cleanList([...(privateTagNames[accountId] ?? []), ...tags]);
      }
    }
    const tagVocabulary = normalizeTagVocabulary(input.tagVocabulary);
    const tagCurationUndo = normalizeTagUndo(input.tagCurationUndo, papers);
    const pendingFileDeletes = (Array.isArray(input.pendingFileDeletes) ? input.pendingFileDeletes : []).filter(name => typeof name === 'string' && name && name !== '.' && name !== '..' && name === path.basename(name));
    return { version: 5, papers, folders, folderAbbreviations, privateTagNames, tagVocabulary, ...(pendingFileDeletes.length ? { pendingFileDeletes } : {}), ...(tagCurationUndo ? { tagCurationUndo } : {}) };
  }

  async replaceSnapshot(input) {
    return this.transaction(async draft => {
      draft.data = draft.prepareRestore(input);
      await draft.persist();
      return draft.snapshot();
    });
  }

  // `tagsFor(paper)` supplies the viewer's tagAbbreviations, privateTags and sharedTags for matching.
  // Without `rank` the newest-modified order is kept; with it, the best match comes first.
  list({ search = "", tag = "", folder = "", tagsFor = (paper) => ({ tagAbbreviations: paper.folders.map((name) => this.data.folderAbbreviations[name]).filter(Boolean) }), rank = false } = {}) {
    const needle = cleanText(search, 500);
    const papers = this.data.papers
      .filter((paper) => !tag || paper.folders.includes(tag))
      .filter((paper) => !folder || paper.folders.includes(folder))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return needle ? searchLibrary(papers, needle, { rank, tagsFor }) : papers;
  }

  get(id) {
    return this.data.papers.find((paper) => paper.id === id) ?? null;
  }

  // Build once for a list of project records, using the same priority as findDuplicate.
  libraryMatcher() {
    const keys = paper => {
      const ids = sourceIdentifiers(paper);
      const title = normalizedTitle(paper.title);
      return [ids.doi || normalizedDoi(paper.doi), ids.arxiv || normalizedArxiv(paper.arxiv),
        title === "untitled paper" ? "" : title];
    };
    const indexes = [new Map(), new Map(), new Map()];
    for (const paper of this.data.papers) {
      keys(paper).forEach((key, i) => {
        if (key && !indexes[i].has(key)) indexes[i].set(key, paper.id);
      });
    }
    return paper => {
      const [doi, arxiv, title] = keys(paper);
      return indexes[0].get(doi) || indexes[1].get(arxiv) || indexes[2].get(title);
    };
  }

  findDuplicate(input, { excludeId = "" } = {}) {
    const identifiers = sourceIdentifiers(input ?? {});
    const doi = identifiers.doi || normalizedDoi(input?.doi);
    const arxiv = identifiers.arxiv || normalizedArxiv(input?.arxiv);
    const title = normalizedTitle(input?.title);
    const papers = this.data.papers.filter(paper => paper.id !== excludeId);
    const doiMatch = doi && papers.find(paper => (sourceIdentifiers(paper).doi || normalizedDoi(paper.doi)) === doi);
    if (doiMatch) return { paper: doiMatch, matchedBy: "DOI" };
    const arxivMatch = arxiv && papers.find(paper => (sourceIdentifiers(paper).arxiv || normalizedArxiv(paper.arxiv)) === arxiv);
    if (arxivMatch) return { paper: arxivMatch, matchedBy: "arXiv ID" };
    const titleMatch = title && title !== "untitled paper" && papers.find(paper => normalizedTitle(paper.title) === title);
    if (titleMatch) return { paper: titleMatch, matchedBy: "title" };
    return null;
  }

  syncPublicTags() {
    this.data.folders = publicTagsFromPapers(this.data.papers);
    this.data.folderAbbreviations = cleanFolderAbbreviations(this.data.folderAbbreviations, this.data.folders);
  }

  async create(input, { ownerId = "admin", id = crypto.randomUUID(), autoTag = false } = {}) {
    return this.transaction(async draft => {
      draft.assertCapacity();
      const now = new Date().toISOString();
      const paper = normalizePaper(input, { id, createdAt: now, updatedAt: now, ownerId, starredBy: input.flagged ? [ownerId] : [] });
      if (autoTag) paper.folders = importTopics(paper, draft.data.tagVocabulary);
      draft.data.papers.push(paper);
      draft.syncPublicTags();
      await draft.persist();
      return paper;
    });
  }

  async update(id, input) {
    return this.transaction(async draft => {
      const index = draft.data.papers.findIndex((paper) => paper.id === id);
      if (index === -1) return null;
      const paper = normalizePaper(input, draft.data.papers[index]);
      paper.id = id;
      paper.updatedAt = new Date().toISOString();
      draft.data.papers[index] = paper;
      draft.syncPublicTags();
      await draft.persist();
      return paper;
    });
  }

  async remove(id) {
    return this.transaction(async draft => {
      const index = draft.data.papers.findIndex((paper) => paper.id === id);
      if (index === -1) return null;
      const [paper] = draft.data.papers.splice(index, 1);
      draft.syncPublicTags();
      if (paper.pdf?.storedName) draft.deferFileDelete(paper.pdf.storedName);
      if (paper.slides?.storedName) draft.deferFileDelete(paper.slides.storedName);
      await draft.persist();
      return paper;
    });
  }

  async attachPdf(id, metadata) {
    return this.transaction(async draft => {
      return draft.setAttachment(id, "pdf", metadata);
    });
  }

  async detachPdf(id) {
    return this.transaction(async draft => {
      const paper = draft.get(id);
      if (!paper) return null;
      if (paper.pdf?.storedName) draft.deferFileDelete(paper.pdf.storedName);
      delete paper.pdf;
      paper.updatedAt = new Date().toISOString();
      await draft.persist();
      return paper;
    });
  }

  async detachSlides(id) {
    return this.transaction(async draft => {
      const paper = draft.get(id);
      if (!paper) return null;
      if (paper.slides?.storedName) draft.deferFileDelete(paper.slides.storedName);
      delete paper.slides;
      paper.updatedAt = new Date().toISOString();
      await draft.persist();
      return paper;
    });
  }

  async importPapers(papers, _folders = [], { ownerId = "admin", autoTag = false, canEnrich = paper => ownerId === "admin" || paper.ownerId === ownerId } = {}) {
    return this.transaction(async draft => {
      if (!Array.isArray(papers)) throw new Error("Import must contain a papers array.");
      if (papers.length > MAX_LIBRARY_PAPERS) throw new LibraryStoreError('Import at most 20,000 papers at a time.');
      const previousFolders = new Set(draft.data.folders);
      let imported = 0;
      let skippedIncomplete = 0;
      let skippedDuplicate = 0;
      let updatedSources = 0;
      for (const input of papers) {
        if (!input || typeof input !== "object" || !hasCompleteReference(input)) {
          skippedIncomplete += 1;
          continue;
        }
        const duplicate = draft.findDuplicate(input);
        if (duplicate) {
          const enrichment = canEnrich(duplicate.paper) ? sourceEnrichment(duplicate.paper, input, draft.data.papers) : null;
          if (enrichment) {
            const index = draft.data.papers.findIndex(paper => paper.id === duplicate.paper.id);
            draft.data.papers[index] = normalizePaper(enrichment, duplicate.paper);
            draft.data.papers[index].updatedAt = new Date().toISOString();
            updatedSources += 1;
            continue;
          }
          skippedDuplicate += 1;
          continue;
        }
        draft.assertCapacity();
        const now = new Date().toISOString();
        const paper = normalizePaper(input, { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ownerId, starredBy: input.flagged ? [ownerId] : [] });
        if (autoTag) paper.folders = importTopics(paper, draft.data.tagVocabulary);
        draft.data.papers.push(paper);
        imported += 1;
      }
      draft.syncPublicTags();
      const foldersAdded = draft.data.folders.filter((folder) => !previousFolders.has(folder)).length;
      if (imported || updatedSources || foldersAdded) await draft.persist();
      return { imported, skippedIncomplete, skippedDuplicate, foldersAdded, updatedSources };
    });
  }

  listFolders() {
    return [...this.data.folders].sort((a, b) => a.localeCompare(b));
  }

  listFolderAbbreviations() {
    return structuredClone(this.data.folderAbbreviations);
  }

  async setFolderAbbreviation(value, abbreviation) {
    return this.transaction(async draft => {
      const name = cleanText(value, 100);
      const shortName = cleanText(abbreviation, 24);
      if (!name || !draft.data.folders.includes(name)) return null;
      if (shortName) Object.defineProperty(draft.data.folderAbbreviations, name, { value: shortName, enumerable: true, configurable: true, writable: true });
      else delete draft.data.folderAbbreviations[name];
      await draft.persist();
      return { name, abbreviation: shortName };
    });
  }

  listPrivateTags(accountId) {
    return [...(this.data.privateTagNames[accountId] ?? [])].sort((a, b) => a.localeCompare(b));
  }

  async createPrivateTag(accountId, value) {
    return this.transaction(async draft => {
      const name = cleanText(value, 100);
      if (!accountId || !name || draft.listPrivateTags(accountId).includes(name)) return null;
      draft.data.privateTagNames[accountId] = cleanList([...(draft.data.privateTagNames[accountId] ?? []), name]);
      await draft.persist();
      return name;
    });
  }

  async renamePrivateTag(accountId, value, replacement) {
    return this.transaction(async draft => {
      const name = cleanText(value, 100);
      const newName = cleanText(replacement, 100);
      const names = draft.data.privateTagNames[accountId] ?? [];
      if (!name || !newName || !names.includes(name)) return false;
      draft.data.privateTagNames[accountId] = cleanList(names.map((tag) => tag === name ? newName : tag));
      for (const paper of draft.data.papers) {
        const tags = paper.privateTagsByOwner[accountId] ?? [];
        if (tags.includes(name)) paper.privateTagsByOwner[accountId] = cleanList(tags.map((tag) => tag === name ? newName : tag));
      }
      await draft.persist();
      return true;
    });
  }

  async deletePrivateTag(accountId, value) {
    return this.transaction(async draft => {
      const name = cleanText(value, 100);
      const names = draft.data.privateTagNames[accountId] ?? [];
      if (!names.includes(name)) return false;
      draft.data.privateTagNames[accountId] = names.filter((tag) => tag !== name);
      for (const paper of draft.data.papers) {
        const tags = paper.privateTagsByOwner[accountId] ?? [];
        paper.privateTagsByOwner[accountId] = tags.filter((tag) => tag !== name);
        if (!paper.privateTagsByOwner[accountId].length) delete paper.privateTagsByOwner[accountId];
      }
      await draft.persist();
      return true;
    });
  }

  async setPrivateTags(paperId, accountId, values) {
    return this.transaction(async draft => {
      const paper = draft.get(paperId);
      if (!paper) return null;
      const tags = cleanList(values);
      draft.data.privateTagNames[accountId] = cleanList([...(draft.data.privateTagNames[accountId] ?? []), ...tags]);
      if (tags.length) paper.privateTagsByOwner[accountId] = tags;
      else delete paper.privateTagsByOwner[accountId];
      await draft.persist();
      return tags;
    });
  }

  async setStarred(paperId, accountId, flagged) {
    return this.transaction(async draft => {
      const paper = draft.get(paperId);
      if (!paper || !accountId) return null;
      const starredBy = new Set(paper.starredBy ?? []);
      if (flagged) starredBy.add(accountId);
      else starredBy.delete(accountId);
      paper.starredBy = cleanList([...starredBy], Infinity);
      await draft.persist();
      return flagged;
    });
  }

  async setPriority(paperId, accountId, level) {
    return this.transaction(async draft => {
      const paper = draft.get(paperId);
      if (!paper || !accountId) return null;
      const priority = Number.parseInt(level, 10);
      if (!Number.isInteger(priority) || priority < 0 || priority > 3) return null;
      if (priority) paper.priorityByOwner[accountId] = priority;
      else delete paper.priorityByOwner[accountId];
      await draft.persist();
      return priority;
    });
  }

  // Personal reading status: want to read, reading, or done. An empty status clears it.
  async setReadingStatus(paperId, accountId, status) {
    return this.transaction(async draft => {
      const paper = draft.get(paperId);
      if (!paper || !accountId) return null;
      if (status && !READING_STATUSES.includes(status)) return null;
      if (status) paper.readingStatusByOwner[accountId] = status;
      else delete paper.readingStatusByOwner[accountId];
      await draft.persist();
      return status;
    });
  }

  async createFolder(value, paperId) {
    return this.transaction(async draft => {
      const name = cleanText(value, 100);
      const paper = draft.get(paperId);
      if (!name || !paper || paper.folders.includes(name)) return null;
      await draft.update(paper.id, { folders: [...paper.folders, name] });
      return name;
    });
  }

  async renameFolder(value, replacement) {
    return this.transaction(async draft => {
      const name = cleanText(value, 100);
      const newName = cleanText(replacement, 100);
      if (!name || !newName || !draft.data.folders.includes(name)) return false;
      draft.data.folders = cleanList(draft.data.folders.map((folder) => folder === name ? newName : folder), Infinity);
      if (name !== newName && Object.hasOwn(draft.data.folderAbbreviations, name)) {
        Object.defineProperty(draft.data.folderAbbreviations, newName, { value: draft.data.folderAbbreviations[name], enumerable: true, configurable: true, writable: true });
        delete draft.data.folderAbbreviations[name];
      }
      for (const paper of draft.data.papers) {
        if (!paper.folders.includes(name)) continue;
        paper.folders = cleanList(paper.folders.map((folder) => folder === name ? newName : folder));
        paper.updatedAt = new Date().toISOString();
      }
      await draft.persist();
      return true;
    });
  }

  async deleteFolder(value) {
    return this.transaction(async draft => {
      const name = cleanText(value, 100);
      if (!draft.data.folders.includes(name)) return false;
      draft.data.folders = draft.data.folders.filter((folder) => folder !== name);
      delete draft.data.folderAbbreviations[name];
      for (const paper of draft.data.papers) {
        if (!paper.folders.includes(name)) continue;
        paper.folders = paper.folders.filter((folder) => folder !== name);
        paper.updatedAt = new Date().toISOString();
      }
      await draft.persist();
      return true;
    });
  }

  snapshot() {
    return structuredClone(this.data);
  }

  changeCommunityComments(paperId, change) {
    if (this.communityPaused) throw Object.assign(new Error('Comments are paused during restore.'), {status:503});
    const task = this.transaction(async draft => {
      const paper = draft.get(paperId);
      if (!paper) throw Object.assign(new Error('Paper not found.'), {status:404});
      const { items, result } = change(paper, structuredClone(paper.communityComments || []));
      paper.communityComments = items;
      await draft.persist();
      return structuredClone(result);
    });
    this.communityQueue = task.catch(() => {});
    return task;
  }

  changeReaderAnnotations(paperId, accountId, change) {
    if (this.annotationsPaused) throw Object.assign(new Error('Annotations are paused during restore.'), {status:503});
    const task = this.transaction(async draft => {
      const paper = draft.get(paperId);
      if (!paper) throw Object.assign(new Error('Paper not found.'), {status:404});
      const { items, result } = change(structuredClone(paper.readerAnnotationsByOwner?.[accountId] || []));
      paper.readerAnnotationsByOwner = { ...paper.readerAnnotationsByOwner, [accountId]: items };
      await draft.persist();
      return structuredClone(result);
    });
    this.annotationQueue = task.catch(() => {});
    return task;
  }

  assertCapacity() {
    if (this.data.papers.length >= MAX_LIBRARY_PAPERS) throw new LibraryStoreError('The library limit of 20,000 papers has been reached.');
  }

  deferFileDelete(name) {
    this.data.pendingFileDeletes = [...new Set([...(this.data.pendingFileDeletes || []), name])];
  }

  async setAttachment(id, kind, metadata, scanned = {}) {
    if (!['pdf', 'slides'].includes(kind)) throw new Error('Invalid attachment kind.');
    return this.transaction(async draft => {
      const paper = draft.get(id);
      if (!paper) throw new Error('Paper not found.');
      const previous = paper[kind]?.storedName;
      if (previous && previous !== metadata.storedName) draft.deferFileDelete(previous);
      for (const field of ['title', 'authors', 'abstract', 'doi', 'arxiv']) if (!paper[field] && scanned[field]) paper[field] = scanned[field];
      if (scanned.githubUrls?.length) paper.githubUrls = [...new Set([...(paper.githubUrls || []), ...scanned.githubUrls])];
      paper[kind] = metadata;
      paper.updatedAt = new Date().toISOString();
      await draft.persist();
      return paper;
    });
  }

  transaction(operation) {
    const task = this.mutationQueue.catch(() => {}).then(async () => {
      await this.writeQueue.catch(() => {});
      const draft = Object.create(this);
      draft.data = structuredClone(this.data);
      let dirty = false;
      draft.transaction = nested => nested(draft);
      draft.persist = async () => { dirty = true; };
      const result = await operation(draft);
      if (dirty) {
        await this.persist({ snapshot: draft.data, publish: true });
        await this.cleanupFiles();
      }
      return result?.id && this.get(result.id) || result;
    });
    this.mutationQueue = task.catch(() => {});
    return task;
  }

  // Cleanup is journaled in the authoritative metadata and retried after restart.
  // A failed cleanup never turns a committed metadata change into a failed request.
  async cleanupFiles() {
    const pending = this.data.pendingFileDeletes || [];
    if (!pending.length) return;
    const referenced = new Set(this.data.papers.flatMap(p => [p.pdf?.storedName, p.slides?.storedName]).filter(Boolean));
    const remaining = [];
    for (const name of pending) {
      if (referenced.has(name)) continue;
      try { await fs.rm(path.join(this.pdfDir, name), { force: true }); }
      catch (error) { remaining.push(name); console.error('Attachment cleanup deferred:', error.message); }
    }
    const snapshot = { ...this.data };
    if (remaining.length) snapshot.pendingFileDeletes = remaining;
    else delete snapshot.pendingFileDeletes;
    try { await this.persist({ snapshot, publish: true }); }
    catch (error) { console.error('Attachment cleanup journal retained:', error.message); }
  }

  indexStatus() {
    return { documentCount: this.data.papers.length };
  }

  persist({ snapshot = this.data, publish = false } = {}) {
    const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;
    this.writeQueue = this.writeQueue.catch(() => {}).then(async () => {
      const temporary = `${this.databaseFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporary, serialized, { mode: 0o600 });
        await fs.rename(temporary, this.databaseFile);
      } catch (error) {
        await fs.rm(temporary, { force: true }).catch(() => {});
        throw error;
      }
      if (publish) {
        // Preserve handles held by readers, but only expose changes after commit.
        const existing = new Map(this.data.papers.map(paper => [paper.id, paper]));
        snapshot.papers = snapshot.papers.map(paper => {
          const current = existing.get(paper.id);
          if (!current) return paper;
          for (const key of Object.keys(current)) if (!Object.hasOwn(paper, key)) delete current[key];
          return Object.assign(current, paper);
        });
        this.data = snapshot;
      }
    });
    return this.writeQueue;
  }
}
