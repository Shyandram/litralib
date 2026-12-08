import { account, integrated, readerFetch } from './runtime.mjs';
import { validateAnnotations } from './annotation-model.mjs';
const SETTINGS = 'paper-reader-sync';
const validKey = (key) =>
  typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key);
const fingerprint = async (value) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
    ),
  ]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
export class AnnotationSync {
  constructor({ load, update, onStatus }) {
    Object.assign(this, { load, update, onStatus });
    this.running = new Map();
    this.timers = new Map();
    this.again = new Set();
    this.conflicts = new Map();
    this.epoch = 0;
    this.token = null;
    if (integrated) this.token = 'account:' + account.accountId;
    else try {
      const settings = JSON.parse(localStorage.getItem(SETTINGS) || 'null');
      if (validKey(settings?.key)) this.token = settings.key;
    } catch {}
    this.ready = this.token
      ? fingerprint(this.token).then((value) => {
          this.workspace = value;
        })
      : Promise.resolve();
  }
  get enabled() {
    return Boolean(this.token);
  }
  async connect(key) {
    if (integrated) { await this.ready; return; }
    if (key && !validKey(key))
      throw new Error('Use the complete 43-character sync key.');
    key ||=
      this.token ||
      btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '');
    localStorage.setItem(SETTINGS, JSON.stringify({ key }));
    this.epoch++;
    this.token = key;
    this.conflicts.clear();
    this.ready = fingerprint(key).then((value) => {
      this.workspace = value;
    });
    await this.ready;
  }
  disconnect() {
    if (integrated) return;
    this.epoch++;
    this.token = null;
    this.workspace = null;
    localStorage.removeItem(SETTINGS);
    this.conflicts.clear();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.onStatus({
      state: 'off',
      message: 'Sync is off. Notes are saved in this browser.',
    });
  }
  markDirty(record) {
    if (!this.enabled || !this.workspace) return;
    const previous =
      record.sync?.workspace === this.workspace
        ? record.sync
        : { revision: 0, localVersion: 0 };
    record.sync = {
      ...previous,
      workspace: this.workspace,
      dirty: true,
      localVersion: (previous.localVersion || 0) + 1,
    };
    this.onStatus({
      id: record.id,
      state: 'pending',
      message: 'Saving locally · waiting to sync',
    });
  }
  queue(id) {
    if (!this.enabled) return;
    clearTimeout(this.timers.get(id));
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        void this.syncNow(id);
      }, 650),
    );
  }
  syncNow(id) {
    if (!this.enabled || !id) return Promise.resolve();
    if (this.running.has(id)) {
      this.again.add(id);
      return this.running.get(id);
    }
    const promise = (async () => {
      do {
        this.again.delete(id);
        try {
          await this.syncOnce(id);
        } catch (error) {
          this.onStatus({
            id,
            state: 'offline',
            message: `Not synced — ${error.message}. Notes remain in this browser.`,
          });
        }
      } while (this.again.has(id) && this.enabled && !this.conflicts.has(id));
    })().finally(() => this.running.delete(id));
    this.running.set(id, promise);
    return promise;
  }
  async request(id, method = 'GET', body) {
    const response = await readerFetch(`/api/annotations/${id}`, {
      method,
      cache: 'no-store',
      headers: {
        ...(!integrated ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error('The annotation server is unavailable');
    }
    if (response.status !== 409 && !response.ok)
      throw new Error(result.error || `Server returned ${response.status}`);
    if (!Number.isSafeInteger(result.revision) || result.revision < 0)
      throw new Error('Invalid server revision');
    result.annotations = validateAnnotations(result.annotations);
    return { ...result, conflict: response.status === 409 };
  }
  conflict(id, remote) {
    this.conflicts.set(id, remote);
    this.onStatus({
      id,
      state: 'conflict',
      message: `Sync conflict: server has ${remote.annotations.length} annotations. Your browser version is preserved. Open Annotation sync to choose.`,
    });
  }
  async syncOnce(id) {
    await this.ready;
    if (!this.enabled) return;
    if (this.conflicts.has(id)) {
      this.conflict(id, this.conflicts.get(id));
      return;
    }
    const epoch = this.epoch,
      workspace = this.workspace;
    let record = await this.load(id);
    if (!record) return;
    if (record.sync?.workspace !== workspace)
      record = await this.update(id, (latest) => ({
        ...latest,
        sync: {
          workspace,
          revision: 0,
          localVersion: 0,
          dirty: latest.annotations.length > 0,
        },
      }));
    const version = record.sync.localVersion || 0;
    this.onStatus({ id, state: 'syncing', message: 'Syncing annotations…' });
    const remote = await this.request(id);
    if (epoch !== this.epoch) return;
    const latest = await this.load(id);
    if (!latest) return;
    if ((latest.sync?.localVersion || 0) !== version) {
      this.again.add(id);
      return;
    }
    // A previous PUT may have committed even if its response was lost.
    const alreadyStored =
      record.sync.dirty &&
      remote.revision >= record.sync.revision &&
      JSON.stringify(validateAnnotations(record.annotations)) ===
        JSON.stringify(remote.annotations);
    if (alreadyStored) {
      const saved = await this.update(id, (next) => {
        if (
          next.sync?.workspace !== workspace ||
          (next.sync.localVersion || 0) !== version
        ) {
          this.again.add(id);
          return next;
        }
        return {
          ...next,
          annotations: remote.annotations,
          sync: { ...next.sync, revision: remote.revision, dirty: false },
        };
      });
      this.onStatus({
        id,
        state: saved?.sync?.dirty ? 'pending' : 'synced',
        message: saved?.sync?.dirty
          ? 'New changes waiting to sync'
          : 'Annotations synced · PDF stays on your device',
      });
      return;
    }
    if (
      remote.revision < record.sync.revision ||
      (record.sync.dirty && remote.revision !== record.sync.revision)
    ) {
      this.conflict(id, remote);
      return;
    }
    if (!record.sync.dirty && remote.revision === record.sync.revision) {
      this.onStatus({
        id,
        state: 'synced',
        message: 'Annotations synced · PDF stays on your device',
      });
      return;
    }
    let result = remote;
    if (record.sync.dirty) {
      result = await this.request(id, 'PUT', {
        revision: record.sync.revision,
        annotations: record.annotations,
      });
      if (epoch !== this.epoch) return;
      if (result.conflict) {
        this.conflict(id, result);
        return;
      }
    }
    const updated = await this.update(id, (next) => {
      if (next.sync?.workspace !== workspace) return next;
      if ((next.sync.localVersion || 0) !== version) {
        this.again.add(id);
        return {
          ...next,
          sync: { ...next.sync, revision: result.revision, dirty: true },
        };
      }
      return {
        ...next,
        annotations: result.annotations,
        sync: { ...next.sync, revision: result.revision, dirty: false },
      };
    });
    if (epoch !== this.epoch) return;
    this.onStatus({
      id,
      state: updated?.sync?.dirty ? 'pending' : 'synced',
      message: updated?.sync?.dirty
        ? 'New changes waiting to sync'
        : 'Annotations synced · PDF stays on your device',
    });
  }
  async resolve(id, choice) {
    const remote = this.conflicts.get(id);
    if (!remote) return;
    await this.update(id, (record) => ({
      ...record,
      annotations:
        choice === 'server' ? remote.annotations : record.annotations,
      sync: {
        ...record.sync,
        backup: record.annotations,
        revision: remote.revision,
        dirty: choice !== 'server',
        localVersion: (record.sync?.localVersion || 0) + 1,
      },
    }));
    this.conflicts.delete(id);
    await this.syncNow(id);
  }
}
