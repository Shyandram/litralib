// Magazine files: <dir>/<YYYY-MM>/draft.json, r<N>.json (never rewritten, except to withdraw a figure), their
// .index.json, figures/<sha256>.jpg, and progress.json with each account's reading positions and reader settings.
// Issues are read from disk each time: the command line publishes while the server runs.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MAGAZINE_ID, validateIndex, validateIssue } from './magazine-format.mjs';

const SHA = /^[a-f0-9]{64}$/, NODE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/, ACCOUNT = /^[A-Za-z0-9_-]{1,80}$/;
const MODES = ['pages', 'scroll'], MAX_POSITIONS = 120;
const fail = (message, code, status = 400, extra = {}) => Object.assign(new Error(message), { status, code, ...extra });
const defaults = () => ({ positions: {}, settings: { fontStep: 2, mode: 'pages' } });
const absent = (error) => { if (error.code === 'ENOENT') return null; throw error; };
export const isJpeg = (bytes) => bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

export async function writeFileSafely(file, data, { exclusive = false } = {}) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, data, { mode: 0o600 });
    // link() refuses an existing name, so two publishers cannot both write the same revision.
    if (exclusive) await fs.link(temp, file); else await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }); }
}

function cleanSettings(value) {
  if (!value || typeof value !== 'object' || !Number.isInteger(value.fontStep) || value.fontStep < 0 || value.fontStep > 4 || !MODES.includes(value.mode)) throw fail('Choose a listed reader setting.', 'MAGAZINE_SETTINGS_INVALID');
  return { fontStep: value.fontStep, mode: value.mode };
}
function cleanPosition(value) {
  const at = Date.parse(value?.at);
  if (!NODE_ID.test(value?.sectionId ?? '') || !NODE_ID.test(value?.blockId ?? '') || !Number.isFinite(at)) throw fail('That reading position is not valid.', 'MAGAZINE_POSITION_INVALID');
  return { sectionId: value.sectionId, blockId: value.blockId, at: new Date(at).toISOString() };
}
export function cleanProgress(value) {
  if (value?.version !== 1 || !value.accounts || typeof value.accounts !== 'object') throw fail('The magazine reading positions are invalid.', 'MAGAZINE_INVALID');
  const accounts = Object.create(null);
  for (const [id, entry] of Object.entries(value.accounts)) {
    if (!ACCOUNT.test(id) || id in Object.prototype) throw fail('The magazine reading positions are invalid.', 'MAGAZINE_INVALID');
    accounts[id] = { settings: cleanSettings(entry?.settings), positions: Object.fromEntries(Object.entries(entry.positions ?? {}).slice(-MAX_POSITIONS).map(([issue, position]) => {
      if (!MAGAZINE_ID.test(issue)) throw fail('The magazine reading positions are invalid.', 'MAGAZINE_INVALID');
      return [issue, cleanPosition(position)];
    })) };
  }
  return { version: 1, accounts };
}

export class MagazineStore {
  constructor({ dir, now = () => Date.now() }) {
    Object.assign(this, { dir, now });
    this.data = { version: 1, accounts: Object.create(null) };
    this.queue = Promise.resolve();
  }

