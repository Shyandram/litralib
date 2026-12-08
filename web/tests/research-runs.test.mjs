import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { runFixture } from './fixtures/research-analysis.mjs';

async function setup() {
  const options = { needs: true, passage: null, onPlan: null, wait: false };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-runs-'));
  const app = await createPaperlibServer({
    dataDir: dir,
    pdfDir: path.join(dir, 'pdfs'),
    password: 'runs-admin-password',
    piOptions: { runner: async ({ prompt, signal }) => {
      if (options.wait) await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }));
      if (prompt.startsWith('RESEARCH RUN · PLAN.') && options.onPlan) await options.onPlan();
      return { answer: JSON.stringify(runFixture(prompt, options)) };
    } },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (url, cookie, method = 'GET', body) => {
    const response = await fetch(origin + url, { method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: (await response.json()).data, error: null };
  };
  const login = async (username, password) => (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
  const admin = await login('admin', 'runs-admin-password');
  const question = crypto.randomUUID();
  const createMap = async (extra = {}) => (await call('/api/research/workspaces', admin, 'POST', { question: 'Cooling', subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: question, type: 'question', label: 'Why is cooling lower at dry sites?', details: '', interpretation: '', origin: 'user' }], edges: [] }, ...extra })).data;
  const finish = async (run) => {
    for (let i = 0; i < 100 && ['queued', 'running'].includes(run.status); i++) { await new Promise((r) => setTimeout(r, 20)); run = (await call('/api/research/runs/' + run.id, admin)).data; }
    return run;
  };
  const records = () => app.paperAssistant.data.piUsage.records.filter((r) => String(r.paperTitle).startsWith('Research run'));
  return { app, origin, call, login, admin, question, createMap, finish, records, options, close: () => new Promise((r) => app.server.close(r)) };
}

test('A research run plans, searches the library, assesses passages and proposes them for review', async () => {
  const t = await setup();
  try {
    const paper = await t.app.store.create({ title: 'Cooling field study', abstract: 'Cooling was lower at one dry site because water was scarce.' });
    const map = await t.createMap();
    assert.deepEqual((await t.call('/api/research/runs', t.admin)).data.budget, 2);
    const started = await t.call('/api/research/runs', t.admin, 'POST', { workspaceId: map.id, revision: map.revision, anchorId: t.question, brief: 'Two field seasons.' });
    assert.equal(started.status, 202);
    const run = await t.finish(started.data);
    assert.equal(run.status, 'completed', JSON.stringify(run));
    assert.equal(run.requestsUsed, 2);
    assert.deepEqual(run.steps.map((s) => [s.id, s.status]), [['plan', 'done'], ['retrieve', 'done'], ['assess', 'done'], ['propose', 'done']]);
    assert.deepEqual(t.records().map((r) => r.paperTitle), ['Research run · plan', 'Research run · assess']);
    const set = (await t.call('/api/research/proposals/' + run.proposalSetId, t.admin)).data;
    assert.equal(set.source.kind, 'pi-run');
    assert.equal(set.state, 'current');
    const items = set.report.recommendations;
    const evidence = items.find((i) => i.type === 'add_evidence');
    assert.equal(evidence.proposal.paperId, paper.id);
    assert.equal(evidence.proposal.quote, 'Cooling was lower at one dry site because water was scarce.', 'quotes come from the source');
    assert.equal(evidence.proposal.connectTo, 'new:water');
    const answer = items.find((i) => i.proposal.type === 'answer');
    assert.match(answer.proposal.details, /^Draft from a Pi research run; check every cited passage\./);
    assert.match(answer.proposal.details, /\(library: Cooling field study\)/);
    assert.match(set.report.summary, /Pi checked \d+ passages? from your library and proposes 1 as evidence\./);
    assert.ok(set.report.limitations.some((l) => /only from this library/.test(l)));
    await t.app.settingsStore.createAccount({ username: 'other-runner', role: 'user-pro', password: 'other-runner-password' });
    const other = await t.login('other-runner', 'other-runner-password');
    assert.equal((await t.call('/api/research/runs/' + run.id, other)).status, 404);
  } finally {
    await t.close();
  }
});

