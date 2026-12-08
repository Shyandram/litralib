import { piWeeklyLimit } from '../public/pi-permissions.js';

export const ALLOWANCE_ROLES = ['admin', 'editor-pro', 'editor', 'user-pro'];
const DEFAULT_RATE = 100;
const MAX_BUDGET = 1_000_000_000_000;
const MAX_RATE = 1_000_000;
const validInteger = (value, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const pending = record => ['queued', 'running'].includes(record.status);

export function allowanceError(message, status = 400, code = 'INVALID_PI_ALLOWANCE') {
  return Object.assign(new Error(message), { status, code });
}

export function normalizeAllowancePolicy(input, validate = false) {
  const invalid = () => { throw allowanceError('Provide a valid allowance mode, role budgets and source or model rules.'); };
  if (validate && (!['requests', 'tokens'].includes(input?.mode) || !Array.isArray(input.rules) || input.rules.length > 500)) invalid();
  const roles = Object.fromEntries(ALLOWANCE_ROLES.map(role => {
    const budget = input?.roles?.[role];
    if (validate && !['requests', 'regular', 'grace'].every(key => validInteger(budget?.[key], MAX_BUDGET))) invalid();
    return [role, {
      requests: validInteger(budget?.requests, MAX_BUDGET) ? budget.requests : piWeeklyLimit(role),
      regular: validInteger(budget?.regular, MAX_BUDGET) ? budget.regular : 0,
      grace: validInteger(budget?.grace, MAX_BUDGET) ? budget.grace : 0,
    }];
  }));
  const rules = [];
  const targets = new Set();
  for (const rule of Array.isArray(input?.rules) ? input.rules.slice(0, 500) : []) {
    const key = JSON.stringify([rule?.provider, rule?.model]);
    if (typeof rule?.provider !== 'string' || !/^[a-z0-9-]{1,100}$/.test(rule.provider) || typeof rule.model !== 'string' || rule.model.length > 200 || rule.model.trim() !== rule.model || typeof rule.enabled !== 'boolean' || (rule.rate !== null && !validInteger(rule.rate, MAX_RATE)) || targets.has(key)) {
      if (validate) invalid();
      continue;
    }
    targets.add(key);
    rules.push({ provider: rule.provider, model: rule.model, enabled: rule.enabled, rate: rule.rate });
  }
  return { mode: input?.mode === 'tokens' ? 'tokens' : 'requests', roles, rules };
}

export function allowanceRate(policy, provider, model) {
  const source = policy.rules.find(rule => rule.provider === provider && rule.model === '');
  const exact = policy.rules.find(rule => rule.provider === provider && rule.model === model);
  if (source?.enabled === false || exact?.enabled === false) {
    throw allowanceError('An administrator has disabled this AI source or model for new requests.', 403, 'PI_MODEL_BLOCKED');
  }
  return exact?.rate ?? source?.rate ?? DEFAULT_RATE;
}

export function estimateAllowanceTokens(records, { feature, provider, model }) {
  const samples = [];
  for (let i = records.length - 1; i >= 0 && samples.length < 40; i--) {
    const record = records[i];
    if (record.feature === feature && record.provider === provider && record.model === model && record.status === 'completed' && validInteger(record.tokens?.totalTokens)) samples.push(record.tokens.totalTokens);
  }
  if (!samples.length) {
    const fallback = feature === 'writer-agent' ? 64_000 : ['summarize', 'slides', 'note', 'research'].includes(feature) ? 32_000 : 24_000;
    return { estimatedTokens: fallback, samples: 0 };
  }
  samples.sort((a, b) => a - b);
  return { estimatedTokens: Math.max(1, tokenCost(samples[Math.ceil(samples.length * 0.9) - 1], 110)), samples: samples.length };
}

export function tokenCost(tokens, rate) {
  const units = (BigInt(tokens) * BigInt(rate) + 99n) / 100n;
  return Math.min(Number.MAX_SAFE_INTEGER, Number(units));
}

export function normalizeAdmission(input) {
  if (!input || !['requests', 'tokens'].includes(input.mode) || !Number.isFinite(Date.parse(input.week)) || !validInteger(input.rate, MAX_RATE) || !validInteger(input.estimatedTokens)) return undefined;
  return { mode: input.mode, week: new Date(input.week).toISOString(), rate: input.rate, estimatedTokens: input.estimatedTokens, started: input.started === true };
}

export function receiptCharge(record) {
  const admission = record.allowance;
  if (validInteger(record.tokens?.totalTokens)) return { basis: 'measured', cost: tokenCost(record.tokens.totalTokens, admission?.rate ?? DEFAULT_RATE) };
  if (admission && (pending(record) || admission.started)) {
    return { basis: pending(record) ? 'reserved' : 'estimated', cost: tokenCost(admission.estimatedTokens, admission.rate) };
  }
  return { basis: admission ? 'released' : 'unavailable', cost: 0 };
}

export function allowanceBalance({ records, groups, accountId, role, policy, week, now }) {
  const budget = policy.roles[role] ?? { requests: 0, regular: 0, grace: 0 };
  const tokens = policy.mode === 'tokens';
  let settled = 0, reserved = 0;
  for (const record of records) {
    if (record.accountId !== accountId || record.action === 'connection-test' || Date.parse(record.createdAt) > now) continue;
    if (record.allowance ? record.allowance.week !== week.startsAt : record.createdAt < week.startsAt || record.createdAt >= week.resetsAt) continue;
    if (!tokens) { settled++; continue; }
    const charge = receiptCharge(record);
    if (charge.basis === 'reserved') reserved += charge.cost;
    else settled += charge.cost;
  }
  for (const group of groups) {
    if (group.accountId === accountId && group.allowance.week === week.startsAt) reserved += group.remaining * (tokens ? tokenCost(group.allowance.estimatedTokens, group.allowance.rate) : 1);
  }
  const used = settled + reserved;
  const regular = tokens ? budget.regular : budget.requests;
  const grace = tokens ? budget.grace : 0;
  return {
    mode: policy.mode, unit: tokens ? 'token cost units' : 'requests', used, settled, reserved,
    limit: regular + grace, remaining: Math.max(0, regular + grace - used),
    regular, regularRemaining: Math.max(0, regular - used), grace,
    graceUsed: Math.min(grace, Math.max(0, used - regular)), graceRemaining: Math.max(0, Math.min(grace, regular + grace - used)),
    overrun: Math.max(0, used - regular - grace),
  };
}
