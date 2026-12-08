import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createPaperlibServer } from '../src/server.mjs';
import { LibraryStore } from '../src/store.mjs';

test('Awaited shutdown drains pending library and agent activity writes before returning', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-shutdown-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const app = await createPaperlibServer({ dataDir: dir, password: 'shutdown-test-password' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const token = await app.agentTokens.create({ accountId: 'admin', role: 'admin' }, { name: 'test', scopes: ['library:read'] }, 'fixture');
  await app.agentTokens.record({ tokenId: token.record.id, accountId: 'admin', route: '/test', status: 200 });
  const pending = app.store.create({ title: 'Saved while closing' });
  const closing = app.close(); assert.equal(app.close(), closing);
  await closing;
  const paper = await pending;
  const reopened = new LibraryStore(app.config); await reopened.initialize();
  assert.equal(reopened.get(paper.id).title, 'Saved while closing');
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'agent-tokens.json'))).activity.length, 1);
});

test('Standalone SIGTERM exits cleanly and acknowledged data survives restart', { timeout: 15000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-signal-'));
  const child = spawn(process.execPath, [new URL('../src/server.mjs', import.meta.url).pathname], { env: { ...process.env, PAPERLIB_DATA_DIR: dir, PAPERLIB_PAPERS_DIR: path.join(dir, 'pdfs'), PAPERLIB_PASSWORD: 'signal-test-password', PAPERLIB_PORT: '0', PAPERLIB_HOST: '127.0.0.1', PAPERLIB_PUBLIC_ORIGIN: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await fs.rm(dir, { recursive: true, force: true }); });
  let output = '';
  const origin = await new Promise((resolve, reject) => {
    child.once('error', reject); child.once('exit', () => reject(new Error('Server exited during startup: ' + output)));
    child.stdout.on('data', chunk => { output += chunk; const match = /http:\/\/127\.0\.0\.1:\d+/.exec(output); if (match) resolve(match[0]); });
    child.stderr.on('data', chunk => { output += chunk; });
  });
  const login = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'signal-test-password' }) });
  const response = await fetch(origin + '/api/papers', { method: 'POST', headers: { Origin: origin, Cookie: login.headers.get('set-cookie').split(';')[0], 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Acknowledged before shutdown' }) });
  assert.equal(response.status, 201); const paper = (await response.json()).data;
  const exited = once(child, 'exit'); child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null]);
  const store = new LibraryStore({ databaseFile: path.join(dir, 'library.json'), pdfDir: path.join(dir, 'pdfs') }); await store.initialize();
  assert.equal(store.get(paper.id).title, paper.title);
});
