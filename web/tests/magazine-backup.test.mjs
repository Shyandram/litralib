// Magazine issues, figures and reading positions in a full backup and restore.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { RestoreJournal } from '../src/restore-journal.mjs';
import { createPaperlibServer } from '../src/server.mjs';
import { createSystemBackup, prepareSystemRestore, restoreSystemBackup } from '../src/system-backup.mjs';
import { prepareMagazineBackup, snapshotMagazine } from '../src/magazine-backup.mjs';
import { FIGURE_JPEG, FIGURE_SHA, makeIndex, makeIssue } from './fixtures/magazine-issue.mjs';

const figures = () => new Map([[FIGURE_SHA, FIGURE_JPEG]]);
const claim = async (app, revision) => (await app.magazine.read('2026-12', revision ? { revision } : {}))?.cover.claim;
async function publish(app, text, note) {
  const issue = makeIssue();
  issue.cover.claim = text;
  await app.magazine.saveDraft(issue, makeIndex(), figures());
  await app.magazine.publish('2026-12', { approvedBy: 'Editor', note });
}
async function using(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-magazine-backup-'));
  const apps = [];
  const open = async (name) => { const app = await createPaperlibServer({ dataDir: path.join(dir, name), password: 'magazine-backup-password' }); apps.push(app); return app; };
  try { await run(open, dir); } finally { for (const app of apps) await app.close(); await fs.rm(dir, { recursive: true, force: true }); }
}

test('a backup with files restores every revision, figure and reading position on a new server', () => using(async (open) => {
  const source = await open('source'), target = await open('target');
  const reader = await source.settingsStore.createAccount({ username: 'mei', displayName: 'Mei', role: 'user', password: 'magazine-member-password' });
  await publish(source, 'First claim.');
  await publish(source, 'Second claim.', 'Changed the claim.');
  const position = { issue: '2026-12', sectionId: 'restoration-feature', blockId: 'res-2', at: '2026-12-02T10:05:00.000Z' };
  await source.magazine.saveProgress(reader.id, position);
  const backup = JSON.parse(JSON.stringify(await createSystemBackup(source, { includePdfFiles: true })));
  assert.ok(backup.manifest.included.includes('magazine'));
  await restoreSystemBackup(backup, target);
  assert.deepEqual(await snapshotMagazine(target.magazine, { includeFigures: true }), await snapshotMagazine(source.magazine, { includeFigures: true }));
  assert.equal(await claim(target, 1), 'First claim.');
  assert.equal(await claim(target), 'Second claim.');
  assert.deepEqual(await target.magazine.figure('2026-12', FIGURE_SHA), FIGURE_JPEG);
  assert.equal((await target.magazine.progress(reader.id)).positions['2026-12'].blockId, 'res-2');
}));

test('a backup without files keeps local figures that a restored issue still names', () => using(async (open) => {
  const app = await open('one');
  await publish(app, 'First claim.');
  const backup = await createSystemBackup(app);
  assert.deepEqual(backup.payload.magazine.figures, []);
  assert.match(backup.manifest.excluded.join(), /magazine figures/);
  await publish(app, 'Second claim.', 'Changed the claim.');
  const stray = 'b'.repeat(64);
  await fs.writeFile(path.join(app.magazine.dir, `2026-12/figures/${stray}.jpg`), FIGURE_JPEG);
  await restoreSystemBackup(backup, app);
  assert.equal(await claim(app), 'First claim.');
  assert.equal(await claim(app, 2), undefined);
  assert.deepEqual(await app.magazine.figure('2026-12', FIGURE_SHA), FIGURE_JPEG);
  assert.equal(await app.magazine.figure('2026-12', stray), null);
}));

test('an older backup without a magazine leaves the issues alone', () => using(async (open) => {
  const old = await open('old'), app = await open('app');
  await publish(app, 'Local claim.');
  delete old.magazine;
  const backup = await createSystemBackup(old);
  assert.equal('magazine' in backup.payload, false);
  await restoreSystemBackup(backup, app);
  assert.equal(await claim(app), 'Local claim.');
}));

