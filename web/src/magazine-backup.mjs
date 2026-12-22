// The magazine in a full backup: issue files and reading positions always, figure images only with attached files.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MAGAZINE_ID, validateIndex, validateIssue } from './magazine-format.mjs';
import { cleanProgress, isJpeg, writeFileSafely } from './magazine-store.mjs';

const FILE = /^(\d{4}-(?:0[1-9]|1[0-2]))\/(draft|r([1-9]\d{0,3}))(\.index)?\.json$/;
const FIGURE = /^([a-f0-9]{64})\.jpg$/;
const list = (dir) => fs.readdir(dir).catch((error) => { if (error.code === 'ENOENT') return []; throw error; });

const isFigure = (bytes, sha256) => isJpeg(bytes) && crypto.createHash('sha256').update(bytes).digest('hex') === sha256;
function cleanFiles(entries) {
  if (entries.some((entry) => typeof entry?.name !== 'string')) throw new Error('The magazine backup contains an invalid file.');
  const names = new Set(entries.map(({ name }) => name));
  return entries.map(({ name, data }) => {
    const [, id, stem, revision, index] = FILE.exec(name) ?? [];
    if (!id || !names.has(`${id}/${stem}${index ? '' : '.index'}.json`)) throw new Error('The magazine backup contains an invalid file.');
    const clean = index ? validateIndex(data) : validateIssue(data);
    if (clean.id !== id || (!index && clean.revision !== Number(revision ?? 0))) throw new Error(`The magazine backup has another issue under ${name}.`);
    return { name, data: clean };
  });
}

export async function snapshotMagazine(store, { includeFigures = false } = {}) {
  await store.queue;
  const files = [], figures = [];
  for (const id of (await store.ids()).sort()) {
    // Only what a restore will accept goes in: a half-written or damaged file must not spoil the whole backup.
    for (const stem of new Set((await list(path.join(store.dir, id))).flatMap((item) => FILE.exec(`${id}/${item}`)?.[2] ?? []).sort())) {
      const names = [`${id}/${stem}.index.json`, `${id}/${stem}.json`];
      try { files.push(...cleanFiles(await Promise.all(names.map(async (name) => ({ name, data: JSON.parse(await fs.readFile(path.join(store.dir, name), 'utf8')) }))))); }
      catch (error) { console.warn(`Magazine ${id} ${stem} was left out of the backup:`, error.message); }
    }
    if (!includeFigures) continue;
    for (const sha256 of (await list(path.join(store.dir, id, 'figures'))).flatMap((item) => FIGURE.exec(item)?.[1] ?? []).sort()) {
      const bytes = await store.figure(id, sha256);
      if (bytes && isFigure(bytes, sha256)) figures.push({ id, sha256, base64: bytes.toString('base64') });
      else console.warn(`Magazine figure ${sha256} was left out of the backup: it is damaged.`);
    }
  }
  files.push({ name: 'progress.json', data: store.snapshotProgress() });
  return { version: 1, files, figures };
}

export function prepareMagazineBackup(backup, accountIds) {
  if (backup === undefined) return undefined;
  if (backup?.version !== 1 || !Array.isArray(backup.files) || !Array.isArray(backup.figures)) throw new Error('The magazine backup is invalid.');
  const names = new Set(backup.files.map((file) => file?.name)), allowed = new Set(accountIds);
  if (names.size !== backup.files.length) throw new Error('The magazine backup repeats a file.');
  const files = [...cleanFiles(backup.files.filter((file) => file?.name !== 'progress.json')), ...backup.files.filter((file) => file?.name === 'progress.json').map(({ name, data }) => ({
    name, data: { version: 1, accounts: Object.fromEntries(Object.entries(cleanProgress(data).accounts).filter(([id]) => allowed.has(id))) },
  }))];
  const figures = backup.figures.map(({ id, sha256, base64 }) => {
    const bytes = Buffer.from(String(base64), 'base64');
    if (!MAGAZINE_ID.test(id) || !isFigure(bytes, sha256)) throw new Error('A magazine figure in the backup is damaged.');
    return { id, sha256, base64 };
  });
  return { version: 1, files, figures };
}

// The new folder is complete before it takes the place of the old one.
export async function restoreMagazine(store, prepared) {
  await store.queue;
  const staging = `${store.dir}.${crypto.randomUUID()}.new`, old = `${store.dir}.${crypto.randomUUID()}.old`;
  try {
    await fs.mkdir(staging, { recursive: true, mode: 0o700 });
    for (const { name, data } of prepared.files) await writeFileSafely(path.join(staging, name), JSON.stringify(data));
    for (const { id, sha256, base64 } of prepared.figures) await writeFileSafely(path.join(staging, id, 'figures', `${sha256}.jpg`), Buffer.from(base64, 'base64'));
    const included = new Set(prepared.figures.map((figure) => `${figure.id}/${figure.sha256}`));
    for (const { name, data } of prepared.files) for (const { sha256, withdrawn } of Object.values(data.figures ?? {})) {
      const id = path.dirname(name);
      if (withdrawn || included.has(`${id}/${sha256}`)) continue;
      included.add(`${id}/${sha256}`);
      const bytes = await store.figure(id, sha256);
      if (bytes) await writeFileSafely(path.join(staging, id, 'figures', `${sha256}.jpg`), bytes);
    }
    await fs.mkdir(store.dir, { recursive: true, mode: 0o700 });
    await fs.rename(store.dir, old);
    try { await fs.rename(staging, store.dir); } catch (error) { await fs.rename(old, store.dir); throw error; }
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
    await fs.rm(old, { recursive: true, force: true }).catch(() => {});
  }
  await store.initialize();
}
