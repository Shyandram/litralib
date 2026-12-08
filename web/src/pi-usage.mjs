import crypto from "node:crypto";
import { allowanceBalance, allowanceError, allowanceRate, estimateAllowanceTokens, normalizeAdmission, normalizeAllowancePolicy, receiptCharge, tokenCost } from "./pi-allowance.mjs";

export const PI_PROVIDER = "openai-codex";
export const PI_MODEL = "gpt-6-luna";
export const PI_WEEKLY_LIMIT = 50;
const DAY = 86_400_000;
const TAIPEI_OFFSET = 8 * 60 * 60 * 1000;
const clean = (value, max = 100) => typeof value === "string" ? value.trim().slice(0, max) : "";
const statuses = ["queued", "running", "completed", "failed", "cancelled", "interrupted"];
const researchFeatures = new Map([
  ["Research graph answer", "research-answer"],
  ["Research design guidance", "research-design"],
  ["Storyline draft from my papers", "research-draft"],
  ["Research map structure and argument analysis", "research-review"],
  ["Project literature review proposal", "project-proposal"],
]);
const questionFeatures = new Set(["ask", "research-run", ...researchFeatures.values()]);

function usageFeature(record) {
  if (record.action !== "ask") return record.action;
  if (questionFeatures.has(record.feature)) return record.feature;
  const title = clean(record.paperTitle, 1000);
  return researchFeatures.get(title) ?? (title.startsWith("Research run · ") ? "research-run" : "ask");
}
const tokenFields = ["input", "output", "cacheRead", "cacheWrite", "totalTokens"];
const validCount = value => Number.isSafeInteger(value) && value >= 0;

function normalizeTokens(value) {
  if (!value || !tokenFields.some(field => validCount(value[field]))) return null;
  const counts = Object.fromEntries(tokenFields.map(field => [field, validCount(value[field]) ? value[field] : 0]));
  if (!validCount(value.totalTokens)) counts.totalTokens = counts.input + counts.output + counts.cacheRead + counts.cacheWrite;
  return counts;
}

export function addTokenUsage(previous, value) {
  const counts = normalizeTokens(value);
  if (!counts) return previous;
  if (!previous) return counts;
  return Object.fromEntries(tokenFields.map(field => [field, previous[field] + counts[field]]));
}

export function assistantTokenUsage(messages) {
  let tokens;
  for (const message of messages ?? []) {
    if (message.role !== "assistant") continue;
    const counts = normalizeTokens(message.usage);
    if (!counts || (["error", "aborted"].includes(message.stopReason) && !counts.totalTokens)) continue;
    tokens = addTokenUsage(tokens, counts);
  }
  return tokens;
}

export async function runWithTokenUsage(usage, id, call) {
  await usage.markCallStarted(id);
  let result;
  try { result = await call(); }
  catch (error) { if (error?.tokens) await usage.recordTokens(id, error.tokens); throw error; }
  if (result?.tokens) await usage.recordTokens(id, result.tokens);
  return result;
}

export function piWeek(now = Date.now()) {
  const date = new Date(Number(now) + TAIPEI_OFFSET);
  const monday = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - ((date.getUTCDay() + 6) % 7) * DAY - TAIPEI_OFFSET;
  return { startsAt: new Date(monday).toISOString(), resetsAt: new Date(monday + 7 * DAY).toISOString(), timezone: "Asia/Taipei" };
}

export function normalizePiUsage(input = {}) {
  const records = [];
  const seen = new Set();
  for (const record of Array.isArray(input.records) ? input.records : []) {
    const id = clean(record?.id);
    const accountId = clean(record?.accountId);
    const createdAt = Date.parse(record?.createdAt);
    if (!id || seen.has(id) || !/^(admin|[a-f0-9-]{20,})$/i.test(accountId) || !Number.isFinite(createdAt) || !["summarize", "ask", "note", "research", "slides", "writer-agent", "connection-test"].includes(record.action)) continue;
    seen.add(id);
    const tokens = normalizeTokens(record.tokens);
    const allowance = record.action === "connection-test" ? undefined : normalizeAdmission(record.allowance);
    records.push({ id, accountId, role: ["admin", "editor-pro", "editor", "user-pro"].includes(record.role) ? record.role : "editor-pro", paperId: clean(record.paperId), paperTitle: clean(record.paperTitle, 1000), action: record.action, feature: usageFeature(record),
      provider: clean(record.provider) || PI_PROVIDER, model: clean(record.model, 200) || PI_MODEL,
      createdAt: new Date(createdAt).toISOString(), finishedAt: clean(record.finishedAt, 50), status: statuses.includes(record.status) ? record.status : "interrupted", ...(tokens ? { tokens } : {}), ...(allowance ? { allowance } : {}) });
  }
  const groups = [];
  const groupIds = new Set();
  for (const group of Array.isArray(input.groups) ? input.groups : []) {
    const allowance = normalizeAdmission(group?.allowance);
    const id = clean(group?.id), accountId = clean(group?.accountId);
    const provider = clean(group?.provider), model = clean(group?.model, 200), feature = clean(group?.feature);
    if (!allowance || !id || groupIds.has(id) || !accountId || !provider || !model || !feature || !Number.isSafeInteger(group.remaining) || group.remaining <= 0) continue;
    groupIds.add(id);
    groups.push({ id, accountId, provider, model, feature, remaining: group.remaining, allowance });
  }
  return { version: 1, records, policy: normalizeAllowancePolicy(input.policy), groups };
}

