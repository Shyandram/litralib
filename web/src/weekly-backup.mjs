import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { weeklySource } from './weekly-intake.mjs';

const FILE = /^(?:state\.json|(?:intake\/)?\d{4}-W\d{2}\.json)$/;

async function paths(root) {
  const read = directory => fs.readdir(directory).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const [rootFiles, intakeFiles] = await Promise.all([read(root), read(path.join(root, 'intake'))]);
  return [...rootFiles, ...intakeFiles.map(name => `intake/${name}`)].filter(name => FILE.test(name)).sort();
}

export async function snapshotWeekly(root) {
  const files = [];
  for (const name of await paths(root)) files.push({ name, data: JSON.parse(await fs.readFile(path.join(root, name), 'utf8')) });
  return { version: 1, files };
}

export function prepareWeeklyBackup(backup) {
  if (backup === undefined) return undefined;
  if (backup?.version !== 1 || !Array.isArray(backup.files)) throw new Error('The weekly backup is invalid.');
  const seen = new Set();
  for (const entry of backup.files) {
    const { name, data } = entry ?? {};
    if (typeof name !== 'string' || !FILE.test(name) || seen.has(name)) throw new Error('The weekly backup contains an invalid file.');
    seen.add(name);
    if (name === 'state.json') {
      if (data?.version !== 1 || !Array.isArray(data.runs)) throw new Error('The weekly run history is invalid.');
      continue;
    }
    if (data?.version !== 1 || !Array.isArray(data.papers) || data.week !== path.basename(name, '.json')) {
      throw new Error('A weekly collection or issue is invalid.');
    }
    if (name.startsWith('intake/')) {
      if (!Array.isArray(data.searches) || data.papers.some(paper => {
        const clean = paper && weeklySource(paper);
        return !clean || clean.url !== paper.url || clean.pdfUrl !== paper.pdfUrl || !Array.isArray(paper.authors)
          || !Array.isArray(paper.matches) || !Number.isFinite(Date.parse(paper.published));
      })) throw new Error('A weekly collection has invalid paper metadata.');
    } else if (!Array.isArray(data.topics)) throw new Error('A weekly issue has invalid topics.');
  }
  return backup;
}

export async function restoreWeekly(root, snapshot) {
  const keep = new Set(snapshot.files.map(file => file.name));
  for (const file of snapshot.files) {
    const destination = path.join(root, file.name);
    const temp = `${destination}.${crypto.randomUUID()}.tmp`;
    await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    try {
      await fs.writeFile(temp, JSON.stringify(file.data), { mode: 0o600 });
      await fs.rename(temp, destination);
    } finally { await fs.rm(temp, { force: true }); }
  }
  for (const name of await paths(root)) if (!keep.has(name)) await fs.rm(path.join(root, name));
}