test('Research runs charge only the requests they make and refuse what they cannot finish', async () => {
  const t = await setup();
  try {
    await t.app.store.create({ title: 'Cooling field study', abstract: 'Cooling was lower at one dry site because water was scarce.' });
    let map = await t.createMap();
    t.options.needs = false;
    let run = await t.finish((await t.call('/api/research/runs', t.admin, 'POST', { workspaceId: map.id, revision: map.revision })).data);
    assert.equal(run.status, 'completed');
    assert.equal(run.requestsUsed, 1, 'no evidence needs: the assess step is skipped and not charged');
    assert.equal(run.steps.find((s) => s.id === 'assess').status, 'skipped');
    assert.match((await t.call('/api/research/proposals/' + run.proposalSetId, t.admin)).data.report.summary, /found no matching passages/);

    t.options.needs = true;
    t.options.passage = 'P99';
    run = await t.finish((await t.call('/api/research/runs', t.admin, 'POST', { workspaceId: map.id, revision: map.revision })).data);
    assert.equal(run.status, 'failed');
    assert.match(run.error, /reference outside this run/);
    assert.equal(run.proposalSetId, undefined);
    assert.equal(t.records().length, 3, 'failed requests stay counted');

    t.options.passage = null;
    t.options.wait = true;
    const before = t.records().length;
    const waiting = (await t.call('/api/research/runs', t.admin, 'POST', { workspaceId: map.id, revision: map.revision })).data;
    for (let i = 0; i < 50 && t.records().length === before; i++) await new Promise((r) => setTimeout(r, 20));
    const cancelled = await t.finish((await t.call('/api/research/runs/' + waiting.id, t.admin, 'DELETE')).data);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(t.records().length, before + 1, 'cancelling during the plan step charges exactly that one request');
    assert.equal(t.records().at(-1).status, 'cancelled');
    assert.equal(cancelled.proposalSetId, undefined);
    t.options.wait = false;

    await t.app.settingsStore.createAccount({ username: 'thrifty', role: 'user-pro', password: 'thrifty-password' });
    t.app.settingsStore.data.piInsightsShared = true;
    const thrifty = await t.login('thrifty', 'thrifty-password');
    const account = t.app.settingsStore.accountByUsername('thrifty');
    for (let i = 0; i < 9; i++) await t.app.piService.usage.reserve({ id: crypto.randomUUID(), action: 'ask' }, { id: 'x', title: 'Earlier question' }, { accountId: account.id, role: 'user-pro' });
    const own = (await t.call('/api/research/workspaces', thrifty, 'POST', { question: 'Q', subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Q', details: '', interpretation: '', origin: 'user' }], edges: [] } })).data;
    const refused = await t.call('/api/research/runs', thrifty, 'POST', { workspaceId: own.id, revision: own.revision });
    assert.equal(refused.status, 429);
  } finally {
    await t.close();
  }
});

test('Research runs skip passages already kept and go stale if the map changes meanwhile', async () => {
  const t = await setup();
  try {
    const kept = await t.app.store.create({ title: 'Kept study', abstract: 'Cooling was lower at a dry site in an earlier survey.' });
    const fresh = await t.app.store.create({ title: 'New study', abstract: 'Cooling was lower at dry sites where soil water was scarce.' });
    const context = (await t.call('/api/research/evidence?ids=' + kept.id, t.admin)).data.papers[0];
    let map = await t.createMap({ paperIds: [kept.id], findings: [{ id: crypto.randomUUID(), subquestionId: '', position: 'context', note: '', evidence: { paperId: kept.id, field: 'abstract', index: 0, version: context.versions.abstract } }] });
    t.options.onPlan = async () => {
      const current = (await t.call('/api/research/workspaces/' + map.id, t.admin)).data;
      current.canvas.nodes[0].label = 'Edited while the run was planning';
      await t.call('/api/research/workspaces/' + map.id, t.admin, 'PATCH', current);
    };
    const run = await t.finish((await t.call('/api/research/runs', t.admin, 'POST', { workspaceId: map.id, revision: map.revision })).data);
    assert.equal(run.status, 'completed');
    const set = (await t.call('/api/research/proposals/' + run.proposalSetId, t.admin)).data;
    const proposed = set.report.recommendations.filter((i) => i.type === 'add_evidence').map((i) => i.proposal.paperId);
    assert.ok(proposed.includes(fresh.id));
    assert.equal(proposed.includes(kept.id), false, 'a passage already on the map is not proposed again');
    assert.equal(set.state, 'stale', 'a map edited during the run makes the result out of date');
  } finally {
    await t.close();
  }
});

test('A research run always delivers what it charges for, and its answer cites only proposed passages', async () => {
  const t = await setup();
  try {
    for (let i = 0; i < 3; i++) await t.app.store.create({ title: 'Cooling field study ' + i, abstract: `Cooling was lower at dry site ${i} because water was scarce.` });
    const map = await t.createMap();
    const start = () => t.call('/api/research/runs', t.admin, 'POST', { workspaceId: map.id, revision: map.revision, anchorId: t.question });

    t.options.planItems = 18;
    let run = await t.finish((await start()).data);
    assert.equal(run.status, 'completed', 'an oversized plan is trimmed instead of losing both requests: ' + run.error);
    t.options.planItems = 1;

    t.options.answer = 'Support [P1] and [P2] and [P99] (library: Fake 2021).';
    t.options.passage = 'P1';
    run = await t.finish((await start()).data);
    const set = (await t.call('/api/research/proposals/' + run.proposalSetId, t.admin)).data;
    const details = set.report.recommendations.find((i) => i.proposal.type === 'answer').proposal.details;
    const proposedTitles = set.report.recommendations.filter((i) => i.type === 'add_evidence').map((i) => i.proposal.paperTitle);
    assert.equal((details.match(/\(library: /g) || []).length, new Set(proposedTitles).size, 'only proposed passages become citations');
    assert.doesNotMatch(details, /\[P\d+\]/, 'no raw passage ids remain');
    assert.doesNotMatch(details, /library: Fake 2021/, 'free text cannot imitate a verified citation');
    t.options.answer = null;
    t.options.passage = null;

    // Both calls are reserved before the run starts, so another request cannot take its second slot.
    await t.app.settingsStore.createAccount({ username: 'tight', role: 'user-pro', password: 'tight-password' });
    t.app.settingsStore.data.piInsightsShared = true;
    const tight = await t.login('tight', 'tight-password');
    const account = t.app.settingsStore.accountByUsername('tight');
    for (let i = 0; i < 8; i++) await t.app.piService.usage.reserve({ id: crypto.randomUUID(), action: 'ask' }, { id: 'x', title: 'Earlier question' }, { accountId: account.id, role: 'user-pro' });
    const own = (await t.call('/api/research/workspaces', tight, 'POST', { question: 'Q', subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Why is cooling lower at dry sites?', details: '', interpretation: '', origin: 'user' }], edges: [] } })).data;
    t.options.onPlan = () => assert.rejects(t.app.piService.usage.reserve({ id: crypto.randomUUID(), action: 'ask' }, { id: 'x', title: 'Parallel question' }, { accountId: account.id, role: 'user-pro' }), { status: 429 });
    let squeezed = (await t.call('/api/research/runs', tight, 'POST', { workspaceId: own.id, revision: own.revision })).data;
    for (let i = 0; i < 100 && ['queued', 'running'].includes(squeezed.status); i++) { await new Promise((r) => setTimeout(r, 20)); squeezed = (await t.call('/api/research/runs/' + squeezed.id, tight)).data; }
    t.options.onPlan = null;
    assert.equal(squeezed.status, 'completed', squeezed.error);
    assert.equal(squeezed.requestsUsed, 2);
    assert.equal(squeezed.steps.find((s) => s.id === 'assess').status, 'done');
    assert.ok(squeezed.proposalSetId);

    // A full inbox refuses the run before anything is charged.
    const before = t.records().length;
    const signature = t.app.proposals.get('admin', run.proposalSetId).signature;
    while (t.app.proposals.canCreate('admin')) await t.app.proposals.create({ accountId: 'admin', workspaceId: map.id, signature, source: { kind: 'agent', name: 'Filler' }, report: { summary: 's', strengths: [], concerns: [], limitations: [], recommendations: [{ id: crypto.randomUUID(), type: 'add_node', proposal: { type: 'note', label: 'n' } }] } });
    const refused = await start();
    assert.equal(refused.status, 409);
    assert.equal(t.records().length, before, 'nothing is charged when the inbox is full');
  } finally {
    await t.close();
  }
});

test('Trimmed plans and crafted answers cannot defeat the run guarantees', async () => {
  const t = await setup();
  try {
    await t.app.store.create({ title: 'Cooling field study', abstract: 'Cooling was lower at one dry site because water was scarce.' });
    await t.app.store.create({ title: 'Second field study', abstract: 'Dry sites cooled less where water was scarce.' });
    const map = await t.createMap();
    const start = () => t.call('/api/research/runs', t.admin, 'POST', { workspaceId: map.id, revision: map.revision, anchorId: t.question });
    t.options.planItems = 12;
    t.options.lateNeed = true;
    let run = await t.finish((await start()).data);
    assert.equal(run.status, 'completed', 'an evidence question pointing at a trimmed step is dropped, not fatal: ' + run.error);
    t.options.planItems = 1;
    t.options.lateNeed = false;

    t.options.passage = 'P1';
    t.options.answer = 'Claim (library[P9]: Fake Paper) and (LIBRARY :Other) and real [P1].';
    run = await t.finish((await start()).data);
    const set = (await t.call('/api/research/proposals/' + run.proposalSetId, t.admin)).data;
    const details = set.report.recommendations.find((i) => i.proposal.type === 'answer').proposal.details;
    assert.doesNotMatch(details, /\(\s*library\s*:\s*(Fake|Other)/i, 'removing a marker cannot assemble a forged citation');
    assert.match(details, /\(library: (Cooling|Second) field study\)/);
  } finally {
    await t.close();
  }
});
