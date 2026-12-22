// Who may read the magazine: members get published issues, managers also drafts and old revisions, nobody else anything.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPaperlibServer } from '../src/server.mjs';
import { nextPathFromHash } from '../public/paper-interface-link.js';
import { FIGURE_JPEG, FIGURE_SHA, makeIndex, makeIssue } from './fixtures/magazine-issue.mjs';

test('magazine routes', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-magazine-api-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'magazine-admin-password' });
  try {
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const call = async (route, { cookie = '', method = 'GET', body } = {}) => {
      const response = await fetch(origin + route, { method, redirect: 'manual', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const json = (response.headers.get('content-type') || '').includes('json');
      return { status: response.status, headers: response.headers, data: json ? await response.json() : Buffer.from(await response.arrayBuffer()) };
    };
    const login = async (username, password) => (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
    const ids = {}, cookies = { admin: await login('admin', 'magazine-admin-password') };
    for (const [name, role] of [['mei', 'user'], ['jun', 'user'], ['pro', 'editor-pro'], ['edda', 'editor'], ['guest', 'visitor']]) {
      ids[name] = (await app.settingsStore.createAccount({ username: name, displayName: name, role, password: 'magazine-member-password' })).id;
      cookies[name] = await login(name, 'magazine-member-password');
    }
    const as = (name, route, more = {}) => call(route, { cookie: cookies[name], ...more });
    const paper = await app.store.create({ title: 'Lantern: Paired Night Capture', abstract: 'An invented paper.', arxiv: '2611.00001' });
    const figures = new Map([[FIGURE_SHA, FIGURE_JPEG]]);
    await app.magazine.saveDraft(makeIssue(), makeIndex(), figures);

    await t.test('a draft looks to a member as if it did not exist', async () => {
      const unknown = await as('mei', '/api/magazine/2031-01');
      assert.equal(unknown.status, 404);
      for (const route of ['/api/magazine/2026-12', '/api/magazine/2026-12?draft=1', '/api/magazine/2026-12/index?draft=1', `/api/magazine/2026-12/figures/${FIGURE_SHA}.jpg`]) {
        for (const name of ['mei', 'edda']) {
          const answer = await as(name, route);
          assert.equal(answer.status, 404, `${name} ${route}`);
          assert.deepEqual(answer.data.error, unknown.data.error);
        }
      }
      const list = (await as('mei', '/api/magazine')).data.data;
      assert.deepEqual({ issues: list.issues, drafts: list.drafts, canManage: list.canManage }, { issues: [], drafts: [], canManage: false });
      for (const name of ['admin', 'pro']) {
        assert.equal((await as(name, '/api/magazine')).data.data.drafts.length, 1);
        assert.equal((await as(name, '/api/magazine/2026-12?draft=1')).data.data.issue.revision, 0);
        assert.deepEqual((await as(name, `/api/magazine/2026-12/figures/${FIGURE_SHA}.jpg`)).data, FIGURE_JPEG);
      }
    });

    await app.magazine.publish('2026-12', { approvedBy: 'Editor' });
    const second = makeIssue({ figures: {} });
    const feature = second.sections.find((item) => item.id === 'restoration-feature');
    feature.blocks = feature.blocks.filter((item) => item.id !== 'res-figure');
    await app.magazine.saveDraft(second, makeIndex(), new Map());

    await t.test('members read the published issue with its figures, index and library links', async () => {
      const { issue, library } = (await as('mei', '/api/magazine/2026-12')).data.data;
      assert.equal(issue.revision, 1);
      assert.deepEqual(library, { R2: paper.id });
      assert.equal((await as('mei', '/api/magazine/2026-12/index')).data.data.index.papers.length, 8);
      const image = await as('mei', `/api/magazine/2026-12/figures/${FIGURE_SHA}.jpg`);
      assert.equal(image.headers.get('content-type'), 'image/jpeg');
      assert.match(image.headers.get('cache-control'), /private/);
      assert.deepEqual(image.data, FIGURE_JPEG);
    });

    await app.magazine.publish('2026-12', { approvedBy: 'Editor', note: 'Removed a figure.' });
    await t.test('after a correction only managers reach the old revision and its figure', async () => {
      assert.equal((await as('mei', '/api/magazine/2026-12')).data.data.issue.revision, 2);
      for (const route of ['/api/magazine/2026-12?revision=1', '/api/magazine/2026-12/index?revision=1', `/api/magazine/2026-12/figures/${FIGURE_SHA}.jpg`]) assert.equal((await as('mei', route)).status, 404, route);
      assert.equal((await as('pro', '/api/magazine/2026-12?revision=1')).data.data.issue.revision, 1);
      assert.equal((await as('pro', '/api/magazine/2026-12?revision=x')).status, 404);
    });

    await t.test('visitors and signed-out people read nothing', async () => {
      for (const route of ['/api/magazine', '/api/magazine/2026-12', '/api/magazine/2026-12/index', `/api/magazine/2026-12/figures/${FIGURE_SHA}.jpg`]) {
        assert.equal((await as('guest', route)).status, 403, route);
        assert.equal((await call(route)).status, 401, route);
      }
      for (const route of ['/magazine', '/magazine/2026-12', '/magazine/2026-12/index']) {
        const page = await call(route);
        assert.equal(page.status, 303);
        assert.equal(page.headers.get('location'), `/#next=${encodeURIComponent(route)}`);
        assert.equal((await as('mei', route)).status, 200);
      }
      assert.equal((await as('mei', '/magazine/2026-13')).status, 404);
    });

    await t.test('reading positions belong to one account and leave with it', async () => {
      const position = { issue: '2026-12', sectionId: 'restoration-feature', blockId: 'res-2', at: new Date().toISOString() };
      const saved = await as('mei', '/api/magazine/progress', { method: 'PUT', body: position });
      assert.equal(saved.data.data.positions['2026-12'].blockId, 'res-2');
      assert.equal((await as('mei', '/api/magazine/progress', { method: 'PUT', body: { settings: { fontStep: 4, mode: 'scroll' } } })).data.data.settings.fontStep, 4);
      assert.deepEqual((await as('jun', '/api/magazine')).data.data.progress.positions, {});
      assert.equal((await as('mei', '/api/magazine/progress', { method: 'PUT', body: { ...position, blockId: '../x' } })).status, 400);
      assert.equal((await as('guest', '/api/magazine/progress', { method: 'PUT', body: position })).status, 403);
      assert.equal((await as('admin', `/api/settings/accounts/${ids.mei}`, { method: 'DELETE' })).status, 200);
      assert.equal(app.magazine.snapshotProgress().accounts[ids.mei], undefined);
    });
  } finally { await app.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('signing in returns to a magazine page, and only to one on this site', () => {
  for (const route of ['/magazine', '/magazine/2026-12', '/magazine/2026-12/index']) assert.equal(nextPathFromHash(`#next=${encodeURIComponent(route)}`), route);
  for (const route of ['//evil.example/magazine', '/magazine/../settings', '/magazine/2026-13', '/magazine/2026-12/edit?x=1']) assert.equal(nextPathFromHash(`#next=${encodeURIComponent(route)}`), '');
});
