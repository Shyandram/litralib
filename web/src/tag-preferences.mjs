// Per-account tag colours and order (Finder-style tags): { version: 1, accounts: { [accountId]: { colors, order } } }
// in <dataDir>/tag-preferences.json. Kept out of library.json on purpose: an older library build drops fields it does not
// know from library.json, but leaves this file alone, so a rollback loses nothing.
// Keys name a tag: public:<name>, private:<name> (the account's own), shared:<id>.
import fs from "node:fs/promises";
import path from "node:path";

export const TAG_COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"];
export const TAG_PREFERENCE_LIMIT = 500;
const KEY = /^(public|private|shared):.{1,580}$/s;

const invalid = (code, message) => Object.assign(new Error(message), { status: 400, code });
const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const empty = () => ({ colors: {}, order: [] });

// Validates one account's entry; `visible` (a Set) is checked only when given.
function normalizeEntry(value, visible) {
  if (!object(value) || !object(value.colors) || !Array.isArray(value.order)) throw invalid("TAG_PREFERENCES_INVALID", "Tag preferences need colours and an order.");
  const colors = {}, order = [];
  for (const [key, color] of Object.entries(value.colors)) {
    if (!KEY.test(key)) throw invalid("TAG_PREFERENCES_INVALID", "Unknown tag.");
    if (!TAG_COLORS.includes(color)) throw invalid("TAG_COLOR_INVALID", "Choose red, orange, yellow, green, blue, purple or gray.");
    if (visible && !visible.has(key)) throw invalid("TAG_KEY_HIDDEN", "That tag is not available to you.");
    colors[key] = color;
  }
  for (const key of value.order) {
    if (typeof key !== "string" || !KEY.test(key)) throw invalid("TAG_PREFERENCES_INVALID", "Unknown tag.");
    if (visible && !visible.has(key)) throw invalid("TAG_KEY_HIDDEN", "That tag is not available to you.");
    if (!order.includes(key)) order.push(key);
  }
  if (new Set([...Object.keys(colors), ...order]).size > TAG_PREFERENCE_LIMIT) throw invalid("TAG_PREFERENCES_TOO_MANY", `At most ${TAG_PREFERENCE_LIMIT} tags can have a colour or a place.`);
  return { colors, order };
}

export class TagPreferences {
  constructor({ dataDir }) {
    this.filename = path.join(dataDir, "tag-preferences.json");
    this.data = { version: 1, accounts: {} };
    this.queue = Promise.resolve();
  }

  async initialize() {
    try { this.data = this.prepareRestore(JSON.parse(await fs.readFile(this.filename, "utf8"))); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }

  get(accountId) {
    const entry = this.data.accounts[accountId];
    return entry ? structuredClone(entry) : empty();
  }

  async put(accountId, value, visibleKeys) {
    const entry = normalizeEntry(value, visibleKeys);
    if (Object.keys(entry.colors).length || entry.order.length) this.data.accounts[accountId] = entry;
    else delete this.data.accounts[accountId];
    await this.persist();
    return this.get(accountId);
  }

  // Rename a tag key (or merge it into an existing one: the destination keeps its colour, or takes the source's).
  async renameKey(from, to, { accountId } = {}) {
    if (from === to) return;
    for (const [id, entry] of Object.entries(this.data.accounts)) {
      if (accountId && id !== accountId) continue;
      if (Object.hasOwn(entry.colors, from)) {
        if (!Object.hasOwn(entry.colors, to)) entry.colors[to] = entry.colors[from];
        delete entry.colors[from];
      }
      const at = entry.order.indexOf(from);
      if (at >= 0) entry.order = entry.order.includes(to) ? entry.order.filter((key) => key !== from) : entry.order.map((key) => (key === from ? to : key));
    }
    await this.persist();
  }

  async dropKey(key, { accountId } = {}) {
    for (const [id, entry] of Object.entries(this.data.accounts)) {
      if (accountId && id !== accountId) continue;
      delete entry.colors[key];
      entry.order = entry.order.filter((item) => item !== key);
      if (!Object.keys(entry.colors).length && !entry.order.length) delete this.data.accounts[id];
    }
    await this.persist();
  }

  // For a curator change: each account's colour and order place for these keys, so Undo can put back just them.
  captureKeys(keys) {
    const accounts = {};
    for (const [id, entry] of Object.entries(this.data.accounts)) {
      if (!keys.some((key) => Object.hasOwn(entry.colors, key) || entry.order.includes(key))) continue;
      accounts[id] = { colors: Object.fromEntries(keys.map((key) => [key, entry.colors[key] ?? null])), order: entry.order.map((key, index) => [key, index]).filter(([key]) => keys.includes(key)) };
    }
    return { keys: [...keys], accounts };
  }

  async restoreKeys({ keys, accounts }) {
    for (const [id, saved] of Object.entries(accounts)) {
      const entry = this.data.accounts[id] ?? (this.data.accounts[id] = { colors: {}, order: [] });
      for (const [key, color] of Object.entries(saved.colors)) { if (color) entry.colors[key] = color; else delete entry.colors[key]; }
      const order = entry.order.filter((key) => !keys.includes(key));
      for (const [key, index] of saved.order) order.splice(Math.min(index, order.length), 0, key);
      entry.order = order;
      if (!Object.keys(entry.colors).length && !entry.order.length) delete this.data.accounts[id];
    }
    await this.persist();
  }

  snapshot() { return structuredClone(this.data); }

  // Validates a stored or restored value; with `accountIds`, keeps only those accounts.
  prepareRestore(value, accountIds) {
    if (!object(value) || value.version !== 1 || !object(value.accounts)) throw new Error("Invalid tag preferences.");
    const accounts = {};
    for (const [id, entry] of Object.entries(value.accounts)) {
      if (accountIds && !accountIds.includes(id)) continue;
      accounts[id] = normalizeEntry(entry);
    }
    return { version: 1, accounts };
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
