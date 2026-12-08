import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export const validAttachmentName = name => typeof name === 'string' && name.length <= 300
  && /^[^/\\\x00]+\.pdf$/i.test(name) && name === path.basename(name);

function attachmentNames({ library, codexSessions }) {
  const uploaded = library.papers.flatMap(paper => [paper.pdf?.storedName, paper.slides?.storedName]);
  const generated = Object.values(codexSessions.sessions).map(session => session.pi?.generatedSlides?.storedName);
  return [...new Set([...uploaded, ...generated].filter(Boolean))];
}

function attachmentPath(directory, name) {
  if (!validAttachmentName(name)) throw new Error('Backup contains an invalid attachment name.');
  return path.join(directory, name);
}

export async function collectAttachments(store, payload) {
  const files = [];
  for (const name of attachmentNames(payload)) {
    const file = attachmentPath(store.pdfDir, name);
    const entry = await fs.lstat(file).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!entry?.isFile()) {
      throw Object.assign(new Error(`Cannot include missing or invalid attachment ${name}.`), { code: 'BACKUP_ATTACHMENT_UNAVAILABLE' });
    }
    const bytes = await fs.readFile(file);
    files.push({ name, bytes: bytes.length, sha256: hash(bytes), base64: bytes.toString('base64') });
  }
  return files;
}

export function prepareAttachments(records, payload) {
  if (!Array.isArray(records)) throw new Error('The attachment list is missing.');
  const expected = new Set(attachmentNames(payload)), files = new Map();
  if (expected.size !== records.length) throw new Error('The attachment list does not match the Library.');
  for (const record of records) {
    const { name, sha256, bytes, base64 } = record ?? {};
    if (!validAttachmentName(name) || !expected.delete(name) || typeof base64 !== 'string') throw new Error('The attachment list does not match the Library.');
    const content = Buffer.from(base64, 'base64');
    if (bytes !== content.length || content.toString('base64') !== base64 || hash(content) !== sha256) {
      throw new Error('An attachment checksum does not match.');
    }
    files.set(name, content);
  }
  return files;
}

export async function readPreviousAttachments(directory, prepared) {
  const previous = new Map();
  for (const name of prepared.keys()) {
    try { previous.set(name, await fs.readFile(attachmentPath(directory, name))); }
    catch (error) { if (error.code === 'ENOENT') previous.set(name, null); else throw error; }
  }
  return previous;
}

export async function replaceAttachments(directory, files) {
  for (const [name, bytes] of files) {
    const file = attachmentPath(directory, name);
    if (bytes === null) {
      await fs.rm(file, { force: true });
      continue;
    }
    const stage = path.join(directory, `.restore-${crypto.randomUUID()}.tmp`);
    try {
      await fs.writeFile(stage, bytes, { mode: 0o600 });
      await fs.rename(stage, file);
    } finally { await fs.rm(stage, { force: true }); }
  }
}