  async initialize() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    this.data = { version: 1, accounts: Object.create(null) };
    const raw = await fs.readFile(path.join(this.dir, 'progress.json'), 'utf8').catch(absent);
    if (raw === null) return;
    try { this.data = cleanProgress(JSON.parse(raw)); } catch (error) { console.warn('Magazine reading positions were not read:', error.message); }
  }

  #file(id, name) { return path.join(this.dir, id, name); }
  async #json(id, name) {
    const raw = await fs.readFile(this.#file(id, name), 'utf8').catch(absent);
    return raw === null ? null : JSON.parse(raw);
  }
  async revisions(id) {
    if (!MAGAZINE_ID.test(id)) return [];
    const names = await fs.readdir(path.join(this.dir, id)).catch(() => []);
    return names.map((name) => Number(/^r([1-9]\d{0,3})\.json$/.exec(name)?.[1])).filter(Boolean).sort((a, b) => a - b);
  }
  async #name(id, { revision, draft } = {}) {
    if (typeof id !== 'string' || !MAGAZINE_ID.test(id)) return null;
    if (draft) return 'draft';
    const all = await this.revisions(id);
    const wanted = revision === undefined ? all.at(-1) : revision;
    return all.includes(wanted) ? `r${wanted}` : null;
  }
  async read(id, which) {
    const name = await this.#name(id, which);
    const value = name && await this.#json(id, `${name}.json`);
    return value ? validateIssue(value) : null;
  }
  async index(id, which) {
    const name = await this.#name(id, which);
    const value = name && await this.#json(id, `${name}.index.json`);
    return value ? validateIndex(value) : null;
  }
  async figure(id, sha256) {
    if (!MAGAZINE_ID.test(id) || !SHA.test(sha256)) return null;
    return fs.readFile(this.#file(id, `figures/${sha256}.jpg`)).catch(absent);
  }
  async ids() { return (await fs.readdir(this.dir).catch(() => [])).filter((name) => MAGAZINE_ID.test(name)).sort().reverse(); }
  async issues() {
    const found = await Promise.all((await this.ids()).map((id) => this.read(id).catch((error) => { console.warn(`Magazine ${id} was not read:`, error.message); return null; })));
    return found.filter(Boolean).map(({ id, revision, coverDate, cover, publishedAt }) => ({ id, revision, coverDate, title: cover.title, publishedAt }));
  }
  async drafts() {
    const found = await Promise.all((await this.ids()).map((id) => this.read(id, { draft: true }).catch(() => null)));
    return found.filter(Boolean).map(({ id, cover }) => ({ id, title: cover.title }));
  }

  async saveDraft(value, indexValue, figures) {
    const issue = validateIssue({ ...value, revision: 0, publishedAt: '', approvedBy: '', corrections: [] }), index = validateIndex(indexValue);
    if (index.id !== issue.id) throw fail('The index belongs to another issue.', 'MAGAZINE_INVALID', 400, { path: 'index.id' });
    const files = new Map();
    for (const [key, figure] of Object.entries(issue.figures)) {
      if (figure.withdrawn) continue;
      const bytes = figures.get(figure.sha256);
      if (!bytes || !isJpeg(bytes) || crypto.createHash('sha256').update(bytes).digest('hex') !== figure.sha256) throw fail(`figures.${key}: needs a JPEG file named by its SHA-256.`, 'MAGAZINE_INVALID', 400, { path: `figures.${key}` });
      files.set(figure.sha256, bytes);
    }
    for (const [sha256, bytes] of files) await writeFileSafely(this.#file(issue.id, `figures/${sha256}.jpg`), bytes);
    await writeFileSafely(this.#file(issue.id, 'draft.index.json'), JSON.stringify(index));
    await writeFileSafely(this.#file(issue.id, 'draft.json'), JSON.stringify(issue));
    return issue;
  }

  async publish(id, { approvedBy, note = '' } = {}) {
    if (typeof approvedBy !== 'string' || !approvedBy.trim()) throw fail('Name the editor who approved this issue.', 'MAGAZINE_APPROVAL_REQUIRED');
    const [draft, index, previous] = [await this.read(id, { draft: true }), await this.index(id, { draft: true }), await this.read(id)];
    if (!draft || !index) throw fail('That issue has no draft.', 'MAGAZINE_NOT_FOUND', 404);
    if (previous && !note.trim()) throw fail('Say what this revision corrects.', 'MAGAZINE_NOTE_REQUIRED');
    const revision = (previous?.revision ?? 0) + 1, at = new Date(this.now()).toISOString();
    const issue = validateIssue({ ...draft, revision, publishedAt: at, approvedBy: approvedBy.trim(), corrections: previous ? [...previous.corrections, { revision, at, note: note.trim() }] : [] });
    // The issue file is written last: a revision exists only once everything it needs is in place.
    await writeFileSafely(this.#file(id, `r${revision}.index.json`), JSON.stringify(index));
    await writeFileSafely(this.#file(id, `r${revision}.json`), JSON.stringify(issue), { exclusive: true });
    return issue;
  }

  async withdrawFigure(id, sha256, note) {
    if (typeof note !== 'string' || !note.trim()) throw fail('Say why the figure is withdrawn.', 'MAGAZINE_NOTE_REQUIRED');
    const at = new Date(this.now()).toISOString(), changed = [];
    for (const which of [...(await this.revisions(id)).map((revision) => ({ revision })), { draft: true }]) {
      const issue = await this.read(id, which);
      const used = Object.values(issue?.figures ?? {}).filter((figure) => figure.sha256 === sha256);
      if (!used.length) continue;
      for (const figure of used) figure.withdrawn = true;
      if (which.revision) issue.corrections.push({ revision: issue.revision, at, note: `Figure withdrawn: ${note.trim()}` });
      changed.push([which.draft ? 'draft.json' : `r${which.revision}.json`, issue]);
    }
    if (!changed.length) throw fail('No issue uses that figure.', 'MAGAZINE_NOT_FOUND', 404);
    await fs.rm(this.#file(id, `figures/${sha256}.jpg`), { force: true });
    for (const [name, issue] of changed) await writeFileSafely(this.#file(id, name), JSON.stringify(validateIssue(issue)));
  }

  #save(change) {
    const task = this.queue.then(async () => {
      const next = change(this.data.accounts);
      await writeFileSafely(path.join(this.dir, 'progress.json'), JSON.stringify({ version: 1, accounts: next }));
      this.data = { version: 1, accounts: next };
    });
    this.queue = task.catch(() => {});
    return task;
  }
  #with(accounts, id, entry) { return Object.assign(Object.create(null), accounts, { [id]: entry }); }
  async progress(accountId) { return structuredClone(this.data.accounts[accountId] ?? defaults()); }
  async saveProgress(accountId, input) {
    if (!ACCOUNT.test(accountId) || accountId in Object.prototype) throw fail('That account is not valid.', 'MAGAZINE_POSITION_INVALID');
    if (input && 'settings' in input) {
      const settings = cleanSettings(input.settings);
      await this.#save((accounts) => this.#with(accounts, accountId, { ...(accounts[accountId] ?? defaults()), settings }));
    } else {
      if (!MAGAZINE_ID.test(input?.issue ?? '')) throw fail('That reading position is not valid.', 'MAGAZINE_POSITION_INVALID');
      const position = cleanPosition(input);
      if (Date.parse(position.at) > this.now()) position.at = new Date(this.now()).toISOString();
      await this.#save((accounts) => {
        const entry = accounts[accountId] ?? defaults(), known = entry.positions[input.issue];
        if (known && known.at > position.at) return accounts;
        return this.#with(accounts, accountId, { ...entry, positions: { ...entry.positions, [input.issue]: position } });
      });
    }
    return this.progress(accountId);
  }
  async dropAccount(accountId) {
    if (!this.data.accounts[accountId]) return;
    await this.#save((accounts) => { const next = Object.assign(Object.create(null), accounts); delete next[accountId]; return next; });
  }
  snapshotProgress() { return structuredClone({ version: 1, accounts: { ...this.data.accounts } }); }
  replaceProgress(value) { const next = cleanProgress(value); return this.#save(() => next.accounts); }
}
