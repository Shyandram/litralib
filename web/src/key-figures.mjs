import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const RETRY_AFTER_FAILURE = 6 * 60 * 60_000;
const DIGEST = /^[a-f0-9]{32}$/;

// The paper page's overview figure: one original figure region per paper, PDF and insight version, made in
// the background one at a time (like card thumbnails) and cached on disk with its label and caption.
// "No figure caption in this PDF" is cached too, so it is not retried on every visit.
export class KeyFigures {
  constructor({ dir, render, now = () => Date.now() }) {
    Object.assign(this, { dir, render, now });
    this.pending = new Map();
    this.failed = new Map();
    this.queue = Promise.resolve();
    this.closed = false;
  }
  digest(paperId, sourceFingerprint, summaryFingerprint) {
    return crypto.createHash('sha256').update(`${paperId}\n${sourceFingerprint}\n${summaryFingerprint}`).digest('hex').slice(0, 32);
  }
  async read(digest) {
    const meta = await fs.readFile(path.join(this.dir, `${digest}.json`), 'utf8').then(JSON.parse).catch(() => null);
    if (!meta) return null;
    if (meta.none) return { status: 'none' };
    return { status: 'ready', digest, figure: { page: meta.page, label: meta.label, caption: meta.caption } };
  }
  async image(digest) {
    if (!DIGEST.test(String(digest))) return null;
    return fs.readFile(path.join(this.dir, `${digest}.jpg`)).catch(() => null);
  }
  async write(digest, figure) {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const put = async (name, data) => {
      const target = path.join(this.dir, name), temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(temporary, data, { mode: 0o600 });
      await fs.rename(temporary, target);
    };
    // The image first, so metadata never points at a missing picture.
    if (figure) await put(`${digest}.jpg`, figure.jpeg);
    await put(`${digest}.json`, JSON.stringify(figure ? { page: figure.page, label: figure.label, caption: figure.caption } : { none: true }));
  }
  // `source` = { fingerprint, load: () => Promise<Buffer> }. Resolves to { status: ready|none|pending|unavailable }.
  async get(paperId, source, summary, summaryFingerprint, { waitMs = 0 } = {}) {
    const digest = this.digest(paperId, source.fingerprint, summaryFingerprint);
    const cached = await this.read(digest);
    if (cached) return cached;
    if ((this.failed.get(digest) ?? 0) > this.now()) return { status: 'unavailable' };
    let task = this.pending.get(digest);
    if (!task && !this.closed) {
      task = this.queue.then(async () => {
        if (this.closed) return { status: 'pending' };
        const figure = await this.render(await source.load(), summary);
        await this.write(digest, figure);
        return this.read(digest);
      }).catch((error) => { this.failed.set(digest, this.now() + (error?.status === 429 ? 60_000 : RETRY_AFTER_FAILURE)); return { status: 'unavailable' }; })
        .finally(() => this.pending.delete(digest));
      this.pending.set(digest, task);
      this.queue = task;
    }
    if (!task || !waitMs) return { status: 'pending' };
    return Promise.race([task, new Promise((resolve) => setTimeout(resolve, waitMs, { status: 'pending' }).unref?.())]);
  }
  close() { this.closed = true; }
}
