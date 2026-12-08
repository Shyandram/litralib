import crypto from "node:crypto";
import fs from "node:fs/promises";

// Invitation-only sign-up. Admin creates a single-use link; only a SHA-256 hash of its token is stored.
// Invites live in their own file and are deliberately excluded from backups, so a restore never revives one.
export const INVITE_ROLES = ["editor-pro", "editor", "user-pro", "user", "visitor"];
const LIFETIME = 7 * 86_400_000;
const MAX_OPEN = 50;
const KEEP_CLOSED = 200;
const TOKEN_PATTERN = /^llin_[A-Za-z0-9_-]{43}$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status, code: "INVITE_ERROR" });
const digest = (token) => crypto.createHash("sha256").update(token).digest("hex");

export class Invites {
  constructor({ file, now = () => Date.now() }) {
    Object.assign(this, { file, now });
    this.data = { version: 1, invites: [] };
    this.queue = Promise.resolve();
  }

  async initialize() {
    let raw;
    try { raw = JSON.parse(await fs.readFile(this.file, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return;
      throw new Error("Could not read invites.");
    }
    if (raw?.version !== 1 || !Array.isArray(raw.invites)) throw new Error("Could not read invites.");
    this.data = { version: 1, invites: raw.invites };
    await fs.chmod(this.file, 0o600);
  }

  state(record) {
    if (record.revokedAt) return "revoked";
    if (record.usedAt) return "used";
    return Date.parse(record.expiresAt) > this.now() ? "open" : "expired";
  }

  present({ hash, ...record }) {
    return { ...record, state: this.state(record) };
  }

  list() {
    return this.data.invites.map((record) => this.present(record)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async create({ role, note = "" } = {}, createdBy) {
    if (!INVITE_ROLES.includes(role)) throw fail("Choose Editor Pro, Editor, User Pro, User, or Visitor as the invite role.");
    const cleanNote = typeof note === "string" ? note.trim() : "";
    if (cleanNote.length > 120) throw fail("Keep the invite note to 120 characters.");
    return this.serialized(async () => {
      if (this.data.invites.filter((record) => this.state(record) === "open").length >= MAX_OPEN) throw fail("Revoke an open invite before creating another.", 409);
      const token = "llin_" + crypto.randomBytes(32).toString("base64url");
      const now = this.now();
      const record = {
        id: crypto.randomUUID(),
        hash: digest(token),
        role,
        note: cleanNote,
        createdBy: String(createdBy ?? ""),
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + LIFETIME).toISOString(),
        usedAt: null,
        usedBy: null,
        revokedAt: null,
      };
      this.data.invites.push(record);
      this.prune();
      try { await this.write(); }
      catch (error) { this.data.invites = this.data.invites.filter((item) => item !== record); throw error; }
      return { token, record: this.present(record) };
    });
  }

  find(token) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
    const hash = Buffer.from(digest(token), "hex");
    return this.data.invites.find((record) => crypto.timingSafeEqual(Buffer.from(record.hash, "hex"), hash)) ?? null;
  }

  // Returns what a holder may learn about an open invite: its role and expiry. Anything else returns null.
  check(token) {
    const record = this.find(token);
    return record && this.state(record) === "open" ? { role: record.role, expiresAt: record.expiresAt } : null;
  }

  // Consumes the invite durably before creating the account, and releases it if account creation fails.
  // `createAccount(role)` must resolve to the created account.
  async redeem(token, createAccount) {
    return this.serialized(async () => {
      const record = this.find(token);
      if (!record || this.state(record) !== "open") throw fail("This invite link is invalid, used, or expired. Ask Admin for a new one.", 403);
      record.usedAt = new Date(this.now()).toISOString();
      try { await this.write(); }
      catch (error) { record.usedAt = null; throw error; }
      let account;
      try { account = await createAccount(record.role); }
      catch (error) {
        record.usedAt = null;
        await this.write().catch(() => {});
        throw error;
      }
      record.usedBy = String(account?.username ?? "");
      await this.write().catch(() => {});
      return account;
    });
  }

  async revoke(id) {
    return this.serialized(async () => {
      const record = this.data.invites.find((item) => item.id === id);
      if (!record || this.state(record) !== "open") return false;
      record.revokedAt = new Date(this.now()).toISOString();
      try { await this.write(); }
      catch (error) { record.revokedAt = null; throw error; }
      return true;
    });
  }

  prune() {
    const closed = this.data.invites.filter((record) => this.state(record) !== "open");
    if (closed.length <= KEEP_CLOSED) return;
    const drop = new Set(closed.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, closed.length - KEEP_CLOSED));
    this.data.invites = this.data.invites.filter((record) => !drop.has(record));
  }

  serialized(work) {
    const task = this.queue.then(work);
    this.queue = task.catch(() => {});
    return task;
  }

  async write() {
    const temp = `${this.file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      await fs.rename(temp, this.file);
    } catch (error) {
      await fs.rm(temp, { force: true });
      throw error;
    }
  }
}
