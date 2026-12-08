import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { parseWeeklyFeed, weeklySourceUrl } from './weekly-feeds.mjs';

const DAY = 86_400_000;
const REFRESH_INTERVAL = 6 * 60 * 60 * 1000;
const RETENTION = 16 * DAY;
const MAX_ITEMS = 500;

export class WeeklyFeedArchive {
  constructor({ file, now, readFeed }) {
    Object.assign(this, { file, now, readFeed });
    this.snapshots = new Map();
    this.queue = Promise.resolve();
  }

  async initialize() {
    try {
      const saved = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (saved.version === 1 && Array.isArray(saved.feeds)) {
        this.snapshots = new Map(saved.feeds.filter((pair) => Array.isArray(pair) && Array.isArray(pair[1]?.items)));
      }
    } catch { /* No usable feed cache yet. */ }
  }

  refresh(sources, options) {
    const run = this.queue.then(() => this.collect(sources, options));
    this.queue = run.catch(() => {});
    return run;
  }

  async collect(sources, { pool, signal, week, force = false }) {
    signal.throwIfAborted();
    const now = this.now();
    const urls = sources.map(weeklySourceUrl);
    const next = new Map(urls.filter((url) => this.snapshots.has(url)).map((url) => [url, this.snapshots.get(url)]));
    const due = urls.filter((url) => force || !next.has(url) || now - next.get(url).attemptedAt >= REFRESH_INTERVAL);
    await pool(due, async (url) => {
      signal.throwIfAborted();
      let items = [], ready = false;
      try {
        const feed = await this.readFeed(url, { signal });
        items = parseWeeklyFeed(feed.xml, feed.url);
        ready = true;
      } catch (error) {
        if (signal.aborted) throw error;
      }
      const retained = new Map();
      for (const item of [...(next.get(url)?.items ?? []), ...items]) {
        const time = Date.parse(item.published);
        if (time >= now - RETENTION && time <= now + DAY) {
          retained.set(JSON.stringify([item.url, item.published, item.discussion]), item);
        }
      }
      next.set(url, {
        attemptedAt: now, ready,
        items: [...retained.values()].sort((a, b) => b.published.localeCompare(a.published)).slice(0, MAX_ITEMS),
      });
    });
    signal.throwIfAborted();
    if (due.length || next.size !== this.snapshots.size) {
      this.snapshots = next;
      try { await this.persist(); }
      catch { console.error('Weekly research feed archive could not be saved.'); }
    }
    if (!week) return [];
    return sources.map(({ name }, index) => {
      const snapshot = next.get(urls[index]);
      const items = snapshot.items.filter(({ published }) => published >= week.startsAt && published < week.endsAt);
      return { name, status: snapshot.ready ? 'ready' : items.length ? 'cached' : 'unavailable', items };
    });
  }

  async persist() {
    const temp = this.file + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
    try {
      await fs.writeFile(temp, JSON.stringify({ version: 1, feeds: [...this.snapshots] }), { mode: 0o600 });
      await fs.rename(temp, this.file);
    } finally { await fs.rm(temp, { force: true }); }
  }
}
