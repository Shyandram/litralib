import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { annotationApi } from '../../reader/annotation-api.mjs';
import { researchApi } from '../../reader/research-api.mjs';
import { referencesApi } from '../../reader/references-api.mjs';
import { validateAnnotations } from '../../reader/public/annotation-model.mjs';

const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const namespace = accountId => crypto.createHash('sha256').update('litralib-account-reader:' + accountId).digest('hex');
const invalid = () => { throw new Error('Invalid account-reader backup.'); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const string = (value, max) => typeof value === 'string' && value.length <= max;

function validateResearch(record) {
  if (!object(record) || !UUID.test(record.id) || !string(record.question, 800) || !record.question.trim()
    || !Number.isSafeInteger(record.revision) || record.revision < 1 || !string(record.answer, 8000)
    || !string(record.nextSteps, 4000) || !Number.isFinite(record.createdAt) || !Number.isFinite(record.updatedAt)
    || !Array.isArray(record.findings) || record.findings.length > 80) invalid();
  const seen = new Set();
  for (const item of record.findings) {
    const source = item?.source;
    if (!UUID.test(item?.id) || seen.has(item.id) || !['unresolved', 'supports', 'challenges', 'context'].includes(item.position)
      || !string(item.note, 4000) || !Array.isArray(item.concepts) || item.concepts.length > 8 || item.concepts.some(value => !string(value, 100))
      || !object(source) || !HASH.test(source.documentId) || !UUID.test(source.annotationId) || !HASH.test(source.version)
      || !string(source.title, 300) || !string(source.quote, 6000) || !Number.isInteger(source.page) || source.page < 1
      || !['highlight', 'underline', 'strikeout'].includes(source.kind) || !string(source.color, 30)) invalid();
    seen.add(item.id);
  }
  if (new Set(record.findings.map(item => item.source.documentId)).size > 12) invalid();
  for (const match of record.answer.matchAll(/\[E:([^\]]+)\]/g)) if (!seen.has(match[1])) invalid();
  return structuredClone(record);
}

// The standalone API engines are reused with an account resolver. Browser-supplied
// bearer keys never select a workspace in this deployment.
export class AccountReader {
  constructor({ dataDir, accountIds, fetcher = fetch }) {
    this.root = path.join(dataDir, 'reader-accounts');
    this.accountIds = accountIds; this.fetcher = fetcher;
    this.queue = Promise.resolve(); this.paused = false;
  }
  async initialize() {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    let generation = 'initial';
    try { generation = (await fs.readFile(path.join(this.root, 'CURRENT'), 'utf8')).trim(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (generation !== 'initial' && !UUID.test(generation)) throw new Error('Invalid reader storage generation.');
    this.activate(generation);
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
  }
  activate(generation) {
    this.directory = path.join(this.root, generation);
    const options = { dataDir: this.directory, resolveWorkspace: request => namespace(request.readerAccountId), clientKey: request => request.readerAccountId };
    this.annotations = annotationApi(options); this.research = researchApi(options);
    this.references = referencesApi({ fetcher: this.fetcher });
  }
  handle(request, response, pathname, identity) {
    const task = this.queue.catch(() => {}).then(async () => {
      if (this.paused) { response.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); response.end(JSON.stringify({ error: 'Reader sync is paused during maintenance.' })); return; }
      request.readerAccountId = identity.accountId;
      const route = pathname.replace(/^\/api\/reader\//, '/api/');
      if (await this.annotations(request, response, route) || await this.research(request, response, route) || await this.references(request, response, route)) return;
      response.writeHead(404, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ error: 'Reader endpoint not found.' }));
    });
    this.queue = task.catch(() => {}); return task;
  }
  async snapshot() {
    await this.queue;
    const accounts = {};
    for (const accountId of this.accountIds()) {
      const directory = path.join(this.directory, namespace(accountId));
      const documents = {}, workspaces = [];
      for (const entry of await fs.readdir(directory).catch(error => { if (error.code === 'ENOENT') return []; throw error; })) {
        if (entry.endsWith('.json') && HASH.test(entry.slice(0, -5))) documents[entry.slice(0, -5)] = JSON.parse(await fs.readFile(path.join(directory, entry), 'utf8'));
      }
      for (const entry of await fs.readdir(path.join(directory, 'research')).catch(error => { if (error.code === 'ENOENT') return []; throw error; })) {
        if (entry.endsWith('.json') && UUID.test(entry.slice(0, -5))) workspaces.push(JSON.parse(await fs.readFile(path.join(directory, 'research', entry), 'utf8')));
      }
      if (Object.keys(documents).length || workspaces.length) Object.defineProperty(accounts, accountId, { value: { documents, workspaces }, enumerable: true });
    }
    return { version: 1, accounts };
  }
  prepareRestore(input = { version: 1, accounts: {} }, accountIds = this.accountIds()) {
    if (input?.version !== 1 || !object(input.accounts)) invalid();
    const valid = new Set(accountIds), accounts = {};
    for (const [accountId, data] of Object.entries(input.accounts)) {
      if (!valid.has(accountId) || !object(data) || !object(data.documents) || !Array.isArray(data.workspaces) || data.workspaces.length > 30) invalid();
      const documents = {};
      for (const [id, record] of Object.entries(data.documents)) {
        if (!HASH.test(id) || !object(record) || Object.keys(record).sort().join(',') !== 'annotations,revision' || !Number.isSafeInteger(record.revision) || record.revision < 0) invalid();
        documents[id] = { revision: record.revision, annotations: validateAnnotations(record.annotations) };
      }
      const workspaces = data.workspaces.map(validateResearch);
      if (new Set(workspaces.map(value => value.id)).size !== workspaces.length) invalid();
      Object.defineProperty(accounts, accountId, { value: { documents, workspaces }, enumerable: true });
    }
    return { version: 1, accounts };
  }
  async replaceSnapshot(snapshot) {
    const generation = crypto.randomUUID(), directory = path.join(this.root, generation);
    const marker = path.join(this.root, `CURRENT.${generation}.tmp`);
    try {
      await fs.mkdir(directory, { mode: 0o700 });
      for (const [accountId, data] of Object.entries(snapshot.accounts)) {
        const folder = path.join(directory, namespace(accountId));
        await fs.mkdir(path.join(folder, 'research'), { recursive: true, mode: 0o700 });
        for (const [id, record] of Object.entries(data.documents)) await fs.writeFile(path.join(folder, id + '.json'), JSON.stringify(record), { mode: 0o600 });
        for (const record of data.workspaces) await fs.writeFile(path.join(folder, 'research', record.id + '.json'), JSON.stringify(record), { mode: 0o600 });
      }
      await fs.writeFile(marker, generation, { mode: 0o600 });
      await fs.rename(marker, path.join(this.root, 'CURRENT'));
    } catch (error) {
      await fs.rm(directory, { recursive: true, force: true }); await fs.rm(marker, { force: true }); throw error;
    }
    const previous = this.directory; this.activate(generation);
    await fs.rm(previous, { recursive: true, force: true }).catch(error => console.error('Old reader generation cleanup deferred:', error.message));
  }
}