// Stores metadata-only receipts in the existing private, atomic assistant JSON.
// Reserving before enqueue counts failed/cancelled attempts too, preventing bypass.
export class PiUsageStore {
  constructor(assistant, { clock = () => Date.now(), roleFor = () => undefined, modelFor = () => ({provider:PI_PROVIDER,model:PI_MODEL}) } = {}) {
    this.assistant = assistant;
    this.clock = clock;
    this.roleFor = roleFor;
    this.modelFor = modelFor;
    this.queue = Promise.resolve();
    if (assistant.data) assistant.data.piUsage = normalizePiUsage(assistant.data.piUsage);
  }
  records() { return this.assistant.data?.piUsage?.records ?? []; }
  groups() { return this.assistant.data?.piUsage?.groups ?? []; }
  allowancePolicy() { return structuredClone(this.assistant.data?.piUsage?.policy ?? normalizeAllowancePolicy()); }
  async saveAllowancePolicy(input) {
    const policy = normalizeAllowancePolicy(input, true);
    await this.transaction((_records, data) => { data.policy = policy; });
    return structuredClone(policy);
  }
  tokenAverages(accountId) {
    const groups = new Map();
    for (const record of this.records()) {
      const tokens = record.tokens?.totalTokens;
      if ((accountId && accountId !== record.accountId) || record.status !== "completed" || !validCount(tokens) || tokens === 0) continue;
      const { provider, model } = record;
      const feature = usageFeature(record);
      const key = JSON.stringify([provider, model, feature]);
      let group = groups.get(key);
      if (!group) { group = { provider, model, feature, tokens: 0, samples: 0 }; groups.set(key, group); }
      group.tokens += tokens;
      group.samples++;
    }
    return [...groups.values()].map(({ tokens, ...group }) => ({ ...group, averageTokens: Math.round(tokens / group.samples) }));
  }
  overview(accountId, role = this.roleFor(accountId) ?? "editor-pro") {
    const now = this.clock();
    const week = piWeek(now);
    const policy = this.assistant.data?.piUsage?.policy ?? normalizeAllowancePolicy();
    const balance = allowanceBalance({ records: this.records(), groups: this.groups(), accountId, role, policy, week, now });
    return { ...week, ...balance, provider: this.modelFor().provider || PI_PROVIDER, model: this.modelFor().model || PI_MODEL, countingPolicy: policy.mode === "tokens" ? "weighted-tokens" : "accepted-requests" };
  }
  preview(identity, { provider, model, feature, count = 1 }) {
    const policy = this.assistant.data?.piUsage?.policy ?? normalizeAllowancePolicy();
    const balance = this.overview(identity.accountId, this.roleFor(identity.accountId) ?? identity.role);
    const rate = allowanceRate(policy, provider, model);
    const { estimatedTokens, samples } = estimateAllowanceTokens(this.records(), { feature, provider, model });
    const estimate = count * (balance.mode === "tokens" ? tokenCost(estimatedTokens, rate) : 1);
    return { mode: balance.mode, unit: balance.unit, week: balance.startsAt, resetsAt: balance.resetsAt,
      count, estimate, estimatedTokens, samples, rate, remaining: balance.remaining,
      graceRequired: balance.mode === "tokens" ? Math.max(0, estimate - balance.regularRemaining) : 0,
      fits: balance.limit > 0 && estimate <= balance.remaining };
  }
  checkAdmission(identity, target) {
    const result = this.preview(identity, target);
    if (!result.fits) {
      const message = result.mode === "requests" && result.count === 1
        ? `Weekly Pi limit reached (${this.overview(identity.accountId, this.roleFor(identity.accountId) ?? identity.role).limit} requests). Resets ${result.resetsAt} (Asia/Taipei).`
        : `This work needs ${result.estimate.toLocaleString()} ${result.unit}; you have ${result.remaining.toLocaleString()} left. Resets ${result.resetsAt} (Asia/Taipei).`;
      throw allowanceError(message, 429, "PI_WEEKLY_LIMIT");
    }
    const { mode, week, rate, estimatedTokens } = result;
    return { mode, week, rate, estimatedTokens, started: false };
  }
  reserveGroup(id, identity, target) {
    return this.transaction((_records, data) => {
      if (!Number.isSafeInteger(target.count) || target.count < 1 || target.count > 1000 || data.groups.some(group => group.id === id)) throw allowanceError("Choose a valid number of AI requests.");
      const { provider, model, feature, count } = target;
      const allowance = this.checkAdmission(identity, target);
      data.groups.push({ id, accountId: identity.accountId, provider, model, feature, remaining: count, allowance });
    });
  }
  releaseGroup(id) {
    if (!this.groups().some(group => group.id === id)) return Promise.resolve();
    return this.transaction((_records, data) => { data.groups = data.groups.filter(group => group.id !== id); });
  }
  history(accountId, limit = 50, before = "") {
    const owned = this.records().filter((record) => !accountId || record.accountId === accountId);
    const cursor = owned.findIndex((record) => record.id === before);
    const ceiling = Number.isFinite(Date.parse(before)) ? Date.parse(before) : Infinity;
    const page = cursor >= 0 ? owned.slice(0, cursor) : owned.filter((record) => Date.parse(record.createdAt) < ceiling);
    return structuredClone(page.slice(-Math.min(200, Math.max(1, Number(limit) || 50))).reverse().map(record => ({
      ...record, ...(record.allowance ? { allowance: { ...record.allowance, ...receiptCharge(record) } } : {}),
    })));
  }
  transaction(change) {
    const task = this.queue.catch(() => {}).then(async () => {
      if (!this.assistant.data) throw new Error("Pi usage storage is unavailable.");
      const previous = structuredClone(this.assistant.data.piUsage ?? normalizePiUsage());
      const data = this.assistant.data.piUsage ??= normalizePiUsage();
      try { const result = change(data.records, data); await this.assistant.persist(); return result; }
      catch (error) { this.assistant.data.piUsage = previous; throw error; }
    });
    this.queue = task.catch(() => {});
    return task;
  }
  reserve(job, paper, identity, { feature = job.action, groupId } = {}) {
    return this.transaction((records, data) => {
      const role = this.roleFor(identity.accountId) ?? identity.role;
      const id = job.id || crypto.randomUUID();
      if (records.some(record => record.id === id)) throw allowanceError("This request is already recorded.", 409);
      const provider = clean(job.provider) || this.modelFor().provider || PI_PROVIDER;
      const model = clean(job.model, 200) || this.modelFor().model || PI_MODEL;
      feature = usageFeature({ action: job.action, feature });
      let allowance;
      if (groupId) {
        const group = data.groups.find(item => item.id === groupId);
        if (!group || group.accountId !== identity.accountId || group.provider !== provider || group.model !== model || group.feature !== feature) throw allowanceError("This AI reservation is no longer available.", 409, "PI_RESERVATION_UNAVAILABLE");
        allowance = { ...group.allowance };
        if (--group.remaining === 0) data.groups = data.groups.filter(item => item !== group);
      } else allowance = this.checkAdmission(identity, { provider, model, feature });
      records.push({ id, accountId: identity.accountId, role, paperId: paper.id, paperTitle: clean(paper.title, 1000), action: job.action, feature,
        provider, model, createdAt: new Date(this.clock()).toISOString(), finishedAt: "", status: "queued", allowance });
      return this.overview(identity.accountId, role);
    });
  }
  markCallStarted(id) {
    return this.transaction(records => {
      const record = records.find(item => item.id === id);
      if (!record || !["queued", "running"].includes(record.status)) throw allowanceError("This AI task is no longer active.", 409, "PI_TASK_INACTIVE");
      if (record.allowance) record.allowance.started = true;
    });
  }
  update(id, status) {
    return this.transaction((records) => {
      const record = records.find((item) => item.id === id);
      if (!record || !statuses.includes(status)) return;
      record.status = status;
      if (!["queued", "running"].includes(status)) record.finishedAt = new Date(this.clock()).toISOString();
    });
  }
  async recordTokens(id, value) {
    const tokens = normalizeTokens(value);
    if (!tokens) return;
    await this.transaction(records => {
      const record = records.find(item => item.id === id);
      if (record) record.tokens = addTokenUsage(record.tokens, tokens);
    });
  }
  async recordConnectionTest(identity, { provider, model, valid, tokens: value }) {
    const tokens = normalizeTokens(value);
    if (!tokens) return;
    const now = new Date(this.clock()).toISOString();
    await this.transaction(records => {
      records.push({ id: crypto.randomUUID(), accountId: identity.accountId, role: identity.role, paperId: "", paperTitle: "AI connection", action: "connection-test", provider, model, createdAt: now, finishedAt: now, status: valid ? "completed" : "failed", tokens });
    });
  }
  recover() {
    if (!this.groups().length && !this.records().some((record) => ["queued", "running"].includes(record.status))) return Promise.resolve();
    return this.transaction((records, data) => {
      data.groups = [];
      for (const record of records) if (["queued", "running"].includes(record.status)) { record.status = "interrupted"; record.finishedAt = new Date(this.clock()).toISOString(); }
    });
  }
}
