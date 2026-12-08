// The venue kits bundled with LitraLib (web/templates/<id>/): each has a valid template.json, its license file and a
// main document with \documentclass, and is listed; web/templates/README.md records the license check of every kit
// the design names, bundled or not.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WriterTemplates } from '../src/writer-templates.mjs';

const kitsDir = fileURLToPath(new URL('../templates/', import.meta.url));

test('every bundled kit is complete and listed', async () => {
  const folders = (await fs.readdir(kitsDir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const templates = new WriterTemplates({ settingsStore: { data: { writerTemplates: [] } }, dataDir: os.tmpdir(), kitsDir });
  const listed = (await templates.list({ admin: false })).map((item) => item.id);
  for (const id of folders) {
    const meta = JSON.parse(await fs.readFile(path.join(kitsDir, id, 'template.json'), 'utf8'));
    assert.equal(meta.id, id);
    for (const key of ['name', 'venue', 'version', 'description', 'main', 'compiler']) assert.ok(typeof meta[key] === 'string' && meta[key], `${id}: ${key}`);
    assert.match(meta.license.checked, /^\d{4}-\d{2}-\d{2}$/, id);
    assert.match(meta.license.source, /^https:\/\//, id);
    assert.ok(meta.license.name, id);
    await fs.access(path.join(kitsDir, id, meta.license.file));
    assert.match(await fs.readFile(path.join(kitsDir, id, meta.main), 'utf8'), /^\s*\\documentclass/m, id);
    assert.ok(listed.includes(id), `${id} is listed`);
  }
});

test('README.md records a decision for every kit the design names', async () => {
  const readme = await fs.readFile(path.join(kitsDir, 'README.md'), 'utf8');
  for (const kit of ['IEEEtran', 'acmart', 'elsarticle', 'llncs', 'CVPR', 'NeurIPS', 'ICLR', 'ICML']) assert.match(readme, new RegExp(`\\| ${kit}\\b[^\\n]*\\| (Bundled|Admin upload only) \\|`), kit);
});
