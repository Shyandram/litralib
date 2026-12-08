// One arXiv gate for the whole host, shared with Writer through a file contract (CLAUDE-CODEX-DECISION.md,
// "arXiv shared-file contract v1.1"). arXiv's terms allow one connection at a time and 3 seconds between
// requests across everything the operator runs, so LitraLib and Writer take the same exclusive flock(2) on
// <PAPERLIB_ARXIV_GATE_DIR>/arxiv.lock for each request and keep the last finish time in arxiv.last.
//
// Per request: take the lock (within the caller's deadline), wait until max(acquired + 3 s, last finish + 3 s),
// make one request while holding it, stamp the finish time (success or failure), release. The lock file is
// never removed or replaced; arxiv.last holds one decimal epoch-millisecond line. Neither file, nor the helper's
// arguments, ever contain a query or identifier. Unset, the gate falls back to this process's own pacing.
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export const ARXIV_SPACING_MS = 3000;
const fail = (message, code = 'ARXIV_GATE_UNAVAILABLE') => Object.assign(new Error(message), { code, status: 503 });
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) { reject(signal.reason); return; }
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, Math.max(0, ms));
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  signal.addEventListener('abort', stop, { once: true });
});

// A configured directory must be canonical, ours and private; its files regular, ours and 0600.
async function checkDirectory(dir) {
  if (!path.isAbsolute(dir)) throw fail('The arXiv gate directory must be an absolute path.');
  let info;
  try { info = await fs.lstat(dir); } catch { throw fail('The arXiv gate directory does not exist.'); }
  if (info.isSymbolicLink() || !info.isDirectory()) throw fail('The arXiv gate directory must be a real directory, not a link.');
  if (await fs.realpath(dir) !== path.resolve(dir)) throw fail('The arXiv gate directory path must be canonical.');
  if (info.uid !== process.getuid()) throw fail('The arXiv gate directory must belong to this service user.');
  if (info.mode & 0o077) throw fail('The arXiv gate directory must be private (0700).');
}
async function checkFile(file, { create }) {
  let info;
  try { info = await fs.lstat(file); }
  catch (error) {
    if (error.code !== 'ENOENT') throw fail('The arXiv gate files could not be checked.');
    if (!create) return false;
    try {
      const handle = await fs.open(file, fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
      await handle.close();
    } catch (createError) { if (createError.code !== 'EEXIST') throw fail('The arXiv gate lock file could not be created.'); }
    info = await fs.lstat(file);
  }
  if (info.isSymbolicLink() || !info.isFile()) throw fail('The arXiv gate files must be regular files, not links.');
  if (info.uid !== process.getuid()) throw fail('The arXiv gate files must belong to this service user.');
  if ((info.mode & 0o777) !== 0o600) throw fail('The arXiv gate files must be 0600.');
  return true;
}

// Holds the exclusive lock in a small helper process: it prints "locked" once it has the lock and keeps it
// until its stdin closes, or until this process dies (the pipe closes), so a crash cannot wedge the gate.
function lockHelper(flock, lockFile, waitSeconds) {
  const child = spawn(flock, ['-x', '-w', String(waitSeconds), lockFile, 'sh', '-c', 'echo locked; exec cat'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const exited = new Promise((resolve) => {
    child.once('close', (code, signal) => resolve({ code, signal }));
    child.once('error', () => resolve({ code: null, signal: null })); // could not start: nothing to wait for
  });
  const locked = new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; if (out.includes('locked')) resolve(); });
    child.once('error', () => reject(fail('The arXiv gate lock helper could not start.')));
    exited.then(() => reject(fail('arXiv is busy; try again in a moment.', 'ARXIV_GATE_BUSY')));
  });
  child.stdin.on('error', () => {});
  return { child, locked, exited };
}

