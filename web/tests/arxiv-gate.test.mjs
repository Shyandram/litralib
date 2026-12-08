// The shared arXiv gate (contract v1.1), checked offline in throwaway directories: no arXiv request is made.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createArxivGate } from '../src/arxiv-gate.mjs';

const gateModule = fileURLToPath(new URL('../src/arxiv-gate.mjs', import.meta.url));
const gateDir = async () => fs.mkdtemp(path.join(os.tmpdir(), 'arxiv-gate-'));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check, ms = 3000) => { const end = Date.now() + ms; while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); return check(); };

// A separate Node process that makes `count` gated "requests" and prints one JSON line per event.
function client(dir, script) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createArxivGate } from ${JSON.stringify(gateModule)};
    const gate = createArxivGate({ dir: process.env.GATE });
    const say = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
    ${script}
  `], { env: { ...process.env, GATE: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
  const events = [];
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let at; (at = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(at + 1)) events.push(JSON.parse(buffer.slice(0, at)));
  });
  const exited = new Promise((resolve) => child.once('close', resolve));
  return { child, events, exited };
}

test('two processes take turns, one request at a time and 3 s apart', { timeout: 40_000 }, async () => {
  const dir = await gateDir();
  const script = `for (let i = 0; i < 2; i += 1) await gate.run(async () => { const start = Date.now(); await new Promise((r) => setTimeout(r, 150)); say({ start, end: Date.now() }); });`;
  const a = client(dir, script), b = client(dir, script);
  assert.deepEqual(await Promise.all([a.exited, b.exited]), [0, 0]);
  const runs = [...a.events, ...b.events].sort((x, y) => x.start - y.start);
  assert.equal(runs.length, 4);
  for (let i = 1; i < runs.length; i += 1) {
    assert.ok(runs[i].start >= runs[i - 1].end, 'requests never overlap');
    assert.ok(runs[i].start - runs[i - 1].end >= 2990, `3 s between a finish and the next start (got ${runs[i].start - runs[i - 1].end} ms)`);
  }
  assert.match(await fs.readFile(path.join(dir, 'arxiv.last'), 'utf8'), /^\d{13}\n$/);
  const lock = await fs.stat(path.join(dir, 'arxiv.lock'));
  assert.equal(lock.mode & 0o777, 0o600);
  assert.equal(lock.size, 0, 'nothing is written to the lock file');
});

test('a holder killed mid-request frees the gate, and the next request still waits 3 s after taking it', { timeout: 20_000 }, async () => {
  const dir = await gateDir();
  const holder = client(dir, `await gate.run(async () => { say({ admitted: Date.now() }); await new Promise(() => {}); }, { onAdmitted: ({ helperPid }) => say({ helperPid }) });`);
  assert.ok(await until(() => holder.events.some((event) => event.admitted), 8000), 'the holder was admitted');
  const inode = (await fs.stat(path.join(dir, 'arxiv.lock'))).ino;
  holder.child.kill('SIGKILL');
  await holder.exited;
  const { helperPid } = holder.events.find((event) => event.helperPid);
  assert.ok(await until(() => !alive(helperPid)), 'the dead holder’s lock helper exits by itself');
  await assert.rejects(fs.access(path.join(dir, 'arxiv.last')), 'the killed holder never stamped');

  let acquiredAt = 0, started = 0;
  const value = await createArxivGate({ dir }).run(async (signal) => { started = Date.now(); assert.equal(signal.aborted, false); return 'ok'; }, { onAdmitted: (info) => { acquiredAt = info.acquiredAt; } });
  assert.equal(value, 'ok');
  assert.ok(started - acquiredAt >= 2990, `waited ${started - acquiredAt} ms after taking the lock`);
  assert.equal((await fs.stat(path.join(dir, 'arxiv.lock'))).ino, inode, 'the lock file is never replaced');
});

test('waiting for a busy gate can be cancelled or time out, and only our own helper is stopped', { timeout: 20_000 }, async () => {
  const dir = await gateDir();
  const gate = createArxivGate({ dir });
  await gate.run(async () => {}); // creates arxiv.lock
  // -o: flock itself holds the lock (not `sleep`), so killing it really frees the gate.
  const other = spawn('/usr/bin/flock', ['-o', '-x', path.join(dir, 'arxiv.lock'), 'sleep', '30'], { stdio: 'ignore', detached: true });
  const otherExited = new Promise((resolve) => other.once('close', resolve));
  await new Promise((r) => setTimeout(r, 200));
  try {
    const controller = new AbortController();
    let called = false;
    setTimeout(() => controller.abort(new Error('caller gave up')), 300);
    const began = Date.now();
    await assert.rejects(gate.run(async () => { called = true; }, { signal: controller.signal }), /caller gave up/);
    assert.ok(Date.now() - began < 2000, 'cancellation is prompt');

    await assert.rejects(gate.run(async () => { called = true; }, { deadline: 1000 }), (error) => error.code === 'ARXIV_GATE_BUSY');
    assert.equal(called, false, 'nothing ran without the lock');
    assert.ok(alive(other.pid), 'the other holder was left alone');
  } finally { process.kill(-other.pid, 'SIGKILL'); await otherExited; } // its own process group: flock and sleep
  // The gate is free now, but the 3 s delay after taking it still counts against the deadline.
  await assert.rejects(gate.run(async () => {}, { deadline: 1000 }), (error) => error.code === 'ARXIV_GATE_BUSY');
  assert.equal(await gate.run(async () => 'admitted', { deadline: 5000 }), 'admitted');
});

test('a lock helper that cannot start fails promptly as unavailable', { timeout: 10_000 }, async () => {
  const dir = await gateDir();
  const began = Date.now();
  await assert.rejects(createArxivGate({ dir, flock: '/nonexistent/flock' }).run(async () => { throw new Error('ran'); }), (error) => error.code === 'ARXIV_GATE_UNAVAILABLE');
  assert.ok(Date.now() - began < 2000);
});

test('a lock helper that dies during the request aborts it and never returns success', { timeout: 20_000 }, async () => {
  const dir = await gateDir();
  let seen, helperPid;
  await assert.rejects(createArxivGate({ dir }).run(async (signal) => {
    seen = signal;
    spawn('pkill', ['-KILL', '-P', String(helperPid)]); // kill only the `cat` under our own flock
    await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  }, { onAdmitted: (info) => { helperPid = info.helperPid; } }), /lock was lost/);
  assert.equal(seen.aborted, true);
  await assert.rejects(fs.access(path.join(dir, 'arxiv.last')), 'no stamp without the lock');
});

test('a failed request is stamped too, then the error is passed on', { timeout: 20_000 }, async () => {
  const dir = await gateDir();
  await assert.rejects(createArxivGate({ dir }).run(async () => { throw new Error('HTTP 503'); }), /HTTP 503/);
  assert.match(await fs.readFile(path.join(dir, 'arxiv.last'), 'utf8'), /^\d{13}\n$/);
  // An empty state file means first use.
  await fs.writeFile(path.join(dir, 'arxiv.last'), '');
  assert.equal(await createArxivGate({ dir }).run(async () => 'first'), 'first');
});

test('unsafe directories and files are refused, never repaired', { timeout: 20_000 }, async () => {
  const refused = (error) => error.code === 'ARXIV_GATE_UNAVAILABLE';
  const neverRun = async () => { throw new Error('ran'); };
  await assert.rejects(createArxivGate({ dir: 'relative/gate' }).run(neverRun), refused);
  await assert.rejects(createArxivGate({ dir: path.join(os.tmpdir(), 'arxiv-gate-missing-dir') }).run(neverRun), refused);

  const open = await gateDir();
  await fs.chmod(open, 0o755);
  await assert.rejects(createArxivGate({ dir: open }).run(neverRun), refused);
  assert.equal((await fs.stat(open)).mode & 0o777, 0o755, 'mode left as it was');

  const real = await gateDir(), link = `${real}-link`;
  await fs.symlink(real, link);
  await assert.rejects(createArxivGate({ dir: link }).run(neverRun), refused);

  const loose = await gateDir();
  await fs.writeFile(path.join(loose, 'arxiv.lock'), '', { mode: 0o644 });
  await fs.chmod(path.join(loose, 'arxiv.lock'), 0o644);
  await assert.rejects(createArxivGate({ dir: loose }).run(neverRun), refused);
  assert.equal((await fs.stat(path.join(loose, 'arxiv.lock'))).mode & 0o777, 0o644);

  const linked = await gateDir();
  await fs.writeFile(path.join(linked, 'elsewhere'), '1\n', { mode: 0o600 });
  await fs.symlink(path.join(linked, 'elsewhere'), path.join(linked, 'arxiv.last'));
  await assert.rejects(createArxivGate({ dir: linked }).run(neverRun), refused);

  const garbled = await gateDir();
  await fs.writeFile(path.join(garbled, 'arxiv.last'), 'soon\n', { mode: 0o600 });
  await assert.rejects(createArxivGate({ dir: garbled }).run(neverRun), refused);
  assert.equal(await fs.readFile(path.join(garbled, 'arxiv.last'), 'utf8'), 'soon\n', 'bad state is left for a person to look at');
});

test('unset, the gate paces this process alone', { timeout: 20_000 }, async () => {
  const gate = createArxivGate({ dir: '' });
  assert.equal(gate.shared, false);
  const starts = [];
  await Promise.all([1, 2].map(() => gate.run(async () => { starts.push(Date.now()); })));
  assert.ok(starts[1] - starts[0] >= 2990);
});

test('library arXiv searches go through the configured gate, with the request signal passed to fetch', { timeout: 20_000 }, async () => {
  const dir = await gateDir();
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push({ host: new URL(url).host, signal: options.signal, agent: options.headers['User-Agent'] });
    return new Response('<feed></feed>', { status: 200 });
  };
  process.env.PAPERLIB_ARXIV_GATE_DIR = dir;
  try {
    const { arxivSearchPage } = await import('../src/metadata-plugins.mjs');
    assert.deepEqual(await arxivSearchPage('cat:cs.CV', { max: 1 }), []);
  } finally { globalThis.fetch = realFetch; delete process.env.PAPERLIB_ARXIV_GATE_DIR; }
  assert.equal(seen.length, 1);
  assert.equal(seen[0].host, 'export.arxiv.org');
  assert.ok(seen[0].signal instanceof AbortSignal);
  assert.equal(seen[0].agent, 'PaperlibPrivateWeb/0.4 (personal research library)');
  assert.match(await fs.readFile(path.join(dir, 'arxiv.last'), 'utf8'), /^\d{13}\n$/);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['arxiv.last', 'arxiv.lock'], 'no temp files or query text left behind');
});
