import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { test, before, after } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadConfig } from '../src/config.mjs';
import { TYPST_SHA256, typstReady, withTypstRoot, compileTypst, queryTypst } from '../src/slides-typst-runner.mjs';
const execute = promisify(execFile);
const MISSING = 'Typst 0.13.1 is not installed: put typst on PATH or set PAPERLIB_TYPST_COMMAND';
let directory, config;
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-typst-test-'));
  config = loadConfig({ piSandboxCommand: path.join(directory, 'sandbox'), dataDir: path.join(directory, 'data') });
  await execute('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', config.piSandboxCommand]);
});
after(async () => { await fs.rm(directory, { recursive: true, force: true }); });
const ready = async () => assert.equal(await typstReady(config), true, MISSING);
const write = (root, source, name = 'deck.typ') => fs.writeFile(path.join(root, name), source);

test('the default Typst path is the pinned tools directory (unless PAPERLIB_TYPST_COMMAND is set) and the hash is pinned', () => {
  assert.match(TYPST_SHA256, /^[0-9a-f]{64}$/);
  assert.equal(config.typstCommand, process.env.PAPERLIB_TYPST_COMMAND ?? path.resolve(config.webRoot, '../../tools/typst-0.13.1/typst'));
  assert.equal(loadConfig({ typstCommand: '/x/typst' }).typstCommand, '/x/typst');
});

test('typstReady is true for the pinned binary and false for a copy with one byte changed', async () => {
  await ready();
  const copy = path.join(directory, 'typst-copy');
  const bytes = await fs.readFile(config.typstCommand);
  bytes[bytes.length - 1] ^= 0xff;
  await fs.writeFile(copy, bytes, { mode: 0o755 });
  assert.equal(await typstReady({ typstCommand: copy }), false);
  assert.equal(await typstReady({ typstCommand: path.join(directory, 'absent') }), false);
  assert.equal(await typstReady({ typstCommand: directory }), false);
  assert.equal(await typstReady({}), false);
});

test('compileTypst builds a one-page 1920x1080 PDF inside the sandbox', async () => {
  await ready();
  const pdf = await withTypstRoot(async root => {
    await write(root, '#set page(width: 1920pt, height: 1080pt)\nHello 中文');
    return compileTypst({ root, config });
  });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const file = path.join(directory, 'out.pdf');
  await fs.writeFile(file, pdf);
  const { stdout } = await execute('pdfinfo', [file]);
  assert.match(stdout, /Page size:\s+1920 x 1080 pts/);
  assert.match(stdout, /Pages:\s+1\b/);
});

test('compileTypst cannot read outside the root', async () => {
  await ready();
  await withTypstRoot(async root => {
    await write(root, '#read("/etc/passwd")');
    await assert.rejects(compileTypst({ root, config }), error => error.code === 'TYPST_FAILED' && typeof error.detail === 'string' && error.detail.length <= 600);
  });
});

test('compileTypst reports a syntax error as TYPST_FAILED with stderr detail', async () => {
  await ready();
  await withTypstRoot(async root => {
    await write(root, '#let = (');
    await assert.rejects(compileTypst({ root, config }), error => error.code === 'TYPST_FAILED' && /error/.test(error.detail));
  });
});

test('queryTypst returns placed metadata', async () => {
  await ready();
  const result = await withTypstRoot(async root => {
    await write(root, '#metadata((n: 1, share: 0.6)) <slide-metrics>');
    return queryTypst({ root, selector: '<slide-metrics>', config });
  });
  assert.deepEqual(result, [{ n: 1, share: 0.6 }]);
});

test('compileTypst rejects with ABORT_ERR when aborted and leaves no root behind', async () => {
  await ready();
  const controller = new AbortController();
  let seen;
  await assert.rejects(withTypstRoot(async root => {
    seen = root;
    await write(root, '#set page(width: 1920pt, height: 1080pt)\nHello');
    const promise = compileTypst({ root, config, signal: controller.signal });
    controller.abort();
    return promise;
  }), error => error.code === 'ABORT_ERR');
  assert.ok(seen);
  await assert.rejects(fs.stat(seen), { code: 'ENOENT' });
});

test('compileTypst kills a running compile when aborted and leaves no process or root behind', async () => {
  await ready();
  const controller = new AbortController();
  let seen, started;
  await assert.rejects(withTypstRoot(async root => {
    seen = root;
    await write(root, '#set page(width: 1920pt, height: 1080pt)\n#for i in range(100000) [#lorem(200) #pagebreak()]');
    started = Date.now();
    setTimeout(() => controller.abort(), 1000);
    return compileTypst({ root, config, signal: controller.signal });
  }), error => error.code === 'ABORT_ERR');
  assert.ok(Date.now() - started < 10_000, 'abort must not wait for the 30 s timeout');
  await assert.rejects(fs.stat(seen), { code: 'ENOENT' });
  await assert.rejects(execute('pgrep', ['-f', seen]), error => error.code === 1, 'no process may still reference the root');
});

test('a root is private (0700) and removed even when the work throws', async () => {
  let seen;
  await assert.rejects(withTypstRoot(async root => { seen = root; assert.equal((await fs.stat(root)).mode & 0o777, 0o700); assert.match(path.basename(root), /^litralib-slides-/); throw new Error('boom'); }), /boom/);
  await assert.rejects(fs.stat(seen), { code: 'ENOENT' });
});

test('compileTypst reports TYPST_UNAVAILABLE for a missing binary', async () => {
  await withTypstRoot(async root => {
    await write(root, 'Hello');
    await assert.rejects(compileTypst({ root, config: { ...config, typstCommand: path.join(directory, 'absent') } }), { code: 'TYPST_UNAVAILABLE' });
    await assert.rejects(queryTypst({ root, selector: '<x>', config: { ...config, typstCommand: path.join(directory, 'absent') } }), { code: 'TYPST_UNAVAILABLE' });
  });
});

test('compileTypst reports TYPST_UNAVAILABLE when the sandbox is missing', async () => {
  await ready();
  await withTypstRoot(async root => {
    await write(root, 'Hello');
    await assert.rejects(compileTypst({ root, config: { ...config, piSandboxCommand: '/missing/sandbox' } }), { code: 'TYPST_UNAVAILABLE' });
  });
});