export function createArxivGate({ dir = process.env.PAPERLIB_ARXIV_GATE_DIR || '', flock = '/usr/bin/flock', spacing = ARXIV_SPACING_MS, now = () => Date.now() } = {}) {
  // Not configured (development and tests): this process's own queue, 3 s between request starts.
  if (!dir) {
    let queue = Promise.resolve(), last = 0;
    return {
      shared: false,
      run(operation, { signal } = {}) {
        const task = queue.catch(() => {}).then(async () => {
          await sleep(last + spacing - now(), signal ?? new AbortController().signal);
          last = now();
          return operation(signal);
        });
        queue = task;
        return task;
      },
    };
  }
  const lockFile = path.join(dir, 'arxiv.lock'), lastFile = path.join(dir, 'arxiv.last');
  async function readLast() {
    if (!await checkFile(lastFile, { create: false })) return 0;
    let text;
    try {
      const handle = await fs.open(lastFile, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      try { text = await handle.readFile('utf8'); } finally { await handle.close(); }
    } catch { throw fail('The arXiv gate state could not be read.'); }
    if (!text.trim()) return 0;
    if (!/^\d{1,16}\n?$/.test(text)) throw fail('The arXiv gate state is unreadable.');
    return Number(text);
  }
  async function stamp() {
    const temp = path.join(dir, `.arxiv.last.${process.pid}.${crypto.randomUUID()}`);
    try {
      const handle = await fs.open(temp, fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
      try { await handle.writeFile(`${now()}\n`); } finally { await handle.close(); }
      await checkFile(lastFile, { create: false });
      await fs.rename(temp, lastFile);
    } catch { await fs.rm(temp, { force: true }); throw fail('The arXiv gate could not record the request.'); }
  }
  return {
    shared: true,
    // `deadline` covers waiting for the gate and the spacing delay only; the request's own timeout starts
    // when `operation(signal)` is called. `signal` cancels at any point.
    async run(operation, { deadline = 60_000, signal, onAdmitted } = {}) {
      await checkDirectory(dir);
      await checkFile(lockFile, { create: true });
      const waiting = AbortSignal.any([AbortSignal.timeout(deadline), ...(signal ? [signal] : [])]);
      const helper = lockHelper(flock, lockFile, Math.max(1, Math.ceil(deadline / 1000)));
      const lost = new AbortController();
      let released = false;
      helper.exited.then(() => { if (!released) lost.abort(fail('The arXiv gate lock was lost.')); });
      const release = async () => { released = true; helper.child.stdin.end(); await helper.exited; };
      // flock hands its lock to `cat`, so ending stdin is what lets go once the lock is held; SIGTERM stops a
      // flock that is still waiting. Only this call's own helper is touched.
      const kill = async () => { released = true; helper.child.stdin.end(); helper.child.kill('SIGTERM'); await helper.exited; };
      // 1. Wait for the lock, within the deadline.
      try {
        await Promise.race([helper.locked, new Promise((_, reject) => {
          if (waiting.aborted) reject(waiting.reason);
          waiting.addEventListener('abort', () => reject(waiting.reason), { once: true });
        })]);
      } catch (error) {
        await kill();
        throw error?.name === 'TimeoutError' ? fail('arXiv is busy; try again in a moment.', 'ARXIV_GATE_BUSY') : error;
      }
      const acquiredAt = now();
      // 2. The spacing delay: 3 s after the last finish, and at least 3 s after taking the lock (a holder
      //    killed before it could stamp must not let the next request go straight away).
      try {
        const last = await readLast();
        await sleep(Math.max(acquiredAt + spacing, last + spacing) - now(), AbortSignal.any([waiting, lost.signal]));
      } catch (error) {
        await kill();
        throw error?.name === 'TimeoutError' ? fail('arXiv is busy; try again in a moment.', 'ARXIV_GATE_BUSY') : error;
      }
      onAdmitted?.({ helperPid: helper.child.pid, acquiredAt });
      // 3. One request while holding the lock; losing the lock aborts it.
      const requestSignal = AbortSignal.any([lost.signal, ...(signal ? [signal] : [])]);
      let result, failure, ok = false;
      try { result = await operation(requestSignal); ok = true; } catch (error) { failure = error; }
      // 4. Stamp the finish (success or failure), then release. A lost lock or a failed stamp is never success.
      try {
        if (lost.signal.aborted) throw lost.signal.reason;
        await stamp();
      } catch (error) { await kill(); throw error; }
      await release();
      if (!ok) throw failure;
      return result;
    },
  };
}
