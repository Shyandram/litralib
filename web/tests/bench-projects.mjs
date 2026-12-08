import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createPaperlibServer } from '../src/server.mjs';
import { createSystemBackup, restoreSystemBackup } from '../src/system-backup.mjs';

const password = 'fixture-benchmark-password';
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-bench-projects-'));
const current = () => performance.now();
const duration = started => Math.round(current() - started);
const year = 2026;
const fixture = (index, weekly = false) => ({
  id: `cabbaded-0000-4000-8000-${String(index).padStart(12, '0')}`,
  title: `${index % 8 === 0 ? 'Optical microscopy' : 'Image restoration'} experiment ${index}`,
  authors: 'Ada Lovelace and Grace Hopper',
  abstract: 'A controlled, synthetic abstract for a literature survey benchmark. '.repeat(6),
  year: String(year - index % 8),
  arxiv: `2611.${String(10_000 + index)}`,
  published: '2026-11-07T08:00:00Z',
  ...(weekly ? { authors: ['Ada Lovelace', 'Grace Hopper'] } : {}),
});

try {
  for (const count of [1_000, 5_000, 20_000]) {
    const source = await createPaperlibServer({
      dataDir: path.join(directory, `source-${count}`), password,
      weekly: {
        now: () => Date.parse('2026-11-10T06:00:00Z'),
        search: async () => Array.from({ length: 100 }, (_, index) => fixture(index, true)),
        preflight: async () => { throw new Error('Fixture offline'); },
      },
    });
    const target = await createPaperlibServer({ dataDir: path.join(directory, `target-${count}`), password });
    try {
      await source.store.replaceSnapshot({ ...source.store.snapshot(), papers: Array.from({ length: count }, (_, index) => fixture(index)) });
      const project = await source.projects.create('admin', { title: 'Bench project' });
      await new Promise(resolve => source.server.listen(0, '127.0.0.1', resolve));
      const origin = `http://127.0.0.1:${source.server.address().port}`;
      const headers = { Origin: origin, 'Content-Type': 'application/json' };
      const signedIn = await fetch(origin + '/api/session', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password }) });
      headers.Cookie = signedIn.headers.get('set-cookie').split(';')[0];

      let started = current();
      const response = await fetch(`${origin}/api/projects/${project.id}/topics/${project.rootId}/search`, {
        method: 'POST', headers, body: JSON.stringify({ q: 'optical microscopy', sources: ['library'], limit: 20 }),
      });
      const body = await response.text(), searchMs = duration(started);
      if (!response.ok) throw new Error(body);
      const { total, results } = JSON.parse(body).data;

      started = current();
      await source.weekly.run().wait;
      const weeklyMs = duration(started);
      if ((await source.weekly.collection('2026-W45')).total !== 100) throw new Error('The archive is incomplete.');
      started = current();
      const backup = await createSystemBackup(source);
      const backupMs = duration(started);
      started = current();
      await restoreSystemBackup(backup, target);
      const restoreMs = duration(started);
      if (target.store.data.papers.length !== count) throw new Error('The restored library is incomplete.');
      console.log(JSON.stringify({ count, total, firstPage: results.length, searchMs, responseBytes: Buffer.byteLength(body),
        weeklyRecords: 100, weeklyMs, backupMs, backupBytes: Buffer.byteLength(JSON.stringify(backup)), restoreMs }));
    } finally { await source.close(); await target.close(); }
  }
} finally { await fs.rm(directory, { recursive: true, force: true }); }
