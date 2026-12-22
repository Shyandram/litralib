import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { validAttachmentName } from './backup-attachments.mjs';

// Restore changes these stores in place. Capture their pre-restore copies before
// serving the restore request, so recovery can run before normal initialization.
const STORES = [
  'library.json', 'settings.json', 'codex-sessions.json', 'research-watches.json',
  'research-proposals.json', 'reader-accounts', 'tag-preferences.json',
  'reading-preferences.json', 'paper-variants.json', 'projects.json', 'venue-catalog.json', 'weekly', 'magazine',
];

const stat = file => fs.lstat(file).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});

async function copy(source, destination) {
  await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  await fs.cp(source, destination, { recursive: true, verbatimSymlinks: true });
}

export class RestoreJournal {
  constructor(dataDir, pdfDir) {
    this.dataDir = dataDir;
    this.pdfDir = pdfDir;
    this.root = path.join(dataDir, 'restore-journal');
    this.checkpoint = path.join(this.root, 'recovery');
    this.recovered = false;
  }

  async begin({ attachmentNames = [] } = {}) {
    if (attachmentNames.some(name => !validAttachmentName(name))) throw new Error('Invalid attachment in restore journal.');
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    if (await stat(this.checkpoint)) throw new Error('A restore already requires recovery.');
    const staging = await fs.mkdtemp(path.join(this.root, 'staging-'));
    const present = [], presentAttachments = [];
    try {
      for (const name of STORES) {
        const source = path.join(this.dataDir, name);
        if (!(await stat(source))) continue;
        await copy(source, path.join(staging, name));
        present.push(name);
      }
      for (const name of attachmentNames) {
        const source = path.join(this.pdfDir, name);
        const sourceStat = await stat(source);
        if (!sourceStat) continue;
        if (!sourceStat.isFile()) throw new Error('An existing attachment is not a regular file.');
        await copy(source, path.join(staging, 'attachments', name));
        presentAttachments.push(name);
      }
      await fs.writeFile(path.join(staging, 'manifest.json'), JSON.stringify({
        version: 1, present, attachmentNames, presentAttachments,
      }), { mode: 0o600 });
      await fs.rename(staging, this.checkpoint);
    } finally {
      await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
    }
  }

  async finish() {
    const discarded = path.join(this.root, `discard-${crypto.randomUUID()}`);
    await fs.rename(this.checkpoint, discarded);
    await fs.rm(discarded, { recursive: true, force: true }).catch(error => {
      console.warn('Restore journal cleanup deferred:', error.message);
    });
  }

  async recover() {
    if (!(await stat(this.checkpoint))) return false;
    const manifest = JSON.parse(await fs.readFile(path.join(this.checkpoint, 'manifest.json'), 'utf8'));
    if (manifest?.version !== 1 || !Array.isArray(manifest.present) || manifest.present.some(name => !STORES.includes(name))) {
      throw new Error('Invalid restore recovery manifest.');
    }
    const { attachmentNames = [], presentAttachments = [] } = manifest;
    if (!Array.isArray(attachmentNames) || !attachmentNames.every(validAttachmentName)
      || !Array.isArray(presentAttachments) || !presentAttachments.every(name => attachmentNames.includes(name))) {
      throw new Error('Invalid restore recovery attachment manifest.');
    }
    const present = new Set(manifest.present);
    const existingFiles = new Set(presentAttachments);
    for (const name of present) {
      if (!(await stat(path.join(this.checkpoint, name)))) throw new Error(`Restore recovery is missing ${name}.`);
    }
    for (const name of existingFiles) {
      if (!(await stat(path.join(this.checkpoint, 'attachments', name)))?.isFile()) {
        throw new Error(`Restore recovery is missing attachment ${name}.`);
      }
    }
    for (const name of STORES) {
      const destination = path.join(this.dataDir, name);
      await fs.rm(destination, { recursive: true, force: true });
      if (present.has(name)) await copy(path.join(this.checkpoint, name), destination);
    }
    for (const name of attachmentNames) {
      const destination = path.join(this.pdfDir, name);
      await fs.rm(destination, { force: true });
      if (existingFiles.has(name)) await copy(path.join(this.checkpoint, 'attachments', name), destination);
    }
    await this.finish();
    this.recovered = true;
    return true;
  }
}
