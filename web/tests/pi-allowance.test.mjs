import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PiUsageStore, runWithTokenUsage } from '../src/pi-usage.mjs';

const account = { accountId: 'admin', role: 'admin' };
const paper = { id: 'paper', title: 'Paper' };
const model = { provider: 'google', model: 'fixture-gemini' };
const job = id => ({ id, action: 'summarize', ...model });
const fixture = (clock) => new PiUsageStore({ data: {}, persist: async () => {} }, { clock });

test('token admissions share one regular and grace balance across concurrent tasks', async () => {
  const usage = fixture();
  assert.equal(usage.overview(account.accountId, account.role).countingPolicy, 'accepted-requests');
  const policy = usage.allowancePolicy();
  policy.mode = 'tokens';
  policy.roles.admin = { requests: 50, regular: 32_000, grace: 32_000 };
  await usage.saveAllowancePolicy(policy);
  const results = await Promise.allSettled(['one', 'two', 'three'].map(id => usage.reserve(job(id), paper, account)));
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'fulfilled', 'rejected']);
  assert.equal(results[2].reason.status, 429);
  assert.equal(usage.overview('admin', 'admin').graceRemaining, 0);
  await usage.update('two', 'cancelled');
  assert.equal(usage.overview('admin', 'admin').graceRemaining, 32_000);
  await runWithTokenUsage(usage, 'one', async () => ({ tokens: { totalTokens: 65_000 } }));
  await usage.update('one', 'completed');
  assert.equal(usage.overview('admin', 'admin').settled, 65_000);
  assert.equal(usage.overview('admin', 'admin').remaining, 0);
  assert.equal(usage.records().length, 2);
});

test('groups keep admission week, rate and model eligibility while releasing unused slots', async () => {
  let now = Date.parse('2026-12-06T15:59:00Z');
  const usage = fixture(() => now);
  const policy = usage.allowancePolicy();
  policy.mode = 'tokens';
  policy.roles.admin.regular = 96_000;
  policy.rules = [{ provider: 'google', model: '', enabled: true, rate: 150 }];
  await usage.saveAllowancePolicy(policy);
  const firstWeek = usage.overview('admin', 'admin').startsAt;
  await usage.reserveGroup('batch', account, { ...model, feature: 'summarize', count: 2 });
  assert.equal(usage.overview('admin', 'admin').reserved, 96_000);
  policy.rules[0].enabled = false;
  await usage.saveAllowancePolicy(policy);
  now += 120_000;
  await assert.rejects(usage.reserve(job('blocked'), paper, account), { status: 403 });
  await usage.reserve(job('admitted'), paper, account, { groupId: 'batch' });
  await runWithTokenUsage(usage, 'admitted', async () => ({}));
  await usage.update('admitted', 'failed');
  await usage.releaseGroup('batch');
  const receipt = usage.history('admin')[0].allowance;
  assert.equal(receipt.week, firstWeek);
  assert.equal(receipt.rate, 150);
  assert.equal(receipt.cost, 48_000);
  assert.equal(receipt.basis, 'estimated');
  assert.equal(usage.overview('admin', 'admin').used, 0);
});

test('startup releases unused reservations and preserves the cost of interrupted provider calls', async () => {
  const assistant = { data: {}, persist: async () => {} };
  const usage = new PiUsageStore(assistant);
  const policy = usage.allowancePolicy();
  policy.mode = 'tokens';
  policy.roles.admin.regular = 200_000;
  policy.rules = [
    { provider: 'google', model: '', enabled: true, rate: 300 },
    { ...model, enabled: true, rate: 125 },
  ];
  await usage.saveAllowancePolicy(policy);
  await usage.reserveGroup('abandoned', account, { ...model, feature: 'summarize', count: 2 });
  await usage.reserve(job('queued'), paper, account);
  await usage.reserve(job('started'), paper, account);
  await usage.update('started', 'running');
  await usage.markCallStarted('started');
  const recovered = new PiUsageStore(assistant);
  await recovered.recover();
  assert.equal(recovered.overview('admin', 'admin').reserved, 0);
  assert.equal(recovered.overview('admin', 'admin').settled, 40_000);
  assert.deepEqual(recovered.history('admin').map(({ status, allowance }) => [status, allowance.basis]), [['interrupted', 'estimated'], ['interrupted', 'released']]);
  assert.equal(recovered.allowancePolicy().mode, 'tokens');
});
