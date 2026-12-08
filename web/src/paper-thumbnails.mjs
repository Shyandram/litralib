import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertPiSandbox, sandboxArgs, sandboxEnvironment } from './pi-sandbox.mjs';
import { jpegDimensions } from './slides-pdf.mjs';

const execute = promisify(execFile);
const THUMBNAIL_MAX_BYTES = 200_000;
const RETRY_AFTER_FAILURE = 6 * 60 * 60_000;

// Renders page 1 of a PDF to a small JPEG in the offline kernel sandbox, like slide figure crops.
export async function renderFirstPage(bytes, config, signal = AbortSignal.timeout(30_000)) {
  await assertPiSandbox(config);
  if (!Buffer.isBuffer(bytes) || bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('A readable PDF is required.');
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-thumbnail-'));
  try {
    await fs.chmod(workdir, 0o700);
    const input = path.join(workdir, 'paper.pdf');
    await fs.writeFile(input, bytes, { mode: 0o600 });
    const support = [];
    for (const item of ['/usr/share/poppler', '/usr/share/fonts', '/etc/fonts']) if (await fs.stat(item).catch(() => null)) support.push(item);
    const executable = '/usr/bin/pdftoppm';
    const args = await sandboxArgs({ executable, readable: support, writable: [workdir], offline: true });
    await execute('/usr/bin/prlimit', ['--as=805306368', '--cpu=20', '--fsize=4194304', '--nofile=64', '--', config.piSandboxCommand, ...args, executable,
      '-f', '1', '-l', '1', '-singlefile', '-scale-to', '480', '-hide-annotations', '-jpeg', '-jpegopt', 'quality=78', input, path.join(workdir, 'thumb')],
    { cwd: workdir, env: sandboxEnvironment(workdir), timeout: 20_000, maxBuffer: 1024 * 1024, signal, killSignal: 'SIGKILL' });
    const jpeg = await fs.readFile(path.join(workdir, 'thumb.jpg'));
    jpegDimensions(jpeg);
    if (jpeg.length > THUMBNAIL_MAX_BYTES) throw new Error('The thumbnail exceeds its size limit.');
    return jpeg;
  } finally {
    await fs.rm(workdir, { recursive: true, force: true });
  }
}

// First-page thumbnails for library cards. Renders run one at a time in the background and are cached
// on disk by paper and source, so the library list itself never waits for a PDF fetch or render.
export class PaperThumbnails {
  constructor({ dir, render, now = () => Date.now() }) {
    Object.assign(this, { dir, render, now });
    this.pending = new Map();
    this.failed = new Map();
    this.queue = Promise.resolve();
    this.closed = false;
  }
  file(paperId, fingerprint) {
    const digest = crypto.createHash('sha256').update(`${paperId}\n${fingerprint}`).digest('hex').slice(0, 32);
    return path.join(this.dir, `${digest}.jpg`);
  }
  // `source` = { fingerprint, load: () => Promise<Buffer> }. Resolves to the cached JPEG, or null while it is
  // being made or after a recent failure; waits at most `waitMs` for a render already in progress.
  async get(paperId, source, { waitMs = 0 } = {}) {
    const target = this.file(paperId, source.fingerprint);
    const cached = await fs.readFile(target).catch(() => null);
    if (cached) return cached;
    const key = target;
    if ((this.failed.get(key) ?? 0) > this.now()) return null;
    let task = this.pending.get(key);
    if (!task && !this.closed) {
      task = this.queue.then(async () => {
        if (this.closed) return null;
        const jpeg = await this.render(await source.load());
        await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
        const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
        await fs.writeFile(temporary, jpeg, { mode: 0o600 });
        await fs.rename(temporary, target);
        return jpeg;
      }).catch((error) => { this.failed.set(key, this.now() + (error?.status === 429 ? 60_000 : RETRY_AFTER_FAILURE)); return null; })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, task);
      this.queue = task;
    }
    if (!task || !waitMs) return null;
    return Promise.race([task, new Promise((resolve) => setTimeout(resolve, waitMs, null).unref?.())]);
  }
  close() { this.closed = true; }
}
