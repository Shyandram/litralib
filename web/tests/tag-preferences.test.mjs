// Per-account tag colours and order (Finder-style tags), kept in their own file so that an older library build,
// which drops fields it does not know from library.json, never touches them.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TagPreferences, TAG_COLORS, TAG_PREFERENCE_LIMIT } from '../src/tag-preferences.mjs';
import { LibraryStore } from '../src/store.mjs';

const fresh = async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-tag-prefs-'));
  const prefs = new TagPreferences({ dataDir });
  await prefs.initialize();
  return { dataDir, prefs };
};
const rejects = async (promise, code) => { await assert.rejects(promise, (error) => error.status === 400 && error.code === code); };

test('the colours are Finder\'s seven and the limit is 500 keys', () => {
  assert.deepEqual(TAG_COLORS, ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray']);
  assert.equal(TAG_PREFERENCE_LIMIT, 500);
});

test('put then get round-trips colours and order, in a private file', async () => {
  const { dataDir, prefs } = await fresh();
  const saved = await prefs.put('u1', { colors: { 'private:A': 'red' }, order: ['private:A'] }, new Set(['private:A']));
  assert.deepEqual(saved, { colors: { 'private:A': 'red' }, order: ['private:A'] });
  assert.deepEqual(prefs.get('u1'), saved);
  assert.deepEqual(prefs.get('nobody'), { colors: {}, order: [] });
  const stat = await fs.stat(path.join(dataDir, 'tag-preferences.json'));
  assert.equal(stat.mode & 0o777, 0o600);
  const reloaded = new TagPreferences({ dataDir }); await reloaded.initialize();
  assert.deepEqual(reloaded.get('u1'), saved);
});

test('put rejects an unknown colour and stores nothing', async () => {
  const { prefs } = await fresh();
  await rejects(prefs.put('u1', { colors: { 'private:A': 'pink' }, order: [] }, new Set(['private:A'])), 'TAG_COLOR_INVALID');
  assert.deepEqual(prefs.get('u1'), { colors: {}, order: [] });
});

test('put rejects a key the account cannot see', async () => {
  const { prefs } = await fresh();
  await rejects(prefs.put('u1', { colors: { 'private:B': 'red' }, order: [] }, new Set(['private:A'])), 'TAG_KEY_HIDDEN');
  await rejects(prefs.put('u1', { colors: {}, order: ['shared:x'] }, new Set(['private:A'])), 'TAG_KEY_HIDDEN');
});

test('put rejects more than 500 keys', async () => {
  const { prefs } = await fresh();
  const keys = Array.from({ length: 501 }, (_, index) => `private:t${index}`);
  await rejects(prefs.put('u1', { colors: {}, order: keys }, new Set(keys)), 'TAG_PREFERENCES_TOO_MANY');
});

test('renameKey moves colour and order position for every account; with accountId only that account', async () => {
  const { prefs } = await fresh();
  const visible = new Set(['public:A', 'public:B', 'private:A']);
  await prefs.put('u1', { colors: { 'public:A': 'red' }, order: ['public:B', 'public:A'] }, visible);
  await prefs.put('u2', { colors: { 'public:A': 'blue', 'private:A': 'green' }, order: ['public:A', 'private:A'] }, visible);
  await prefs.renameKey('public:A', 'public:Z');
  assert.deepEqual(prefs.get('u1'), { colors: { 'public:Z': 'red' }, order: ['public:B', 'public:Z'] });
  assert.deepEqual(prefs.get('u2').colors, { 'public:Z': 'blue', 'private:A': 'green' });
  await prefs.renameKey('private:A', 'private:Q', { accountId: 'u1' });
  assert.deepEqual(prefs.get('u2').colors['private:A'], 'green');
  await prefs.renameKey('private:A', 'private:Q', { accountId: 'u2' });
  assert.deepEqual(prefs.get('u2'), { colors: { 'public:Z': 'blue', 'private:Q': 'green' }, order: ['public:Z', 'private:Q'] });
});

test('renameKey onto an existing key keeps its colour, takes the source colour if it had none, and keeps one order entry', async () => {
  const { prefs } = await fresh();
  const visible = new Set(['public:A', 'public:B']);
  await prefs.put('keeps', { colors: { 'public:A': 'red', 'public:B': 'blue' }, order: ['public:A', 'public:B'] }, visible);
  await prefs.put('takes', { colors: { 'public:A': 'red' }, order: ['public:B', 'public:A'] }, visible);
  await prefs.renameKey('public:A', 'public:B');
  assert.deepEqual(prefs.get('keeps'), { colors: { 'public:B': 'blue' }, order: ['public:B'] });
  assert.deepEqual(prefs.get('takes'), { colors: { 'public:B': 'red' }, order: ['public:B'] });
});

test('dropKey removes the colour and the order entry', async () => {
  const { prefs } = await fresh();
  await prefs.put('u1', { colors: { 'shared:s1': 'purple' }, order: ['shared:s1'] }, new Set(['shared:s1']));
  await prefs.put('u2', { colors: { 'shared:s1': 'gray' }, order: [] }, new Set(['shared:s1']));
  await prefs.dropKey('shared:s1', { accountId: 'u2' });
  assert.deepEqual(prefs.get('u2'), { colors: {}, order: [] });
  assert.equal(prefs.get('u1').colors['shared:s1'], 'purple');
  await prefs.dropKey('shared:s1');
  assert.deepEqual(prefs.get('u1'), { colors: {}, order: [] });
});

test('prepareRestore keeps only listed accounts and rejects malformed input; replaceSnapshot persists', async () => {
  const { dataDir, prefs } = await fresh();
  await prefs.put('u1', { colors: { 'private:A': 'red' }, order: ['private:A'] }, new Set(['private:A']));
  const snapshot = prefs.snapshot();
  snapshot.accounts.gone = { colors: { 'private:A': 'red' }, order: [] };
  const prepared = prefs.prepareRestore(snapshot, ['admin', 'u1']);
  assert.deepEqual(Object.keys(prepared.accounts), ['u1']);
  assert.throws(() => prefs.prepareRestore({ version: 1, accounts: { u1: { colors: { 'private:A': 'pink' }, order: [] } } }, ['u1']));
  assert.throws(() => prefs.prepareRestore('nope', ['u1']));
  await prefs.replaceSnapshot({ version: 1, accounts: { u1: { colors: { 'private:B': 'green' }, order: ['private:B'] } } });
  const reloaded = new TagPreferences({ dataDir }); await reloaded.initialize();
  assert.deepEqual(reloaded.get('u1'), { colors: { 'private:B': 'green' }, order: ['private:B'] });
});

test('tag preferences never add a field to library.json', async () => {
  const { dataDir, prefs } = await fresh();
  const library = new LibraryStore({ databaseFile: path.join(dataDir, 'library.json'), pdfDir: path.join(dataDir, 'pdfs') });
  await library.initialize();
  await library.create({ title: 'A paper', authors: 'Ada' });
  const before = Object.keys(JSON.parse(await fs.readFile(path.join(dataDir, 'library.json'), 'utf8'))).sort();
  await prefs.put('u1', { colors: { 'public:A': 'red' }, order: ['public:A'] }, new Set(['public:A']));
  await library.create({ title: 'Another paper', authors: 'Lin' });
  const after = Object.keys(JSON.parse(await fs.readFile(path.join(dataDir, 'library.json'), 'utf8'))).sort();
  assert.deepEqual(after, before);
});