test('a damaged magazine backup is refused before anything changes', () => using(async (open) => {
  const app = await open('one');
  await publish(app, 'First claim.');
  const good = await snapshotMagazine(app.magazine, { includeFigures: true });
  const file = (value, name) => value.files.find((item) => item.name === name);
  const cases = {
    'path out of the folder': (value) => { value.files[0].name = '../settings.json'; },
    'repeated name': (value) => { value.files.push(structuredClone(value.files[0])); },
    'invalid issue': (value) => { delete file(value, '2026-12/r1.json').data.cover; },
    'issue under another month': (value) => { file(value, '2026-12/r1.json').name = '2026-11/r1.json'; },
    'issue under another revision': (value) => { file(value, '2026-12/r1.json').name = '2026-12/r2.json'; },
    'issue without its index': (value) => { value.files = value.files.filter((item) => item.name !== '2026-12/r1.index.json'); },
    'figure with a wrong hash': (value) => { value.figures[0].base64 = Buffer.from('other').toString('base64'); },
    'figure out of the folder': (value) => { value.figures[0].id = '..'; },
    'unknown version': (value) => { value.version = 2; },
  };
  assert.ok(prepareMagazineBackup(structuredClone(good), ['admin']));
  for (const [name, damage] of Object.entries(cases)) {
    const value = structuredClone(good);
    damage(value);
    assert.throws(() => prepareMagazineBackup(value, ['admin']), undefined, name);
  }
  assert.equal(await claim(app), 'First claim.');
}));

test('leftovers in the folder never make a backup that cannot be restored', () => using(async (open) => {
  const app = await open('one'), folder = path.join(app.magazine.dir, '2026-12');
  await publish(app, 'First claim.');
  await fs.rm(path.join(folder, 'draft.json'));
  await fs.writeFile(path.join(folder, 'r2.index.json'), JSON.stringify(makeIndex()));
  await fs.writeFile(path.join(folder, 'r3.json'), '{"version":1');
  await fs.writeFile(path.join(folder, 'r3.index.json'), JSON.stringify(makeIndex()));
  await fs.writeFile(path.join(folder, `figures/${'c'.repeat(64)}.jpg`), FIGURE_JPEG);
  const backup = await createSystemBackup(app, { includePdfFiles: true });
  assert.deepEqual(backup.payload.magazine.files.map((file) => file.name), ['2026-12/r1.index.json', '2026-12/r1.json', 'progress.json']);
  await restoreSystemBackup(backup, app);
  assert.equal(await claim(app), 'First claim.');
}));

test('reading positions of accounts missing from the backup are dropped', () => using(async (open) => {
  const app = await open('one');
  const settings = { settings: { fontStep: 4, mode: 'scroll' } };
  await app.magazine.saveProgress('admin', settings);
  await app.magazine.saveProgress('someone-else', settings);
  const backup = await createSystemBackup(app);
  const prepared = prepareSystemRestore(backup, app);
  await restoreSystemBackup(backup, app, prepared);
  assert.deepEqual(Object.keys(app.magazine.snapshotProgress().accounts), ['admin']);
}));

test('a restore that fails later puts the magazine back, with its figures', () => using(async (open) => {
  const app = await open('one');
  await publish(app, 'First claim.');
  const backup = await createSystemBackup(app);
  await publish(app, 'Second claim.', 'Changed the claim.');
  const before = await snapshotMagazine(app.magazine, { includeFigures: true });
  const original = app.weekly.initialize;
  let calls = 0, during;
  app.weekly.initialize = async function () { if (calls++ === 0) { during = await claim(app); throw new Error('Injected failure'); } return original.call(this); };
  await assert.rejects(restoreSystemBackup(backup, app), /Injected failure/);
  assert.equal(during, 'First claim.', 'the magazine had already been replaced');
  assert.deepEqual(await snapshotMagazine(app.magazine, { includeFigures: true }), before);
}));

test('recovery after a crash brings the magazine folder back', () => using(async (open, dir) => {
  const app = await open('one');
  await publish(app, 'First claim.');
  const journal = new RestoreJournal(path.join(dir, 'one'), path.join(dir, 'one/pdfs'));
  await journal.begin();
  await fs.rm(app.magazine.dir, { recursive: true });
  assert.equal(await journal.recover(), true);
  assert.equal(await claim(app), 'First claim.');
  assert.deepEqual(await app.magazine.figure('2026-12', FIGURE_SHA), FIGURE_JPEG);
}));
