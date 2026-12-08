import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

async function setup() {
  const state = { wait: false, calls: 0, models: [], keys: [] };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-batches-'));
  const app = await createPaperlibServer({
    dataDir: dir,
    pdfDir: path.join(dir, 'pdfs'),
    password: 'batch-admin-password',
    aiConnectionOptions: { catalog: async () => [{ id: 'google', name: 'Google', models: [{ id: 'gemini-3.8-flash', name: 'Gemini Flash' }] }] },
    piOptions: {
      sourceReader: async () => ({ text: 'Research source', source: { kind: 'abstract' } }),
      runner: async ({ signal, config }) => {
        state.calls++;
        state.models.push(config.piConnectionModel().model);
        state.keys.push(config.resolvePiConnection()?.credential.key);
        if (state.wait) await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }));
        return { answer: JSON.stringify({ tldr: 'Summary', method: ['Method'], limitations: ['Limited'] }), ...(state.tokens ? { tokens: { totalTokens: state.tokens } } : {}) };
      },
    },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (url, cookie, method = 'GET', body) => {
    const response = await fetch(origin + url, { method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const payload = await response.json();
    return { status: response.status, data: payload.data, error: payload.error };
  };
  const login = async (username, password) => (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
  const admin = await login('admin', 'batch-admin-password');
  const finish = async (batch, cookie = admin) => {
    for (let i = 0; i < 200 && batch.status === 'running'; i++) { await new Promise((r) => setTimeout(r, 25)); batch = (await call('/api/pi/batches/' + batch.id, cookie)).data; }
    return batch;
  };
  const receipts = () => app.paperAssistant.data.piUsage.records.filter((r) => r.action === 'summarize');
  return { app, call, login, admin, finish, receipts, state, close: () => new Promise((r) => app.server.close(r)) };
}

test('Admin policy and member preview enforce weighted batch allowance and settle measured cost', async () => {
  const t = await setup();
  const endpoint = '/api/admin/pi/allowance';
  const preview = '/api/pi/allowance/preview';
  try {
    const papers = await Promise.all(['First', 'Second', 'Third'].map((title, i) => t.app.store.create({ title, arxiv: `2401.0002${i}` })));
    const { policy } = (await t.call(endpoint, t.admin)).data;
    assert.equal(policy.mode, 'requests');
    await t.app.settingsStore.createAccount({ username: 'allowance-editor', role: 'editor', password: 'allowance-password' });
    const editor = await t.login('allowance-editor', 'allowance-password');
    assert.equal((await t.call(endpoint, editor)).status, 403);
    assert.equal((await t.call(endpoint, editor, 'PATCH', policy)).status, 403);
    policy.mode = 'tokens';
    policy.roles.admin = { requests: 50, regular: 48_000, grace: 48_000 };
    policy.rules = [{ provider: 'openai-codex', model: '', enabled: true, rate: 150 }];
    assert.equal((await t.call(endpoint, t.admin, 'PATCH', policy)).status, 200);
    const planned = (await t.call(preview, t.admin, 'POST', { count: 2 })).data;
    assert.deepEqual([planned.estimate, planned.graceRequired, planned.fits], [96_000, 48_000, true]);
    const refused = await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: papers.map(paper => paper.id) });
    assert.equal(refused.status, 429);
    assert.equal(t.receipts().length, 0);
    t.state.tokens = 8_000;
    const started = await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: papers.slice(0, 2).map(paper => paper.id) });
    assert.equal(started.status, 202);
    policy.rules[0].enabled = false;
    policy.rules[0].rate = 300;
    assert.equal((await t.call(endpoint, t.admin, 'PATCH', policy)).status, 200);
    assert.equal((await t.call(preview, t.admin, 'POST', { count: 1 })).status, 403);
    assert.equal((await t.finish(started.data)).status, 'completed');
    const usage = (await t.call('/api/pi/usage', t.admin)).data;
    assert.deepEqual([usage.settled, usage.reserved, usage.graceRemaining], [24_000, 0, 48_000]);
    assert.deepEqual(usage.records.map(record => [record.allowance.cost, record.allowance.rate, record.allowance.basis]), [[12_000, 150, 'measured'], [12_000, 150, 'measured']]);
  } finally { await t.close(); }
});

test('A batch generates insights only for papers that need them, one at a time', async () => {
  const t = await setup();
  try {
    const a = await t.app.store.create({ title: 'Paper A', authors: 'A', year: '2025', arxiv: '2401.00001' });
    const b = await t.app.store.create({ title: 'Paper B', authors: 'B', year: '2025', arxiv: '2401.00002' });
    const noSource = await t.app.store.create({ title: 'No source', authors: 'C', year: '2025' });
    let batch = await t.finish((await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: [a.id] })).data);
    assert.equal(batch.status, 'completed');
    assert.equal(batch.requestsUsed, 1);

    const plan = (await t.call(`/api/pi/batches/plan?ids=${a.id},${b.id},${noSource.id}`, t.admin)).data;
    assert.deepEqual(plan.needed, [b.id]);
    assert.deepEqual(plan.current, [a.id]);
    assert.deepEqual(plan.ineligible, [noSource.id]);
    batch = await t.finish((await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: [a.id, b.id, noSource.id] })).data);
    assert.equal(batch.status, 'completed');
    assert.equal(batch.requestsUsed, 1, 'only the paper that needed an insight was charged');
    assert.deepEqual(batch.items.map((i) => i.status), ['skipped', 'done', 'skipped']);
    assert.match(batch.items[0].reason, /current/);
    assert.match(batch.items[2].reason, /PDF or supported online source/);
    assert.equal(t.receipts().length, 2);

    const allCurrent = await t.finish((await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: [a.id, b.id] })).data);
    assert.equal(allCurrent.status, 'completed');
    assert.equal(allCurrent.requestsUsed, 0, 'a batch of current insights spends nothing');
    assert.equal(t.receipts().length, 2);

    assert.equal((await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: [] })).status, 400);
    assert.equal((await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: Array.from({ length: 13 }, () => a.id) })).status, 400);
  } finally {
    await t.close();
  }
});

