import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { assertPiSandbox, sandboxArgs, sandboxEnvironment } from './pi-sandbox.mjs';

// Typst only ever runs as the pinned 0.13.1 binary, inside the same prlimit + pi-sandbox --offline wrapper that
// math-renderer.mjs uses for MathJax and ImageMagick. Fonts come from /usr/share/fonts only.
export const TYPST_SHA256 = '61f743dccaaf7d763072ae046ad71f2303752e78d499d319043248f894602f45';
const FONTS = '/usr/share/fonts';
const TIMEOUT_MS = 30_000;
const verified = new Map();

const typstError = (code, message, detail) => Object.assign(new Error(message), { code }, detail === undefined ? {} : { detail });

async function sha256(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function typstReady(config) {
  try {
    if (!config?.typstCommand) return false;
    const file = path.resolve(config.typstCommand);
    const stat = await fs.stat(file);
    if (!stat.isFile()) return false;
    const cached = verified.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.ok;
    const ok = (await sha256(file)) === TYPST_SHA256;
    verified.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, ok });
    return ok;
  } catch { return false; }
}

export async function withTypstRoot(work) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-slides-'));
  try {
    await fs.chmod(root, 0o700);
    return await work(root);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

async function run({ root, typstArgs, config, signal, maxBuffer }) {
  if (!(await typstReady(config))) throw typstError('TYPST_UNAVAILABLE', 'Typst 0.13.1 is not installed or does not match the pinned build.');
  try { await assertPiSandbox(config); }
  catch { throw typstError('TYPST_UNAVAILABLE', 'The sandbox needed to run Typst is unavailable.'); }
  if (signal?.aborted) throw typstError('ABORT_ERR', 'Typst was cancelled.');
  const typst = path.resolve(config.typstCommand), tmp = path.resolve(root);
  const args = await sandboxArgs({ executable: typst, readable: [path.dirname(typst), FONTS], writable: [tmp], offline: true });
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/prlimit', ['--as=2147483648', '--cpu=20', '--fsize=67108864', '--nofile=256', '--', config.piSandboxCommand, ...args, typst, ...typstArgs, '--root', tmp, '--ignore-system-fonts', '--font-path', FONTS],
      { cwd: tmp, env: sandboxEnvironment(tmp), timeout: TIMEOUT_MS, maxBuffer, killSignal: 'SIGKILL', encoding: 'utf8', ...(signal ? { signal } : {}) },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        if (signal?.aborted || error.code === 'ABORT_ERR') return reject(typstError('ABORT_ERR', 'Typst was cancelled.'));
        if ((error.killed && error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') || error.signal === 'SIGXCPU') return reject(typstError('TYPST_TIMEOUT', 'Typst took too long and was stopped.'));
        reject(typstError('TYPST_FAILED', 'Typst could not compile the slides.', String(stderr || error.signal || error.code || '').slice(0, 600)));
      });
    child.stdin?.on('error', () => {}); child.stdin?.end();
  });
}

export async function compileTypst({ root, entry = 'deck.typ', output = 'deck.pdf', config, signal }) {
  const target = path.join(path.resolve(root), output);
  await run({ root, typstArgs: ['compile', path.join(path.resolve(root), entry), target], config, signal, maxBuffer: 4_000_000 });
  return fs.readFile(target);
}

export async function queryTypst({ root, entry = 'deck.typ', selector, config, signal }) {
  const stdout = await run({ root, typstArgs: ['query', path.join(path.resolve(root), entry), selector, '--field', 'value', '--format', 'json'], config, signal, maxBuffer: 16_000_000 });
  try { return JSON.parse(stdout); }
  catch { throw typstError('TYPST_FAILED', 'Typst returned unreadable metadata.', stdout.slice(0, 600)); }
}
