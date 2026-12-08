import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const WEEK_ID = /^\d{4}-W\d{2}$/;
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export function weeklySource(entry) {
  const arxiv = clean(entry.arxiv, 40).toLowerCase();
  if (!/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})$/i.test(arxiv)) return null;
  const version = /^v\d+$/i.test(entry.version) ? entry.version : '';
  const identifier = arxiv + version;
  return {
    arxiv,
    version,
    title: clean(entry.title, 2000),
    authors: (Array.isArray(entry.authors) ? entry.authors : []).slice(0, 1000).map(name => clean(name, 500)).filter(Boolean),
    abstract: clean(entry.abstract, 64_000),
    published: entry.published,
    categories: (Array.isArray(entry.categories) ? entry.categories : []).slice(0, 32).map(category => clean(category, 40)).filter(Boolean),
    doi: clean(entry.doi, 500),
    journal: clean(entry.journal, 2000),
    url: `https://arxiv.org/abs/${identifier}`,
    pdfUrl: `https://arxiv.org/pdf/${identifier}`,
  };
}

export class WeeklyIntake {
  constructor(dir) { this.dir = path.join(dir, 'intake'); }

  file(week) {
    if (!WEEK_ID.test(week)) throw Object.assign(new Error('Choose a week such as 2026-W45.'), { status: 400 });
    return path.join(this.dir, `${week}.json`);
  }

  async read(week) {
    try { return JSON.parse(await fs.readFile(this.file(week), 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async save(archive) {
    const file = this.file(archive.week);
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, JSON.stringify(archive), { mode: 0o600 });
      await fs.rename(temp, file);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }

  async weeks() {
    try {
      return (await fs.readdir(this.dir)).map(name => name.replace(/\.json$/, '')).filter(name => WEEK_ID.test(name)).sort().reverse();
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async list(week, { q = '', offset = 0, limit = 50 } = {}) {
    const archive = await this.read(week);
    if (!archive) return null;
    const terms = clean(q, 500).toLowerCase().split(/\s+/).filter(Boolean);
    const { papers, ...info } = archive;
    const matching = papers.filter(paper => {
      if (!terms.length) return true;
      const haystack = [paper.title, ...paper.authors, paper.arxiv, paper.doi, paper.journal, paper.abstract].join(' ').toLowerCase();
      return terms.every(term => haystack.includes(term));
    }).sort((a, b) => b.published.localeCompare(a.published) || a.arxiv.localeCompare(b.arxiv));
    const start = Number.isSafeInteger(Number(offset)) ? Math.max(0, Number(offset)) : 0;
    const size = Math.max(1, Math.min(100, Math.trunc(Number(limit)) || 50));
    return { ...info, count: papers.length, total: matching.length, offset: start, papers: matching.slice(start, start + size) };
  }
}
