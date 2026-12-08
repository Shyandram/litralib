import crypto from "node:crypto";
import { canonicalTag, normalizeTagVocabulary, tagKey, tagDictionaryFingerprint, isLegacyCombinedTag } from "./tag-vocabulary.mjs";
import { paperFingerprint } from "./pi-paper.mjs";

const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const error = (message, status = 409) => Object.assign(new Error(message), { status, code: "TAG_REVIEW_CONFLICT" });
export const publicTagState = data => ({ papers: data.papers.map(p => [p.id, p.folders]), abbreviations: data.folderAbbreviations, vocabulary: data.tagVocabulary });

// Three local passes reuse the agent's saved evidence. No model call or quota
// reservation is made by a review; low-confidence matches remain unchecked.
export function reviewPublicTags(store, assistant, { paperId } = {}) {
  const vocabulary = normalizeTagVocabulary(store.data.tagVocabulary);
  const papers = paperId ? store.data.papers.filter(p => p.id === paperId) : store.data.papers;
  const summaries = papers.map(p => [p.id, assistant.data?.sessions?.[p.id]?.pi?.summary ?? null]);
  const token = digest([publicTagState(store.data), papers.map(p => paperFingerprint(p)), summaries, paperId ?? ""]);
  const changes = [], uncertain = [];
  // Audit names first, then consolidate aliases, finally verify assignments.
  if (!paperId) for (const name of store.data.folders) {
    const entry = canonicalTag(name, vocabulary);
    if (entry && entry.name !== name) changes.push({ id: digest(["rename", name, entry.name]), kind: "rename", from: name, to: entry.name, confidence: "high", reason: "Dictionary alias of the same concept.", count: papers.filter(p => p.folders.includes(name)).length });
  }
  for (const paper of papers) {
    const summary = assistant.data?.sessions?.[paper.id]?.pi?.summary;
    const fresh = Boolean(summary && summary.fingerprint === paperFingerprint(paper));
    const existing = new Set(paper.folders.map(name => canonicalTag(name, vocabulary)?.name ?? name));
    const matches = new Map();
    const offer = (label, confidence, reason) => {
      const entry = canonicalTag(label, vocabulary);
      if (!entry || isLegacyCombinedTag(entry.name) || existing.has(entry.name)) return;
      const rank = { high: 3, medium: 2, low: 1 };
      if (!matches.has(entry.name) || rank[confidence] > rank[matches.get(entry.name).confidence]) matches.set(entry.name, { to: entry.name, confidence, reason });
    };
    if (fresh) {
      const sameDictionary = summary.tagDictionaryFingerprint === tagDictionaryFingerprint(vocabulary);
      for (const item of summary.publicTagSuggestions ?? []) offer(item.name, sameDictionary ? "high" : "medium", `${sameDictionary ? "Saved insight" : "Dictionary changed or unversioned suggestion; confirm"}: ${item.reason}`);
      for (const label of summary.categoryTags ?? []) offer(label, "medium", `Saved insight category: ${label}`);
      for (const label of summary.keywords ?? []) offer(label, "medium", `Saved insight keyword: ${label}`);
    }
    const title = ` ${tagKey(paper.title)} `, abstract = ` ${tagKey(paper.abstract)} `;
    for (const entry of vocabulary) {
      const aliases = [entry.name, ...entry.aliases].map(tagKey).filter(key => key.length >= 4);
      const titleMatch = aliases.find(key => title.includes(` ${key} `));
      const abstractMatch = aliases.find(key => abstract.includes(` ${key} `));
      if (titleMatch) offer(entry.name, "medium", `Title mentions “${titleMatch}”; confirm this is a primary topic.`);
      else if (abstractMatch) offer(entry.name, "low", `Abstract mentions “${abstractMatch}”; it may be background or a comparison.`);
    }
    const ranked = [...matches.values()].sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.confidence] - { high: 0, medium: 1, low: 2 }[b.confidence]) || a.to.localeCompare(b.to));
    // Prefer a specific restoration task when it is already assigned/suggested.
    const specific = ["Super-Resolution", "Low-Light Image Enhancement", "All-in-One Image Restoration", "Agentic Image Restoration", "All-in-One Video Restoration"];
    const candidates = ranked.filter(item => item.to !== "Image Restoration" || !specific.some(name => existing.has(name) || matches.has(name)));
    for (const match of candidates.slice(0, Math.max(0, 3 - existing.size))) changes.push({ id: digest(["assign", paper.id, match.to]), kind: "assign", paperId: paper.id, paperTitle: paper.title, ...match });
    if ((!existing.size && !candidates.length) || (summary && !fresh) || paper.folders.some(isLegacyCombinedTag)) uncertain.push({ paperId: paper.id, paperTitle: paper.title, reason: summary && !fresh ? "Saved insights are outdated; only current metadata was considered." : paper.folders.some(isLegacyCombinedTag) ? "Combined SSL/VLM tag needs a semantic split; existing assignment retained." : "No supported dictionary match. Review this paper manually." });
  }
  return { token, paperId: paperId ?? null, passes: ["Audit evidence", "Consolidate aliases", "Verify assignments"], changes, uncertain,
    stats: { papers: papers.length, publicTags: store.data.folders.length, untagged: papers.filter(p => !p.folders.length).length, savedInsights: summaries.filter(([, s]) => s).length },
    undoAvailable: Boolean(store.data.tagCurationUndo && store.data.tagCurationUndo.after === digest(publicTagState(store.data))) };
}

