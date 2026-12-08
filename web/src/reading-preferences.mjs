// Per-account reading preferences: { version: 1, accounts: { [accountId]: { language, memory } } } in
// <dataDir>/reading-preferences.json. Kept out of library.json and settings on purpose: normalizeAccount drops fields it
// does not know, and an older build leaves this file alone, so a rollback loses nothing.
//   language: a code from public/reading-languages.js (default "en"), the language AI answers are written in.
//   memory:   up to 20 short standing instructions ({ id, text, createdAt, updatedAt }) that later steps feed to the AI.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_READING_LANGUAGE, READING_LANGUAGES } from "../public/reading-languages.js";

export { READING_LANGUAGES, languageLabel } from "../public/reading-languages.js";
export const MEMORY_LIMIT = 20;
export const MEMORY_TEXT_MAX = 300;

const failure = (status, code, message) => Object.assign(new Error(message), { status, code });
const invalid = (message) => failure(400, "READING_PREFERENCES_INVALID", message);
const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const empty = () => ({ language: DEFAULT_READING_LANGUAGE, memory: [] });
const isDefault = (entry) => entry.language === DEFAULT_READING_LANGUAGE && !entry.memory.length;

function checkLanguage(code) {
  if (typeof code !== "string" || !READING_LANGUAGES.some((language) => language.code === code)) throw invalid("Choose one of the listed languages.");
  return code;
}

function cleanText(value) {
  if (typeof value !== "string") throw invalid("A memory item must be text.");
  const text = value.trim().slice(0, MEMORY_TEXT_MAX).trim();
  if (!text) throw invalid("A memory item cannot be empty.");
  return text;
}

// Validates one memory item; `seen` holds the ids already taken in the same account.
function normalizeItem(item, seen) {
  if (!object(item) || typeof item.id !== "string" || !item.id || seen.has(item.id)) throw invalid("Unknown memory item.");
  const text = cleanText(item.text), now = new Date().toISOString();
  seen.add(item.id);
  return { id: item.id, text, createdAt: typeof item.createdAt === "string" ? item.createdAt : now, updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : now };
}

// Validates one account's entry (a stored or restored one).
function normalizeEntry(value) {
  if (!object(value) || !Array.isArray(value.memory) || value.memory.length > MEMORY_LIMIT) throw invalid("Reading preferences need a language and at most 20 memory items.");
  const seen = new Set();
  const memory = value.memory.map((item) => normalizeItem(item, seen));
  return { language: checkLanguage(value.language), memory };
}

export class ReadingPreferences {
  constructor({ dataDir }) {
    this.filename = path.join(dataDir, "reading-preferences.json");
    this.data = { version: 1, accounts: {} };
    this.queue = Promise.resolve();
  }

  // Boot is tolerant: an unknown language code falls back to English for that account and invalid memory items are
  // skipped, with a warning, instead of refusing to start. Restores stay strict (prepareRestore).
  async initialize() {
    try { this.data = this.#load(JSON.parse(await fs.readFile(this.filename, "utf8"))); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }

  #load(value) {
    if (!object(value) || value.version !== 1 || !object(value.accounts)) throw new Error("Invalid reading preferences.");
    const accounts = {};
    let skipped = 0;
    for (const [id, entry] of Object.entries(value.accounts)) {
      if (!object(entry)) { skipped += 1; continue; }
      const language = READING_LANGUAGES.some((candidate) => candidate.code === entry.language) ? entry.language : DEFAULT_READING_LANGUAGE;
      if (language !== entry.language) skipped += 1;
      const memory = [], seen = new Set(), items = Array.isArray(entry.memory) ? entry.memory : [];
      if (!Array.isArray(entry.memory)) skipped += 1;
      for (const item of items) {
        try {
          if (memory.length >= MEMORY_LIMIT) throw invalid("Too many memory items.");
          memory.push(normalizeItem(item, seen));
        } catch { skipped += 1; }
      }
      const kept = { language, memory };
      if (!isDefault(kept)) accounts[id] = kept;
    }
    if (skipped) console.warn(`reading-preferences.json: skipped or reset ${skipped} invalid value${skipped === 1 ? "" : "s"}.`);
    return { version: 1, accounts };
  }

  get(accountId) {
    const entry = this.data.accounts[accountId];
    return entry ? structuredClone(entry) : empty();
  }

  async setLanguage(accountId, code) {
    const language = checkLanguage(code);
    const entry = this.#entry(accountId);
    entry.language = language;
    await this.#save(accountId, entry);
    return this.get(accountId);
  }

  async addMemory(accountId, text) {
    const clean = cleanText(text), entry = this.#entry(accountId);
    if (entry.memory.length >= MEMORY_LIMIT) throw failure(409, "MEMORY_FULL", `Memory holds at most ${MEMORY_LIMIT} items. Remove one first.`);
    const now = new Date().toISOString();
    const item = { id: crypto.randomUUID(), text: clean, createdAt: now, updatedAt: now };
    entry.memory.push(item);
    await this.#save(accountId, entry);
    return structuredClone(item);
  }

  async editMemory(accountId, id, text) {
    const clean = cleanText(text), entry = this.#entry(accountId);
    const item = entry.memory.find((candidate) => candidate.id === id);
    if (!item) throw failure(404, "MEMORY_NOT_FOUND", "Memory item not found.");
    item.text = clean;
    item.updatedAt = new Date().toISOString();
    await this.#save(accountId, entry);
    return structuredClone(item);
  }

  async removeMemory(accountId, id) {
    const entry = this.#entry(accountId);
    if (!entry.memory.some((item) => item.id === id)) throw failure(404, "MEMORY_NOT_FOUND", "Memory item not found.");
    entry.memory = entry.memory.filter((item) => item.id !== id);
    await this.#save(accountId, entry);
  }

  async clearMemory(accountId) {
    const entry = this.#entry(accountId);
    entry.memory = [];
    await this.#save(accountId, entry);
  }

  async dropAccount(accountId) {
    if (!Object.hasOwn(this.data.accounts, accountId)) return;
    delete this.data.accounts[accountId];
    await this.persist();
  }

  snapshot() { return structuredClone(this.data); }

  // Validates a stored or restored value; a missing one (an older backup) means nobody has set anything.
  // With `accountIds`, keeps only those accounts.
  prepareRestore(value, accountIds) {
    if (value === undefined || value === null) return { version: 1, accounts: {} };
    if (!object(value) || value.version !== 1 || !object(value.accounts)) throw new Error("Invalid reading preferences.");
    const accounts = {};
    for (const [id, entry] of Object.entries(value.accounts)) {
      if (accountIds && !accountIds.includes(id)) continue;
      try { accounts[id] = normalizeEntry(entry); }
      catch { throw new Error("Invalid reading preferences."); }
    }
    return { version: 1, accounts };
  }

  async replaceSnapshot(value) {
    this.data = this.prepareRestore(value);
    await this.persist();
  }

  #entry(accountId) { return this.get(accountId); }

  async #save(accountId, entry) {
    if (isDefault(entry)) delete this.data.accounts[accountId];
    else this.data.accounts[accountId] = entry;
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
