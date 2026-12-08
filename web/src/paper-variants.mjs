// Shared paper variants: { version: 1, papers: { [paperId]: { [key]: entry } } } in <dataDir>/paper-variants.json.
//   key:   "note:<style>:<language>" (style default|long|easy) or "research:<language>" (codes from reading-languages.js)
//   entry: { kind, style?, language, content, fingerprint, createdAt, createdBy, provider, model }
// Kept out of the assistant JSON on purpose: normalizePiState and parsePiSummary would drop these fields. Like insights,
// variants belong to the paper, not to whoever generated them. An entry is outdated when its fingerprint differs from
// paperFingerprint(paper).
import fs from "node:fs/promises";
import path from "node:path";
import { languageLabel } from "../public/reading-languages.js";
import { NOTE_STYLES, normalizePaperNote, normalizePaperResearch } from "./paper-variant-prompts.mjs";

const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const invalid = () => new Error("Invalid paper variants.");

export function variantKey({ kind, style, language }) {
  if (!languageLabel(language)) throw new Error("Unknown variant language.");
  if (kind === "note" && NOTE_STYLES.includes(style)) return `note:${style}:${language}`;
  if (kind === "research") return `research:${language}`;
  throw new Error("Unknown paper variant.");
}

// Validates one entry against its key; throws when they disagree or the content is malformed.
function normalizeEntry(key, entry) {
  if (!object(entry) || variantKey(entry) !== key) throw invalid();
  return {
    kind: entry.kind, ...(entry.kind === "note" ? { style: entry.style } : {}), language: entry.language,
    content: entry.kind === "note" ? normalizePaperNote(entry.content) : normalizePaperResearch(entry.content),
    fingerprint: text(entry.fingerprint, 64), createdAt: text(entry.createdAt, 50), createdBy: text(entry.createdBy, 100),
    provider: text(entry.provider, 100), model: text(entry.model, 100),
  };
}

export class PaperVariants {
  constructor({ dataDir }) {
    this.filename = path.join(dataDir, "paper-variants.json");
    this.data = { version: 1, papers: {} };
    this.queue = Promise.resolve();
  }

  // Boot is tolerant: one bad entry (a manual edit, or a language code a later build dropped) is skipped with a warning
  // instead of refusing to start. Restores stay strict (prepareRestore).
  async initialize() {
    try { this.data = this.#load(JSON.parse(await fs.readFile(this.filename, "utf8"))); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }

  #load(value) {
    if (!object(value) || value.version !== 1 || !object(value.papers)) throw invalid();
    const papers = {};
    let skipped = 0;
    for (const [paperId, entries] of Object.entries(value.papers)) {
      if (!/^[a-f0-9-]+$/i.test(paperId) || !object(entries)) { skipped += 1; continue; }
      const kept = {};
      for (const [key, entry] of Object.entries(entries)) {
        try { kept[key] = normalizeEntry(key, entry); }
        catch { skipped += 1; }
      }
      if (Object.keys(kept).length) papers[paperId] = kept;
    }
    if (skipped) console.warn(`paper-variants.json: skipped ${skipped} invalid entr${skipped === 1 ? "y" : "ies"}.`);
    return { version: 1, papers };
  }

  get(paperId) {
    return Object.hasOwn(this.data.papers, paperId) ? structuredClone(this.data.papers[paperId]) : {};
  }

  // The entry is in memory before the first await, so a paper deleted meanwhile is cleared by dropPaper afterwards.
  async put(paperId, key, entry) {
    const value = normalizeEntry(key, entry);
    if (!Object.hasOwn(this.data.papers, paperId)) this.data.papers[paperId] = {};
    this.data.papers[paperId][key] = value;
    await this.persist();
    return structuredClone(value);
  }

  async dropPaper(paperId) {
    if (!Object.hasOwn(this.data.papers, paperId)) return;
    delete this.data.papers[paperId];
    await this.persist();
  }

  snapshot() { return structuredClone(this.data); }

  // Validates a stored or restored value; a missing one (an older backup) means no variants. With `paperIds`, keeps
  // only those papers.
  prepareRestore(value, paperIds) {
    if (value === undefined || value === null) return { version: 1, papers: {} };
    if (!object(value) || value.version !== 1 || !object(value.papers)) throw invalid();
    const papers = {};
    for (const [paperId, entries] of Object.entries(value.papers)) {
      if (paperIds && !paperIds.includes(paperId)) continue;
      if (!/^[a-f0-9-]+$/i.test(paperId) || !object(entries)) throw invalid();
      const kept = {};
      for (const [key, entry] of Object.entries(entries)) {
        try { kept[key] = normalizeEntry(key, entry); }
        catch { throw invalid(); }
      }
      if (Object.keys(kept).length) papers[paperId] = kept;
    }
    return { version: 1, papers };
  }

  async replaceSnapshot(value) {
    this.data = this.prepareRestore(value);
    await this.persist();
  }

  persist() {
    this.queue = this.queue.catch(() => undefined).then(async () => {
      const temporary = `${this.filename}.${process.pid}.tmp`;
      await fs.writeFile(temporary, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
      await fs.rename(temporary, this.filename);
    });
    return this.queue;
  }
}
