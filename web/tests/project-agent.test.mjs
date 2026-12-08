import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPaperlibServer } from '../src/server.mjs';

test('Project agent proposals wait for a selective apply and reject unauthorized, fabricated and stale choices', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-project-agent-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const password = 'project-agent-fixture';
  const prompts = [];
  const app = await createPaperlibServer({
    dataDir: directory, password, piOptions: {
      runner: async ({ prompt }) => {
        prompts.push(prompt);
        return { answer: JSON.stringify({
          branches: [{ title: 'First branch', question: 'Which methods?', query: 'optical microscopy' }, { title: 'Second branch', parent: 'B1' }],
          candidates: [{ paper: 'P1', branch: 'B1', reason: 'The abstract describes microscopy.' }, { paper: 'P99', branch: 'B1', reason: 'Invented' }],
          labels: [{ paper: 'P1', branch: '', kind: 'method', name: 'Microscopy', reason: 'From abstract' }, { paper: 'P1', branch: '', kind: 'invented', name: 'Rejected' }],
        }) };
      },
    },
  });
  t.after(() => app.close());
  await app.settingsStore.setPiInsightsShared(true);
  for (const [username, role] of [['other', 'user-pro'], ['reader', 'user']]) await app.settingsStore.createAccount({ username, role, password });
  await app.store.create({ title: 'Optical microscopy', abstract: 'Controlled microscopy is used.', note: 'Private lab record' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (route, { method = 'GET', body, cookie } = {}) => fetch(origin + route, {
    method, headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  async function login(username) {
    const response = await request('/api/session', { method: 'POST', body: { username, password } });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  const owner = await login('admin'), other = await login('other'), reader = await login('reader');
  async function call(url, { cookie = owner, ...options } = {}, status = 200) {
    const response = await request(url, { cookie, ...options });
    assert.equal(response.status, status, await response.clone().text());
    return (await response.json()).data;
  }
  async function completed(job) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const result = await call('/api/projects/agent/' + job.id);
      if (!['queued', 'running'].includes(result.status)) return result;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('The project agent did not finish');
  }
  const start = { mode: 'new-project', title: 'Optics', question: 'Optical microscopy', useLibrary: true };
  await call('/api/projects/agent', { cookie: reader, method: 'POST', body: start }, 403);
  const job = await call('/api/projects/agent', { method: 'POST', body: start }, 202);
  const draft = await completed(job);
  assert.equal(draft.status, 'completed');
  assert.equal(draft.sources[0].level, 'abstract');
  assert.equal(draft.draft.candidates.length, 1);
  assert.equal(draft.draft.labels.length, 1);
  assert.doesNotMatch(prompts.join('\n'), /Private lab record/);
  assert.equal(app.projects.snapshot().projects.length, 0);
  assert.equal((await call('/api/projects/agent?drafts=1'))[0].id, job.id);
  assert.deepEqual(await call('/api/projects/agent?drafts=1', { cookie: other }), []);
  await call('/api/projects/agent/' + job.id, { cookie: other }, 404);
  const apply = '/api/projects/agent/' + job.id + '/apply';
  await call(apply, { method: 'POST', body: { branches: ['B2'] } }, 400);
  const applied = await call(apply, { method: 'POST', body: { branches: ['B1'], candidates: ['C1'] } });
  assert.equal(applied.project.topics.length, 2);
  assert.equal(applied.project.topics[1].query, 'optical microscopy');
  assert.equal(applied.accepted.labels, 0);
  await call(apply, { method: 'POST', body: { branches: ['B1'] } }, 409);
  const { project } = applied;
  const branch = project.topics[1];
  const topic = `/api/projects/${project.id}/topics/${branch.id}`;
  const saved = (await call(topic + '/papers')).results[0];
  assert.equal(saved.assignments[0].reason, 'The abstract describes microscopy.');
  const finished = await completed(await call(topic + '/agent', { method: 'POST', body: { mode: 'labels', paperIds: [saved.id] } }, 202));
  assert.equal(finished.status, 'completed');
  assert.equal(finished.draft.branches.length, 0);
  assert.equal(finished.draft.labels.length, 1);
  await call(topic, { method: 'PATCH', body: { question: 'A refined question' } });
  await call('/api/projects/agent/' + finished.id + '/apply', { method: 'POST', body: { labels: ['L1'] } }, 409);
  const updated = await completed(await call(topic + '/agent', { method: 'POST', body: { mode: 'labels', paperIds: [saved.id] } }, 202));
  await call('/api/projects/agent/' + updated.id + '/apply', { method: 'POST', body: { labels: ['L1'] } });
  const final = (await call(topic + '/papers')).results[0];
  assert.deepEqual(final.assignments[0].labels, [{ kind: 'method', name: 'Microscopy' }]);
  assert.equal(final.assignments[0].agentProvenance[0].level, 'abstract');
});
