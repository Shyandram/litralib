import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PAPER_FIGURE_LIMIT } from './slides-figures.mjs';

const RETRY_AFTER_FAILURE = 6 * 60 * 60_000;
const DIGEST = /^[a-f0-9]{32}$/;

// The figures gallery of "About this paper": up to 12 original figure regions per paper and PDF (modelled on
// KeyFigures), made in the background one paper at a time and cached on disk as data/paper-figures/<digest>.json
// plus <digest>-<n>.jpg. The digest covers the paper and its PDF only, so a new PDF gets new figures and the old
// image addresses stop working. "No figure caption in this PDF" is cached too.
export class PaperFigures {
  constructor({ dir, render, now = () => Date.now() }) {
    Object.assign(this, { dir, render, now });
    this.pending = new Map();
    this.failed = new Map();
    this.queue = Promise.resolve();
    this.closed = false;
  }
  digest(paperId, sourceFingerprint) {
    return crypto.createHash('sha256').update(`paper-figures\n${paperId}\n${sourceFingerprint}`).digest('hex').slice(0, 32);
  }
  async read(digest) {
    const meta = await fs.readFile(path.join(this.dir, `${digest}.json`), 'utf8').then(JSON.parse).catch(() => null);
    if (!meta) return null;
    if (meta.none || !Array.isArray(meta.figures) || !meta.figures.length) return { status: 'none' };
    return { status: 'ready', digest, figures: meta.figures.map(({ n, page, label, caption }) => ({ n, page, label, caption })) };
  }
  // The JPEG of figure n (1-based) of that digest, or null.
  async image(digest, n) {
    if (!DIGEST.test(String(digest)) || !Number.isInteger(n) || n < 1 || n > PAPER_FIGURE_LIMIT) return null;
    return fs.readFile(path.join(this.dir, `${digest}-${n}.jpg`)).catch(() => null);
  }
  async write(digest, figures) {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const put = async (name, data) => {
      const target = path.join(this.dir, name), temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(temporary, data, { mode: 0o600 });
      await fs.rename(temporary, target);
    };
    const kept = (Array.isArray(figures) ? figures : []).filter((figure) => figure?.jpeg).slice(0, PAPER_FIGURE_LIMIT);
    // The images first, so metadata never points at a missing picture.
    for (const [index, figure] of kept.entries()) await put(`${digest}-${index + 1}.jpg`, figure.jpeg);
    await put(`${digest}.json`, JSON.stringify(kept.length
      ? { figures: kept.map((figure, index) => ({ n: index + 1, page: figure.page, label: figure.label, caption: figure.caption })) }
      : { none: true }));
  }
  // `source` = { fingerprint, load: () => Promise<Buffer> }. Resolves to { status: ready|none|pending|unavailable }.
  async get(paperId, source, { waitMs = 0 } = {}) {
    const digest = this.digest(paperId, source.fingerprint);
    const cached = await this.read(digest);
    if (cached) return cached;
    if ((this.failed.get(digest) ?? 0) > this.now()) return { status: 'unavailable' };
    let task = this.pending.get(digest);
    if (!task && !this.closed) {
      task = this.queue.then(async () => {
        if (this.closed) return { status: 'pending' };
        await this.write(digest, await this.render(await source.load()));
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