test('Batches check the budget first, run one at a time and stop cleanly when cancelled', async () => {
  const t = await setup();
  try {
    const papers = [];
    for (let i = 0; i < 3; i++) papers.push(await t.app.store.create({ title: 'Paper ' + i, authors: 'A', year: '2025', arxiv: `2401.0001${i}` }));
    await t.app.settingsStore.createAccount({ username: 'editor-one', role: 'editor', password: 'editor-one-password' });
    t.app.settingsStore.data.piInsightsShared = true;
    const editor = await t.login('editor-one', 'editor-one-password');
    const account = t.app.settingsStore.accountByUsername('editor-one');
    for (let i = 0; i < 3; i++) await t.app.piService.usage.reserve({ id: 'x' + i, action: 'summarize' }, { id: 'x', title: 'Earlier' }, { accountId: account.id, role: 'editor' });
    const refused = await t.call('/api/pi/batches', editor, 'POST', { paperIds: papers.map((p) => p.id) });
    assert.equal(refused.status, 429);
    assert.match(refused.error.message, /needs 3 requests; you have 2 left/);
    assert.equal((await t.call('/api/pi/batches', editor, 'POST', { paperIds: [papers[0].id], modelChoice: 'luna' })).status, 403);

    t.state.wait = true;
    const running = (await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: papers.map((p) => p.id) })).data;
    assert.equal((await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: [papers[0].id] })).status, 409, 'one batch at a time');
    for (let i = 0; i < 100 && t.state.calls === 0; i++) await new Promise((r) => setTimeout(r, 20));
    const cancelled = await t.finish((await t.call('/api/pi/batches/' + running.id, t.admin, 'DELETE')).data);
    assert.equal(cancelled.status, 'cancelled');
    assert.deepEqual(cancelled.items.map((i) => i.status), ['cancelled', 'cancelled', 'cancelled']);
    assert.equal(t.state.calls, 1, 'papers after the cancelled one were never started');
    const adminReceipts = t.receipts().filter((r) => r.accountId === 'admin');
    assert.equal(adminReceipts.length, 1);
    for (let i = 0; i < 50 && adminReceipts[0].status !== 'cancelled'; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(t.receipts().filter((r) => r.accountId === 'admin')[0].status, 'cancelled');
    assert.equal((await t.call('/api/pi/batches/' + running.id, editor)).status, 404, 'batches are private');
  } finally {
    await t.close();
  }
});

test('Missing-only batches preserve outdated insights and apply the selected model to each new paper', async () => {
  const t = await setup();
  try {
    const papers = [];
    for (let i = 0; i < 3; i++) papers.push(await t.app.store.create({ title: `Model batch paper ${i}`, arxiv: `2401.0002${i}` }));
    const [outdated, ...missing] = papers;
    await t.finish((await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: [outdated.id] })).data);
    await t.app.store.update(outdated.id, { title: 'Updated title' });
    await t.app.aiConnection.update({ mode: 'credential', provider: 'google', apiKey: 'fixture-batch-google-key' });
    const ids = papers.map(paper => paper.id);
    const plan = (await t.call(`/api/pi/batches/plan?ids=${ids.join(',')}`, t.admin)).data;
    assert.deepEqual(plan.outdated, [outdated.id]);
    assert.deepEqual(plan.needed, ids);
    const { data: started } = await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: ids, onlyMissing: true, modelChoice: 'gemini-flash' });
    await t.app.aiConnection.update({ mode: 'credential', provider: 'google', apiKey: 'fixture-replacement-google-key' });
    const batch = await t.finish(started);
    assert.equal(batch.provider, 'google');
    assert.equal(batch.model, 'gemini-3.8-flash');
    assert.equal(batch.requestsUsed, 2);
    assert.deepEqual(batch.items.map(item => item.status), ['skipped', 'done', 'done']);
    assert.match(batch.items[0].reason, /already has saved insights/);
    assert.deepEqual(t.state.models.slice(1), ['gemini-3.8-flash', 'gemini-3.8-flash']);
    assert.deepEqual(t.state.keys.slice(1), ['fixture-batch-google-key', 'fixture-batch-google-key']);
    assert.deepEqual(t.receipts().slice(-2).map(record => record.paperId), missing.map(paper => paper.id));
    assert.doesNotMatch(JSON.stringify(batch), /fixture-batch-google-key/);
    const refreshed = await t.finish((await t.call('/api/pi/batches', t.admin, 'POST', { paperIds: ids, onlyMissing: false })).data);
    assert.equal(refreshed.requestsUsed, 1);
    assert.deepEqual(refreshed.items.map(item => item.status), ['done', 'skipped', 'skipped']);
  } finally {
    await t.close();
  }
});
