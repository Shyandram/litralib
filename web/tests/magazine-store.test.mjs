// Magazine files on disk: drafts, unchangeable revisions, figures, and each account's reading position.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MagazineStore } from '../src/magazine-store.mjs';
import { FIGURE_JPEG, FIGURE_SHA, makeIndex, makeIssue } from './fixtures/magazine-issue.mjs';

const NOW = Date.parse('2026-12-01T02:00:00Z');
const figures = () => new Map([[FIGURE_SHA, FIGURE_JPEG]]);
async function using(run, now = () => NOW) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-magazine-'));
  const store = new MagazineStore({ dir: path.join(dir, 'magazine'), now });
  try { await store.initialize(); await run(store, path.join(dir, 'magazine'), dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('a draft is not an issue until a named person approves it', () => using(async (store) => {
  await store.saveDraft(makeIssue(), makeIndex(), figures());
  assert.equal(await store.read('2026-12'), null);
  assert.equal(await store.index('2026-12'), null);
  assert.deepEqual(await store.issues(), []);
  assert.deepEqual(await store.drafts(), [{ id: '2026-12', title: 'What a Restorer Should Leave Alone' }]);
  assert.equal((await store.read('2026-12', { draft: true })).revision, 0);
  for (const approvedBy of ['', '  ', undefined]) await assert.rejects(store.publish('2026-12', { approvedBy }), { code: 'MAGAZINE_APPROVAL_REQUIRED' });
  const issue = await store.publish('2026-12', { approvedBy: 'Editor' });
  assert.equal(issue.revision, 1);
  assert.equal(issue.approvedBy, 'Editor');
  assert.equal(issue.publishedAt, new Date(NOW).toISOString());
  assert.deepEqual(await store.read('2026-12'), issue);
  assert.deepEqual(await store.index('2026-12'), makeIndex());
  assert.deepEqual(await store.issues(), [{ id: '2026-12', revision: 1, coverDate: '2026-12-01', title: 'What a Restorer Should Leave Alone', publishedAt: issue.publishedAt }]);
}));

test('a correction is a new revision with a note, and the old one stays as it was', () => using(async (store, dir) => {
  await store.saveDraft(makeIssue(), makeIndex(), figures());
  await store.publish('2026-12', { approvedBy: 'Editor' });
  const before = await fs.readFile(path.join(dir, '2026-12/r1.json'), 'utf8');
  const changed = makeIssue();
  changed.cover.claim = 'A corrected claim.';
  await store.saveDraft(changed, makeIndex(), figures());
  await assert.rejects(store.publish('2026-12', { approvedBy: 'Editor' }), { code: 'MAGAZINE_NOTE_REQUIRED' });
  const second = await store.publish('2026-12', { approvedBy: 'Editor', note: 'The cover claim was too broad.' });
  assert.equal(second.revision, 2);
  assert.deepEqual(second.corrections.map(({ revision, note }) => ({ revision, note })), [{ revision: 2, note: 'The cover claim was too broad.' }]);
  assert.equal((await store.read('2026-12')).revision, 2);
  assert.equal((await store.read('2026-12', { revision: 1 })).cover.claim, 'Recoverability is becoming part of the method.');
  assert.equal(await fs.readFile(path.join(dir, '2026-12/r1.json'), 'utf8'), before);
  assert.equal(await store.read('2026-12', { revision: 3 }), null);
}));

test('a figure must match its name and be a JPEG', () => using(async (store) => {
  await assert.rejects(store.saveDraft(makeIssue(), makeIndex(), new Map()), { code: 'MAGAZINE_INVALID', path: 'figures.F1' });
  await assert.rejects(store.saveDraft(makeIssue(), makeIndex(), new Map([[FIGURE_SHA, Buffer.from('other')]])), { code: 'MAGAZINE_INVALID' });
  await assert.rejects(store.saveDraft(makeIssue(), makeIndex({ id: '2027-01' }), figures()), { code: 'MAGAZINE_INVALID' });
  assert.deepEqual(await store.drafts(), []);
}));

test('names from a request never leave the magazine folder', () => using(async (store, _dir, root) => {
  await fs.writeFile(path.join(root, 'settings.json'), '{}');
  assert.equal(await store.read('../x'), null);
  assert.equal(await store.read('2026-12', { revision: '../../settings' }), null);
  assert.equal(await store.figure('2026-12', '../../settings'), null);
  assert.equal(await store.index('..'), null);
}));

test('a withdrawn figure leaves every revision, and nothing else changes', () => using(async (store) => {
  await store.saveDraft(makeIssue(), makeIndex(), figures());
  await store.publish('2026-12', { approvedBy: 'Editor' });
  await store.publish('2026-12', { approvedBy: 'Editor', note: 'Reissued.' });
  const before = await store.read('2026-12', { revision: 1 });
  assert.deepEqual(await store.figure('2026-12', FIGURE_SHA), FIGURE_JPEG);
  await assert.rejects(store.withdrawFigure('2026-12', FIGURE_SHA, ''), { code: 'MAGAZINE_NOTE_REQUIRED' });
  await assert.rejects(store.withdrawFigure('2026-12', 'a'.repeat(64), 'Rights'), { code: 'MAGAZINE_NOT_FOUND' });
  await store.withdrawFigure('2026-12', FIGURE_SHA, 'The authors asked for it.');
  assert.equal(await store.figure('2026-12', FIGURE_SHA), null);
  for (const which of [{ revision: 1 }, { revision: 2 }, { draft: true }]) assert.equal((await store.read('2026-12', which)).figures.F1.withdrawn, true);
  const after = await store.read('2026-12', { revision: 1 });
  before.figures.F1.withdrawn = true;
  assert.deepEqual({ ...after, corrections: [] }, { ...before, corrections: [] });
  assert.equal(after.corrections.at(-1).note, 'Figure withdrawn: The authors asked for it.');
}));

test('the newest reading position wins, whichever device saves last', () => {
  let now = NOW;
  return using(async (store) => {
    const save = (blockId, at) => store.saveProgress('mei', { issue: '2026-12', sectionId: 'restoration-feature', blockId, at });
    assert.deepEqual(await store.progress('mei'), { positions: {}, settings: { fontStep: 2, mode: 'pages' } });
    now = Date.parse('2026-12-02T11:00:00Z');
    await save('res-2', '2026-12-02T10:05:00.000Z');
    await save('res-1', '2026-12-02T10:01:00.000Z');
    assert.deepEqual((await store.progress('mei')).positions['2026-12'], { sectionId: 'restoration-feature', blockId: 'res-2', at: '2026-12-02T10:05:00.000Z' });
    await save('res-gap', '2030-01-01T00:00:00.000Z');
    assert.equal((await store.progress('mei')).positions['2026-12'].at, '2026-12-02T11:00:00.000Z');
    assert.deepEqual((await store.progress('jun')).positions, {});
  }, () => now);
});

test('reading settings are checked, kept after a restart, and dropped with the account', () => using(async (store, dir) => {
  await store.saveProgress('mei', { settings: { fontStep: 4, mode: 'scroll' } });
  for (const settings of [{ fontStep: 5, mode: 'pages' }, { fontStep: 1, mode: 'flip' }, null]) await assert.rejects(store.saveProgress('mei', { settings }), { status: 400 });
  await assert.rejects(store.saveProgress('mei', { issue: '../x', sectionId: 'a', blockId: 'b', at: '2026-12-02T10:05:00.000Z' }), { status: 400 });
  await assert.rejects(store.saveProgress('__proto__', { settings: { fontStep: 1, mode: 'pages' } }), { status: 400 });
  const again = new MagazineStore({ dir, now: () => NOW });
  await again.initialize();
  assert.deepEqual((await again.progress('mei')).settings, { fontStep: 4, mode: 'scroll' });
  await again.dropAccount('mei');
  assert.deepEqual((await again.progress('mei')).settings, { fontStep: 2, mode: 'pages' });
  assert.equal((await fs.stat(path.join(dir, 'progress.json'))).mode & 0o777, 0o600);
}));