export function normalizeTagUndo(value, papers) {
  if (!value || typeof value.after !== "string" || !Array.isArray(value.papers) || value.papers.length > 20_000) return undefined;
  const ids = new Set(papers.map(p => p.id));
  if (value.papers.length !== papers.length || value.papers.some(p => !Array.isArray(p) || !ids.has(p[0]) || !Array.isArray(p[1]) || p[1].length > 100 || p[1].some(t => typeof t !== "string" || t.length > 100)) || new Set(value.papers.map(p => p[0])).size !== papers.length) return undefined;
  return { after: value.after.slice(0, 64), papers: structuredClone(value.papers), abbreviations: Object.fromEntries(Object.entries(value.abbreviations ?? {}).filter(([k, v]) => k.length <= 100 && typeof v === "string" && v.length <= 24)) };
}

export function applyTagReview(store, assistant, input) {
  const review = reviewPublicTags(store, assistant, { paperId: input.paperId });
  if (review.token !== input.token) throw error("The library, dictionary or insights changed. Review tags again.");
  if (!Array.isArray(input.changeIds) || !input.changeIds.length || input.changeIds.length > 60_000) throw error("Select at least one proposed change.", 400);
  const ids = new Set(input.changeIds), changes = review.changes.filter(c => ids.has(c.id));
  if (changes.length !== ids.size) throw error("Choose only changes from the current review.", 400);
  const before = { papers: store.data.papers.map(p => [p.id, [...p.folders]]), abbreviations: structuredClone(store.data.folderAbbreviations) };
  const now = new Date().toISOString();
  for (const change of changes) {
    for (const paper of store.data.papers) {
      const folders = change.kind === "rename" ? paper.folders.map(t => t === change.from ? change.to : t) : paper.id === change.paperId ? [...paper.folders, change.to] : paper.folders;
      const next = [...new Set(folders)];
      if (!same(next, paper.folders)) { paper.folders = next; paper.updatedAt = now; }
    }
    if (change.kind === "rename") {
      const abbreviation = store.data.folderAbbreviations[change.from];
      delete store.data.folderAbbreviations[change.from];
      if (abbreviation && !Object.hasOwn(store.data.folderAbbreviations, change.to)) Object.defineProperty(store.data.folderAbbreviations, change.to, { value: abbreviation, enumerable: true, configurable: true, writable: true });
    }
  }
  store.syncPublicTags();
  for (const entry of normalizeTagVocabulary(store.data.tagVocabulary)) if (entry.abbreviation && store.data.folders.includes(entry.name) && !Object.hasOwn(store.data.folderAbbreviations, entry.name)) Object.defineProperty(store.data.folderAbbreviations, entry.name, { value: entry.abbreviation, enumerable: true, configurable: true, writable: true });
  store.data.tagCurationUndo = { ...before, after: digest(publicTagState(store.data)) };
  return { applied: changes.length, undoAvailable: true, renamed: changes.filter(c => c.kind === "rename").map(c => [c.from, c.to]) };
}

export function undoTagReview(store) {
  const undo = store.data.tagCurationUndo;
  if (!undo || undo.after !== digest(publicTagState(store.data))) throw error("Public tags changed since this review. Review again before making further changes.");
  const assignments = new Map(undo.papers);
  for (const paper of store.data.papers) if (!same(paper.folders, assignments.get(paper.id))) { paper.folders = [...assignments.get(paper.id)]; paper.updatedAt = new Date().toISOString(); }
  store.data.folderAbbreviations = undo.abbreviations;
  delete store.data.tagCurationUndo;
  store.syncPublicTags();
  return { undone: true };
}
