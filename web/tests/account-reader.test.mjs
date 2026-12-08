import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { createSystemBackup, restoreSystemBackup, prepareSystemRestore } from '../src/system-backup.mjs';
const documentId = 'a'.repeat(64);
const mark = () => ({ id: crypto.randomUUID(), kind: 'highlight', page: 1, color: 'blue', quote: 'Quantum photonics improves resonator lifetime.', comment: 'Private reading note', rects: [{ x: .1, y: .2, width: .3, height: .03 }], createdAt: 100, updatedAt: 100 });
async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-account-reader-'));
  const app = await createPaperlibServer({ dataDir: dir, password: 'account-reader-password' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await app.accountReader.queue; await fs.rm(dir, { recursive: true, force: true }); });
  const login = async username => {
    const response = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'account-reader-password' }) });
    assert.equal(response.status, 200);
    return { cookie: response.headers.get('set-cookie').split(';')[0], identity: (await response.json()).data.identity };
  };
  const call = (session, route, method = 'GET', body, extra = {}) => fetch(origin + route, { method, redirect: 'manual', headers: { Cookie: session?.cookie || '', Origin: origin, 'X-LitraLib-Reader-Account': session?.identity.accountId || '', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { app, origin, login, call, dir };
}

test('Built-in reader serves shared assets and uses Web accounts, never bearer keys, to isolate annotations and evidence', async t => {
  const { app, login, call } = await setup(t);
  for (const role of ['user', 'visitor']) await app.settingsStore.createAccount({ username: role, role, password: 'account-reader-password' });
  const admin = await login('admin'), user = await login('user'), visitor = await login('visitor');
  assert.equal((await call(null, '/reader/')).status, 303);
  assert.equal((await call(visitor, '/reader/')).status, 403);
  for (const route of ['/reader/', '/reader/app.mjs', '/reader/runtime.mjs', '/reader/vendor/pdf.min.mjs', '/reader/shared/evidence-review.js']) assert.equal((await call(user, route)).status, 200, route);
  const route = '/api/reader/annotations/' + documentId, annotation = mark();
  assert.equal((await call(null, route)).status, 401);
  assert.equal((await call(visitor, route)).status, 403);
  assert.equal((await call(user, route, 'GET', undefined, { 'X-LitraLib-Reader-Account': 'admin' })).status, 401);
  assert.equal((await call(admin, route, 'PUT', { revision: 0, annotations: [annotation] })).status, 200);
  assert.deepEqual((await (await call(user, route, 'GET', undefined, { Authorization: 'Bearer ' + crypto.randomBytes(32).toString('base64url') })).json()).annotations, []);
  assert.equal((await call(admin, route, 'PUT', { revision: 0, annotations: [] })).status, 409);
  assert.equal((await call(admin, route, 'PUT', { revision: 1, annotations: [], pdf: '%PDF-fake' })).status, 400);
  assert.equal((await call(admin, route, 'PUT', { revision: 1, annotations: [] }, { Origin: 'https://evil.example' })).status, 403);
  const created = await call(admin, '/api/reader/research/workspaces', 'POST', { question: 'What improves resonator lifetime?' });
  assert.equal(created.status, 201); let question = await created.json();
  const capture = await call(admin, `/api/reader/research/workspaces/${question.id}/evidence`, 'POST', { revision: question.revision, documentId, annotationId: annotation.id, annotationUpdatedAt: annotation.updatedAt, title: 'Local PDF', concepts: ['photonics'] });
  assert.equal(capture.status, 200); question = await capture.json();
  assert.equal(question.findings[0].source.quote, annotation.quote);
  assert.equal((await call(user, '/api/reader/research/workspaces/' + question.id)).status, 404);
  assert.equal((await call(admin, '/api/reader/research/retrieve', 'POST', { workspaceId: question.id })).status, 200);
  assert.equal((await call(admin, '/api/reader/activity', 'PUT')).status, 200);
  assert.equal((await fs.readdir(app.config.pdfDir)).length, 0, 'Only metadata has reached the server');
  assert.equal(app.piService.usage.records().length, 0);
});

test('Version 2 backup restores maps, watches, inboxes and account-reader notes/research on a fresh instance', async t => {
  const source = await setup(t), target = await setup(t);
  const admin = await source.login('admin'), annotation = mark();
  await source.call(admin, '/api/reader/annotations/' + documentId, 'PUT', { revision: 0, annotations: [annotation] });
  const question = await (await source.call(admin, '/api/reader/research/workspaces', 'POST', { question: 'Preserve local evidence' })).json();
  await source.call(admin, `/api/reader/research/workspaces/${question.id}/evidence`, 'POST', { revision: 1, documentId, annotationId: annotation.id, annotationUpdatedAt: annotation.updatedAt, title: 'Local PDF' });
  const map = await source.app.research.save(null, { question: 'Preserve map', paperIds: [], subquestions: [], findings: [], answer: '', nextSteps: '' }, admin.identity);
  await source.app.watches.set('admin', map.id, true);
  const proposal = await source.app.proposals.create({ accountId: 'admin', workspaceId: map.id, signature: 'fixture', source: { kind: 'pi-run', name: 'Pi' }, report: { summary: 'Keep this proposal', strengths: [], concerns: [], limitations: [], recommendations: [{ id: 'rec-1', type: 'add_node', reason: 'Evaluate this', caveat: '', nodeIds: [], evidenceIds: [], proposal: { type: 'claim', label: 'A claim', details: '' } }] } });
  const backupResponse = await source.call(admin, '/api/admin/backup'); assert.equal(backupResponse.status, 200);
  const backup = await backupResponse.json(); assert.equal(backup.version, 2);
  assert.ok(backup.manifest.excluded.length); assert.equal(backup.payload.library.pendingFileDeletes, undefined);
  const targetAdmin = await target.login('admin');
  const response = await target.call(targetAdmin, '/api/admin/restore', 'POST', { confirm: 'RESTORE ALL DATA', backup });
  assert.equal(response.status, 200);
  const restored = await target.login('admin');
  assert.equal(target.app.watches.isWatching('admin', map.id), true);
  assert.equal(target.app.proposals.get('admin', proposal.id).report.summary, 'Keep this proposal');
  assert.deepEqual((await (await target.call(restored, '/api/reader/annotations/' + documentId)).json()).annotations, [annotation]);
  const restoredQuestion = await (await target.call(restored, '/api/reader/research/workspaces/' + question.id)).json();
  assert.equal(restoredQuestion.findings[0].state, 'current');
  assert.equal((await target.call(restored, '/api/papers', 'POST', { title: 'After restore' })).status, 201, 'Maintenance must release after restore');
  const reopened = await createPaperlibServer({ dataDir: target.dir, password: 'account-reader-password' });
  assert.deepEqual(await reopened.accountReader.snapshot(), backup.payload.accountReader);
  const legacy = structuredClone(backup); legacy.version = 1; delete legacy.payload.researchState; delete legacy.payload.accountReader;
  legacy.checksum.value = crypto.createHash('sha256').update(JSON.stringify(legacy.payload)).digest('hex');
  await restoreSystemBackup(legacy, target.app);
  assert.deepEqual(target.app.watches.all(), []); assert.deepEqual(target.app.proposals.list('admin'), []);
  assert.deepEqual((await target.app.accountReader.snapshot()).accounts, {});
});

test('Reader restore rejects unknown owners, paths, malformed records and missing version 2 sections before mutation', async t => {
  const { app } = await setup(t), backup = await createSystemBackup(app);
  for (const change of [b => { delete b.payload.accountReader; }, b => { b.payload.accountReader.accounts.attacker = { documents: {}, workspaces: [] }; }, b => { b.payload.accountReader.accounts.admin = { documents: { '../escape': { revision: 0, annotations: [] } }, workspaces: [] }; }]) {
    const altered = structuredClone(backup); change(altered); altered.checksum.value = crypto.createHash('sha256').update(JSON.stringify(altered.payload)).digest('hex');
    assert.throws(() => prepareSystemRestore(altered, app));
  }
  assert.deepEqual(await app.accountReader.snapshot(), { version: 1, accounts: {} });
});
