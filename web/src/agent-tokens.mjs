import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { transactional } from './store-transactions.mjs';

// Personal agent tokens: read-only bearer credentials for a person's own AI tools.
// Only a SHA-256 hash is stored; the token itself is returned once, at creation.
export const AGENT_SCOPES = ['library:read', 'research:read', 'propose', 'publisher:read'];
export const RESERVED_SCOPES = ['pi:run'];
const EXPIRY_DAYS = [7, 30, 90, 365];
const MAX_ACTIVE = 10;
const ACTIVITY_PER_ACCOUNT = 200;
const ACTIVITY_LIMIT = 5000;
const PERSIST_INTERVAL = 60_000;
const TOKEN_PATTERN = /^llat_[A-Za-z0-9_-]{43}$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status, code: 'AGENT_TOKEN_ERROR' });
const digest = (token) => crypto.createHash('sha256').update(token).digest('hex');
const present = ({ hash, accountId, credential, ...record }) => record;

export class AgentTokens {
  constructor({ file, now = () => Date.now(), persistInterval = PERSIST_INTERVAL }) {
    Object.assign(this, { file, now, persistInterval });
    this.timer = null;
    this.data = { version: 1, tokens: [], activity: [] };
    this.queue = Promise.resolve();
    this.lastPersist = 0;
    this.dirty = false;
    // Activity records stay outside transactions: they are frequent, metadata-only, and safe to lose on rollback.
    transactional(this, ['create', 'revoke', 'removeAccount']);
  }
  async initialize() {
    let raw;
    try { raw = JSON.parse(await fs.readFile(this.file, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      throw new Error('Could not read agent tokens.');
    }
    if (raw?.version !== 1 || !Array.isArray(raw.tokens) || !Array.isArray(raw.activity)) throw new Error('Could not read agent tokens.');
    this.data = { version: 1, tokens: raw.tokens, activity: raw.activity.slice(-ACTIVITY_LIMIT) };
    await fs.chmod(this.file, 0o600);
  }
  iso(offset = 0) { return new Date(this.now() + offset).toISOString(); }
  active(record) { return Date.parse(record.expiresAt) > this.now(); }
  // `credential` fingerprints the account's sign-in credential, so tokens survive sign-out but not password changes.
  async create(identity, { name, scopes, expiresInDays = 30 } = {}, credential) {
    const label = typeof name === 'string' ? name.trim() : '';
    if (!label || label.length > 60) throw fail('Name the token in 1 to 60 characters.');
    if (!Array.isArray(scopes) || !scopes.length) throw fail('Choose valid scopes.');
    const unique = [...new Set(scopes)];
    if (unique.some((scope) => RESERVED_SCOPES.includes(scope))) throw fail('This scope is not available yet.');
    if (unique.some((scope) => !AGENT_SCOPES.includes(scope))) throw fail('Choose valid scopes.');
    if (unique.includes('publisher:read') && (identity.role !== 'admin' || !unique.includes('library:read')))
      throw fail('Publisher reading needs an administrator and Read library.', 403);
    if (!EXPIRY_DAYS.includes(expiresInDays)) throw fail('Choose an expiry of 7, 30, 90 or 365 days.');
    const working = (r) => r.accountId === identity.accountId && this.active(r) && r.role === identity.role && r.credential === credential;
    if (this.data.tokens.filter(working).length >= MAX_ACTIVE)
      throw fail('Revoke a token before creating another.', 409);
    const token = 'llat_' + crypto.randomBytes(32).toString('base64url');
    const record = {
      id: crypto.randomUUID(),
      accountId: identity.accountId,
      name: label,
      scopes: AGENT_SCOPES.filter((scope) => unique.includes(scope)),
      hash: digest(token),
      prefix: token.slice(0, 12),
      createdAt: this.iso(),
      expiresAt: this.iso(expiresInDays * 86_400_000),
      lastUsedAt: null,
      role: identity.role,
      credential,
    };
    this.data.tokens.push(record);
    await this.persist();
    return { token, record: present(record) };
  }
  // `state` tells the owner whether a token still works: active, expired, or invalidated by a role or credential change.
  list(accountId, { role, credential } = {}) {
    return this.data.tokens.filter((r) => r.accountId === accountId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((r) => ({
      ...present(r),
      state: !this.active(r) ? 'expired' : role !== undefined && (r.role !== role || r.credential !== credential) ? 'invalidated' : 'active',
    }));
  }
  async removeAccount(accountId) {
    const before = this.data.tokens.length;
    this.data.tokens = this.data.tokens.filter((r) => r.accountId !== accountId);
    if (this.data.tokens.length !== before) await this.persist();
  }
  async revoke(accountId, id) {
    const before = this.data.tokens.length;
    this.data.tokens = this.data.tokens.filter((r) => !(r.id === id && r.accountId === accountId));
    if (this.data.tokens.length === before) return false;
    await this.persist();
    return true;
  }
  // Returns the stored record (with accountId, role, credential and scopes) or null.
  authenticate(raw) {
    if (typeof raw !== 'string' || !TOKEN_PATTERN.test(raw)) return null;
    const hash = digest(raw);
    const record = this.data.tokens.find((r) => crypto.timingSafeEqual(Buffer.from(r.hash), Buffer.from(hash)));
    return record && this.active(record) ? record : null;
  }
  // Activity holds metadata only: when, which token, which route and the HTTP status. Never request content.
  // Each account keeps its own 200 most recent entries, so one busy token cannot evict another account's history.
  // Consecutive rate-limit rejections of one token collapse into a single counted entry.
  async record({ tokenId, accountId, route, status }) {
    const token = this.data.tokens.find((r) => r.id === tokenId);
    const at = this.iso();
    if (token) token.lastUsedAt = at;
    const mine = this.data.activity.filter((e) => e.accountId === accountId);
    const last = mine.at(-1);
    if (status === 429 && last?.status === 429 && last.tokenId === tokenId) {
      last.count = (last.count || 1) + 1;
      last.at = at;
    } else {
      this.data.activity.push({ at, tokenId, tokenName: token?.name || '', accountId, route, status });
      if (mine.length + 1 > ACTIVITY_PER_ACCOUNT) {
        const oldest = mine[0];
        this.data.activity.splice(this.data.activity.indexOf(oldest), 1);
      }
      if (this.data.activity.length > ACTIVITY_LIMIT) this.data.activity.splice(0, this.data.activity.length - ACTIVITY_LIMIT);
    }
    this.dirty = true;
    if (this.now() - this.lastPersist >= this.persistInterval) await this.persist();
    else if (!this.timer) {
      // Write the tail of a burst later even if no further request arrives.
      this.timer = setTimeout(() => { this.timer = null; if (this.dirty) void this.persist().catch(() => {}); }, this.persistInterval);
      this.timer.unref?.();
    }
  }
  activity(accountId, { all = false } = {}) {
    return this.data.activity.filter((e) => all || e.accountId === accountId).slice(-100).reverse().map((e) => (all ? { ...e } : (({ accountId: _, ...rest }) => rest)(e)));
  }
  async flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.dirty) await this.persist();
    await this.queue;
  }
  persist() {
    this.dirty = false;
    this.lastPersist = this.now();
    const snapshot = JSON.stringify(this.data);
    const task = this.queue.catch(() => {}).then(async () => {
      const temp = `${this.file}.${process.pid}.${crypto.randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, snapshot, { mode: 0o600 });
        await fs.rename(temp, this.file);
      } catch (error) {
        await fs.rm(temp, { force: true });
        throw error;
      }
    });
    this.queue = task.catch(() => {});
    return task;
  }
}
