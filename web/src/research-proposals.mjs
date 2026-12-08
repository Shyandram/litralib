import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { transactional } from './store-transactions.mjs';

// Proposal sets: reports from Pi or a person's own agents, waiting in their inbox until each item is accepted or dismissed.
// A set stores the validated report and one status per recommendation; the map itself changes only in the person's draft.
const MAX_SETS = 20;
const MAX_AGE = 30 * 86_400_000;
const STATUSES = ['accepted', 'dismissed'];
const fail = (message, status = 400) => Object.assign(new Error(message), { status, code: 'PROPOSAL_ERROR' });
const counts = (set) => {
  const result = { pending: 0, accepted: 0, dismissed: 0 };
  for (const status of Object.values(set.items)) result[status]++;
  return result;
};

export class ResearchProposals {
  constructor({ file, now = () => Date.now() }) {
    Object.assign(this, { file, now });
    this.data = { version: 1, sets: [] };
    this.queue = Promise.resolve();
    transactional(this, ['create', 'setItemStatus', 'dismissSet', 'removeWorkspace']);
  }
  async initialize() {
    let raw;
    try { raw = JSON.parse(await fs.readFile(this.file, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      throw new Error('Could not read research proposals.');
    }
    if (raw?.version !== 1 || !Array.isArray(raw.sets)) throw new Error('Could not read research proposals.');
    this.data = { version: 1, sets: raw.sets };
    await fs.chmod(this.file, 0o600);
  }
  // Drops sets older than 30 days; returns true when anything was removed.
  prune() {
    const before = this.data.sets.length;
    this.data.sets = this.data.sets.filter((set) => this.now() - Date.parse(set.createdAt) <= MAX_AGE);
    return this.data.sets.length !== before;
  }
  // `isStale(set)` lets out-of-date sets make room first; they can no longer be accepted anyway.
  async create({ accountId, workspaceId, signature, source, report }, { isStale = this.isStale || (() => false) } = {}) {
    if (this.prune()) await this.persist();
    const own = this.data.sets.filter((set) => set.accountId === accountId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (own.length >= MAX_SETS) {
      const resolved = own.find((set) => counts(set).pending === 0 || isStale(set));
      if (!resolved) throw fail('Resolve or dismiss proposals before adding more.', 409);
      this.data.sets = this.data.sets.filter((set) => set !== resolved);
    }
    const set = {
      id: crypto.randomUUID(),
      accountId,
      workspaceId,
      signature,
      source: { kind: source.kind, name: String(source.name || '').slice(0, 60) },
      createdAt: new Date(this.now()).toISOString(),
      report,
      items: Object.fromEntries(report.recommendations.map((item) => [item.id, 'pending'])),
    };
    this.data.sets.push(set);
    await this.persist();
    return structuredClone(set);
  }
  // Whether another set fits: under the limit, or an old set is resolved or out of date and can make room.
  canCreate(accountId, { isStale = this.isStale || (() => false) } = {}) {
    const own = this.data.sets.filter((set) => set.accountId === accountId);
    return own.length < MAX_SETS || own.some((set) => counts(set).pending === 0 || isStale(set));
  }
  list(accountId, { workspaceId } = {}) {
    if (this.prune()) void this.persist().catch(() => {});
    return this.data.sets
      .filter((set) => set.accountId === accountId && (!workspaceId || set.workspaceId === workspaceId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((set) => ({ id: set.id, workspaceId: set.workspaceId, source: { ...set.source }, createdAt: set.createdAt, summary: set.report.summary, counts: counts(set) }));
  }
  own(accountId, id) {
    return this.data.sets.find((set) => set.id === id && set.accountId === accountId) || null;
  }
  get(accountId, id) {
    const set = this.own(accountId, id);
    return set ? structuredClone(set) : null;
  }
  // `created` records the node an accepted step produced ({key, nodeId}) so later steps can still connect to it.
  async setItemStatus(accountId, id, itemId, status, created = null) {
    if (!STATUSES.includes(status)) throw fail('Choose accepted or dismissed.');
    const set = this.own(accountId, id);
    if (!set || !Object.hasOwn(set.items, itemId)) throw fail('Proposal not found.', 404);
    if (set.items[itemId] !== 'pending') throw fail('This proposal was already resolved.', 409);
    set.items[itemId] = status;
    if (status === 'accepted' && created && /^[a-z0-9-]{1,40}$/.test(created.key) && /^[a-f0-9-]{36}$/i.test(created.nodeId)) (set.created ||= {})[created.key] = created.nodeId;
    await this.persist();
    return structuredClone(set);
  }
  async dismissSet(accountId, id) {
    const set = this.own(accountId, id);
    if (!set) throw fail('Proposal not found.', 404);
    for (const [itemId, status] of Object.entries(set.items)) if (status === 'pending') set.items[itemId] = 'dismissed';
    await this.persist();
    return structuredClone(set);
  }
  async removeWorkspace(accountId, workspaceId) {
    const before = this.data.sets.length;
    this.data.sets = this.data.sets.filter((set) => !(set.accountId === accountId && set.workspaceId === workspaceId));
    if (this.data.sets.length !== before) await this.persist();
  }
  snapshot() { return structuredClone(this.data); }
  async replaceSnapshot(snapshot) {
    await this.queue;
    const previous = this.data;
    this.data = structuredClone(snapshot);
    try { await this.persist(); } catch (error) { this.data = previous; throw error; }
  }
  async flush() { await this.queue; }
  persist() {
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
