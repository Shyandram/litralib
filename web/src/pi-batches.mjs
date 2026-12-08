import crypto from 'node:crypto';
import { canGeneratePi } from '../public/pi-permissions.js';
import { piSourceEligibility } from '../public/pi-source.js';

// Batch insights: one explicit, budgeted action that generates Pi insights for several selected papers.
// Each paper runs as the existing insight job (its own receipt), one after another. Papers whose insight is
// current, or that have no readable source, are skipped and never charged.
const MAX_PAPERS = 12;
const POLL = 250;
const failure = (message, status = 400) => Object.assign(new Error(message), { status, code: 'PI_BATCH_ERROR' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const skipReasons = {
  current: 'Skipped: the insight is already current.',
  outdated: 'Skipped: this paper already has saved insights.',
  ineligible: 'Skipped: Pi needs a PDF or supported online source for this paper.',
  missing: 'Skipped: the paper is no longer in the library.',
};

export class PiBatches {
  constructor({ piService, store, insightState }) {
    Object.assign(this, { piService, store, insightState });
    this.batches = new Map();
    this.startQueue = Promise.resolve();
    this.executions = new Set();
  }
  permitted(identity) {
    return Boolean(identity && canGeneratePi(identity.role) && this.piService.authorize(identity.accountId, 'summarize'));
  }
  ids(paperIds) {
    if (!Array.isArray(paperIds) || !paperIds.length || paperIds.length > MAX_PAPERS || paperIds.some((id) => typeof id !== 'string' || !/^[a-f0-9-]{20,80}$/i.test(id)))
      throw failure(`Choose 1 to ${MAX_PAPERS} papers.`);
    return [...new Set(paperIds)];
  }
  classify(paper) {
    if (!paper) return 'missing';
    const insight = this.insightState(paper);
    if (insight === 'current') return 'current';
    if (!piSourceEligibility(paper)) return 'ineligible';
    return insight === 'outdated' ? 'outdated' : 'needed';
  }
  // Which selected papers need a new insight; nothing is reserved or charged here.
  plan(paperIds, identity, onlyMissing = false) {
    if (!this.permitted(identity)) throw failure('Pi insights are not available for your role.', 403);
    const result = { needed: [], current: [], outdated: [], ineligible: [], missing: [] };
    for (const id of this.ids(paperIds)) {
      const kind = this.classify(this.store.get(id));
      result[kind].push(id);
      if (kind === 'outdated' && !onlyMissing) result.needed.push(id);
    }
    const { remaining, mode } = this.piService.usage.overview(identity.accountId, identity.role);
    return { ...result, remaining, mode };
  }
  start(input, identity) {
    const task = this.startQueue.catch(() => {}).then(() => this.enqueue(input, identity));
    this.startQueue = task.catch(() => {});
    return task;
  }
  async enqueue({ paperIds, onlyMissing = false, modelChoice = 'default' } = {}, identity) {
    if (typeof onlyMissing !== 'boolean') throw failure('Choose whether to refresh outdated insights.');
    if (!this.permitted(identity)) throw failure('Pi insights are not available for your role.', 403);
    const modelSelection = await this.piService.config.resolvePiModelChoice(modelChoice, identity);
    if (this.piService.paused) throw failure('Insight batches are paused during maintenance.', 503);
    const plan = this.plan(paperIds, identity, onlyMissing);
    if ([...this.batches.values()].some((b) => b.accountId === identity.accountId && b.status === 'running')) throw failure('An insight batch is already running.', 409);
    const batch = {
      id: crypto.randomUUID(),
      accountId: identity.accountId,
      onlyMissing,
      provider: modelSelection.provider,
      model: modelSelection.model,
      status: 'running',
      requestsUsed: 0,
      createdAt: new Date().toISOString(),
      items: this.ids(paperIds).map((paperId) => {
        const kind = plan.needed.includes(paperId) ? null : Object.keys(skipReasons).find(key => plan[key].includes(paperId));
        return { paperId, title: this.store.get(paperId)?.title || '', status: kind ? 'skipped' : 'waiting', reason: skipReasons[kind] || '' };
      }),
    };
    if (plan.needed.length) await this.piService.usage.reserveGroup(batch.id, identity, { ...modelSelection, feature: 'summarize', count: plan.needed.length });
    if (this.piService.paused || !this.permitted(identity)) {
      await this.piService.usage.releaseGroup(batch.id);
      throw failure('Insight batch access changed while queuing.', 409);
    }
    for (const [id, old] of this.batches) if (old.status !== 'running' && Date.now() - Date.parse(old.createdAt) > 3600000) this.batches.delete(id);
    this.batches.set(batch.id, batch);
    const execution = this.execute(batch, identity, modelSelection).finally(() => this.piService.usage.releaseGroup(batch.id)).then(() => {
      if (batch.status === 'running') batch.status = 'completed';
    }).catch(error => {
      console.error('Could not finalize an insight batch.', error.message);
      if (batch.status === 'running') batch.status = 'failed';
    }).finally(() => this.executions.delete(execution));
    this.executions.add(execution);
    return this.present(batch, identity);
  }
  invalidate() {
    for (const batch of this.batches.values()) {
      if (batch.status === 'running') this.stopBatch(batch);
    }
  }
  async idle() {
    await this.startQueue;
    await Promise.all(this.executions);
  }
  stopBatch(batch) {
    batch.status = 'cancelled';
    for (const item of batch.items) if (['waiting', 'running'].includes(item.status)) item.status = 'cancelled';
  }
  async execute(batch, identity, modelSelection) {
    for (const item of batch.items) {
      if (batch.status !== 'running') break;
      if (item.status !== 'waiting') continue;
      const paper = this.store.get(item.paperId);
      if (!paper) { item.status = 'skipped'; item.reason = skipReasons.missing; continue; }
      item.status = 'running';
      try {
        const job = await this.piService.start(paper, identity, { action: 'summarize' }, {
          modelSelection,
          groupId: batch.id,
          skipReason: pending => {
            if (batch.status !== 'running') return 'The batch was stopped.';
            const kind = this.classify(this.store.get(paper.id));
            if (kind !== 'needed' && (kind !== 'outdated' || batch.onlyMissing)) return skipReasons[kind];
            if (pending.some(job => job.paperId === paper.id && job.action === 'summarize')) return 'Skipped: insights are already being generated.';
            return '';
          },
        });
        if (job.status === 'skipped') {
          if (item.status === 'running') Object.assign(item, { status: 'skipped', reason: job.reason });
          continue;
        }
        batch.requestsUsed++;
        item.jobId = job.id;
        if (batch.status !== 'running') { await this.piService.cancel(job.id, identity); item.status = 'cancelled'; break; }
        let current = job;
        while (['queued', 'running'].includes(current?.status)) {
          await sleep(POLL);
          current = this.piService.get(job.id, identity);
        }
        if (item.status === 'running') {
          item.status = current?.status === 'completed' ? 'done' : current?.status === 'cancelled' ? 'cancelled' : 'failed';
          if (item.status === 'failed') item.reason = current?.error || 'Pi could not generate this insight.';
        }
      } catch (error) {
        item.status = 'failed';
        item.reason = error.status && error.status < 500 ? error.message : 'Pi could not generate this insight.';
      }
    }
  }
  present(batch, identity) {
    if (batch.accountId !== identity.accountId) throw failure('Insight batch not found.', 404);
    return structuredClone({ id: batch.id, status: batch.status, requestsUsed: batch.requestsUsed, provider: batch.provider, model: batch.model, items: batch.items.map(({ jobId, ...item }) => item), createdAt: batch.createdAt });
  }
  get(id, identity) {
    const batch = this.batches.get(id);
    if (!batch) throw failure('Insight batch not found.', 404);
    return this.present(batch, identity);
  }
  latest(identity) {
    if (!this.permitted(identity)) return null;
    const batch = [...this.batches.values()].findLast(item => item.accountId === identity.accountId);
    return batch ? this.present(batch, identity) : null;
  }
  // Stops before the next paper; the paper in progress is cancelled through the existing job cancel.
  async cancel(id, identity) {
    const batch = this.batches.get(id);
    if (!batch || batch.accountId !== identity.accountId) throw failure('Insight batch not found.', 404);
    if (batch.status === 'running') {
      const current = batch.items.find(item => item.status === 'running');
      this.stopBatch(batch);
      if (current?.jobId) await this.piService.cancel(current.jobId, identity);
    }
    if (batch.status === 'cancelled') await this.piService.usage.releaseGroup(batch.id);
    return this.present(batch, identity);
  }
}
