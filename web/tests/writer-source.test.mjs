// Writer's AGPL source offer: /writer-source/ is public and serves only plain files directly inside its folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';

test('the Writer source folder is public, listed and cannot be escaped', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-source-'));
  const offer = path.join(dir, 'offer');
  await fs.mkdir(path.join(offer, 'nested'), { recursive: true });
  await fs.writeFile(path.join(offer, 'README.txt'), 'Build instructions\n');
  await fs.writeFile(path.join(offer, 'yarn.lock'), 'lock\n');
  await fs.writeFile(path.join(dir, 'secret.txt'), 'outside\n');
  await fs.symlink(path.join(dir, 'secret.txt'), path.join(offer, 'link.txt'));
  const run = async (writerSourceDir, check) => {
    const app = await createPaperlibServer({ dataDir: path.join(dir, 'data-' + Math.random()), password: 'writer-source-admin', writerSourceDir });
    try {
      await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
      await check(`http://127.0.0.1:${app.server.address().port}`);
    } finally { await app.close(); }
  };
  try {
    await run(offer, async (origin) => {
      const index = await fetch(origin + '/writer-source/');
      assert.equal(index.status, 200, 'no sign-in needed');
      const html = await index.text();
      assert.match(html, /AGPL/);
      assert.match(html, /href="\/writer-source\/README.txt"/);
      assert.doesNotMatch(html, /nested|link\.txt|secret/);
      const readme = await fetch(origin + '/writer-source/README.txt');
      assert.equal(readme.status, 200);
      assert.match(readme.headers.get('content-type'), /^text\/plain/);
      assert.equal(await readme.text(), 'Build instructions\n');
      for (const bad of ['link.txt', 'nested', '..%2Fsecret.txt', '%2e%2e/secret.txt', '.hidden', 'missing.txt']) assert.equal((await fetch(origin + '/writer-source/' + bad)).status, 404, bad);
      assert.ok([403, 405].includes((await fetch(origin + '/writer-source/README.txt', { method: 'POST' })).status), 'read-only');
    });
    await run('', async (origin) => assert.equal((await fetch(origin + '/writer-source/')).status, 404, 'off when unset'));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
