import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { researchTerms } from '../public/paper-similarity.js';

// Map watches: an opt-in, per-map flag. When a new library paper shares enough of a watched map's terms,
// the server leaves a proposal in the owner's inbox. Matching is local and deterministic; it never calls a model.
const MIN_SHARED = 3;
const MIN_SHARE = 0.25;
// Question and function words say nothing about a topic; they would make unrelated papers look related.
const GENERIC = new Set(['why', 'how', 'what', 'which', 'when', 'where', 'who', 'whether', 'during', 'does', 'do', 'did', 'can', 'could', 'would', 'should', 'may', 'might', 'about', 'between', 'under', 'over', 'into', 'from', 'with', 'without', 'than', 'more', 'less']);
const terms = (value) => new Set(researchTerms(String(value || '')).filter((t) => !GENERIC.has(t)));

// Only words the researcher wrote count: questions and their own nodes. Placeholders such as "Working answer"
// or "Next check" and paper, source and evidence labels are left out.
export function prepareMap(snapshot) {
  const nodes = snapshot.nodes
    .filter((n) => n.label && (n.editable || n.type === 'question') && !['paper', 'source', 'evidence'].includes(n.type))
    .map((n) => ({ id: n.id, terms: terms(n.label) }));
  return { nodes, terms: new Set([...nodes.flatMap((n) => [...n.terms])].slice(0, 60)) };
}
export const paperTerms = (paper) => terms(`${paper.title} ${paper.abstract}`);
export function matchPrepared(paper, prepared, words = paperTerms(paper)) {
  if (!paper?.abstract?.trim() || !prepared.terms.size) return null;
  const shared = [...prepared.terms].filter((t) => words.has(t));
  if (shared.length < MIN_SHARED || shared.length / prepared.terms.size < MIN_SHARE) return null;
  // The node sharing the most terms receives the passage; ties keep map order (question or first node).
  let best = prepared.nodes[0], bestCount = -1;
  for (const node of prepared.nodes) {
    const count = [...node.terms].filter((t) => words.has(t)).length;
    if (count > bestCount) { best = node; bestCount = count; }
  }
  return { nodeId: best.id, shared };
}
export const matchPaperToMap = (paper, snapshot) => matchPrepared(paper, prepareMap(snapshot));

export class ResearchWatches {
  constructor({ file, now = () => Date.now() }) {
    Object.assign(this, { file, now });
    this.data = { version: 1, watches: [] };
    this.queue = Promise.resolve();
  }
  async initialize() {
    let raw;
    try { raw = JSON.parse(await fs.readFile(this.file, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      throw new Error('Could not read research map watches.');
    }
    if (raw?.version !== 1 || !Array.isArray(raw.watches)) throw new Error('Could not read research map watches.');
    this.data = { version: 1, watches: raw.watches };
    await fs.chmod(this.file, 0o600);
  }
  find(accountId, workspaceId) {
    return this.data.watches.find((w) => w.accountId === accountId && w.workspaceId === workspaceId);
  }
  isWatching(accountId, workspaceId) { return Boolean(this.find(accountId, workspaceId)); }
  all() { return structuredClone(this.data.watches); }
  async set(accountId, workspaceId, on) {
    const existing = this.find(accountId, workspaceId);
    if (on && !existing) this.data.watches.push({ accountId, workspaceId, since: new Date(this.now()).toISOString(), notified: [] });
    if (!on && existing) this.data.watches = this.data.watches.filter((w) => w !== existing);
    if (Boolean(on) !== Boolean(existing)) await this.persist();
  }
  async markNotified(accountId, workspaceId, paperId) {
    const watch = this.find(accountId, workspaceId);
    if (!watch || watch.notified.includes(paperId)) return;
    watch.notified.push(paperId);
    if (watch.notified.length > 2000) watch.notified.splice(0, watch.notified.length - 2000);
    await this.persist();
  }
  async removeWorkspace(accountId, workspaceId) { await this.set(accountId, workspaceId, false); }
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
