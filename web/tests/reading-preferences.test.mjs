// Per-account reading preferences: answer language and a short memory of standing instructions for AI output.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ReadingPreferences, MEMORY_LIMIT, MEMORY_TEXT_MAX } from '../src/reading-preferences.mjs';
import { READING_LANGUAGES, languageLabel } from '../public/reading-languages.js';

async function fresh() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-preferences-'));
  const prefs = new ReadingPreferences({ dataDir: dir });
  await prefs.initialize();
  return { dir, prefs, done: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('languages list the eight codes and look up a label', () => {
  assert.deepEqual(READING_LANGUAGES.map((language) => language.code), ['en', 'zh-Hant', 'zh-Hans', 'ja', 'ko', 'es', 'fr', 'de']);
  assert.equal(languageLabel('zh-Hant'), '繁體中文');
  assert.equal(languageLabel('xx'), null);
  assert.equal(MEMORY_LIMIT, 20);
  assert.equal(MEMORY_TEXT_MAX, 300);
});

test('rejects unknown language and keeps en default', async () => {
  const { prefs, done } = await fresh();
  try {
    assert.deepEqual(prefs.get('a'), { language: 'en', memory: [] });
    await assert.rejects(prefs.setLanguage('a', 'tlh'), { status: 400, code: 'READING_PREFERENCES_INVALID' });
    await assert.rejects(prefs.setLanguage('a', undefined), { status: 400, code: 'READING_PREFERENCES_INVALID' });
    assert.equal(prefs.get('a').language, 'en');
    await prefs.setLanguage('a', 'ja');
    assert.equal(prefs.get('a').language, 'ja');
    assert.equal(prefs.get('b').language, 'en');
  } finally { await done(); }
});

test('memory trims, caps text at 300 and refuses the 21st item with MEMORY_FULL', async () => {
  const { prefs, done } = await fresh();
  try {
    const item = await prefs.addMemory('a', '  I work on image restoration.  ');
    assert.equal(item.text, 'I work on image restoration.');
    assert.match(item.id, /^[0-9a-f-]{36}$/);
    assert.ok(item.createdAt && item.updatedAt);
    await assert.rejects(prefs.addMemory('a', '   '), { status: 400, code: 'READING_PREFERENCES_INVALID' });
    await assert.rejects(prefs.addMemory('a', 42), { status: 400, code: 'READING_PREFERENCES_INVALID' });
    const long = await prefs.addMemory('a', 'x'.repeat(500));
    assert.equal(long.text.length, 300);
    const edited = await prefs.editMemory('a', item.id, `  ${'y'.repeat(400)}  `);
    assert.equal(edited.text.length, 300);
    await assert.rejects(prefs.editMemory('a', item.id, ''), { status: 400 });
    await assert.rejects(prefs.editMemory('a', 'nope', 'x'), { status: 404 });
    for (let i = prefs.get('a').memory.length; i < MEMORY_LIMIT; i += 1) await prefs.addMemory('a', `item ${i}`);
    assert.equal(prefs.get('a').memory.length, 20);
    await assert.rejects(prefs.addMemory('a', 'one more'), { status: 409, code: 'MEMORY_FULL' });
    await prefs.removeMemory('a', item.id);
    assert.equal(prefs.get('a').memory.length, 19);
    await assert.rejects(prefs.removeMemory('a', item.id), { status: 404 });
    await prefs.clearMemory('a');
    assert.deepEqual(prefs.get('a').memory, []);
  } finally { await done(); }
});

test('persists and reloads from data/reading-preferences.json', async () => {
  const { dir, prefs, done } = await fresh();
  try {
    await prefs.setLanguage('a', 'de');
    const item = await prefs.addMemory('a', 'Keep it short.');
    const stored = JSON.parse(await fs.readFile(path.join(dir, 'reading-preferences.json'), 'utf8'));
    assert.equal(stored.version, 1);
    assert.equal(stored.accounts.a.language, 'de');
    const again = new ReadingPreferences({ dataDir: dir });
    await again.initialize();
    assert.deepEqual(again.get('a'), { language: 'de', memory: [item] });
    assert.deepEqual(again.get('other'), { language: 'en', memory: [] });
  } finally { await done(); }
});

test('get returns a copy', async () => {
  const { prefs, done } = await fresh();
  try {
    await prefs.addMemory('a', 'one');
    prefs.get('a').memory.push({ id: 'x' });
    assert.equal(prefs.get('a').memory.length, 1);
  } finally { await done(); }
});

test('dropAccount removes the entry', async () => {
  const { dir, prefs, done } = await fresh();
  try {
    await prefs.setLanguage('a', 'ko');
    await prefs.setLanguage('b', 'fr');
    await prefs.dropAccount('a');
    assert.deepEqual(prefs.get('a'), { language: 'en', memory: [] });
    assert.equal(prefs.get('b').language, 'fr');
    const stored = JSON.parse(await fs.readFile(path.join(dir, 'reading-preferences.json'), 'utf8'));
    assert.deepEqual(Object.keys(stored.accounts), ['b']);
    await prefs.dropAccount('missing');
  } finally { await done(); }
});

test('prepareRestore drops accounts not in the list and accepts a missing value', async () => {
  const { prefs, done } = await fresh();
  try {
    await prefs.setLanguage('a', 'es');
    await prefs.setLanguage('b', 'fr');
    const snapshot = prefs.snapshot();
    assert.deepEqual(Object.keys(prefs.prepareRestore(snapshot, ['a']).accounts), ['a']);
    assert.deepEqual(prefs.prepareRestore(undefined, ['a']), { version: 1, accounts: {} });
    assert.deepEqual(prefs.prepareRestore(null), { version: 1, accounts: {} });
    assert.throws(() => prefs.prepareRestore({ version: 1, accounts: { a: { language: 'tlh', memory: [] } } }), /Invalid reading preferences/);
    assert.throws(() => prefs.prepareRestore({ version: 2, accounts: {} }), /Invalid reading preferences/);
    await prefs.replaceSnapshot({ version: 1, accounts: { c: { language: 'ja', memory: [] } } });
    assert.equal(prefs.get('c').language, 'ja');
    assert.equal(prefs.get('a').language, 'en');
  } finally { await done(); }
});

test('initialize falls back to en for an unknown language and skips bad memory items; restore still rejects', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-preferences-tolerant-'));
  const warn = console.warn, warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const item = { id: 'm1', text: 'Keep it short.', createdAt: '2026-11-27T00:00:00.000Z', updatedAt: '2026-11-27T00:00:00.000Z' };
    const data = { version: 1, accounts: {
      a: { language: 'tlh', memory: [item, { id: 'm2', text: '   ' }, { id: 'm1', text: 'duplicate secret words' }, 'nope'] },
      b: { language: 'fr', memory: [item] },
      c: 'broken',
    } };
    await fs.writeFile(path.join(dir, 'reading-preferences.json'), JSON.stringify(data));
    const prefs = new ReadingPreferences({ dataDir: dir });
    await prefs.initialize();
    assert.deepEqual(prefs.get('a'), { language: 'en', memory: [item] });
    assert.deepEqual(prefs.get('b'), { language: 'fr', memory: [item] });
    assert.deepEqual(prefs.get('c'), { language: 'en', memory: [] });
    assert.ok(warnings.length >= 1, 'warns about skipped values');
    assert.ok(warnings.every((line) => !/secret words|Keep it short/.test(line)), 'no content in the log');
    assert.throws(() => prefs.prepareRestore(data), /Invalid reading preferences/);
  } finally { console.warn = warn; await fs.rm(dir, { recursive: true, force: true }); }
});
