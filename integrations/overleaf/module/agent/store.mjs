// SPDX-License-Identifier: AGPL-3.0-only
// Agent turns in Mongo (litralibAgentTurns), one document per turn, personal to the user who asked. Status changes are
// conditional (running -> applying -> applied, applied -> undoing -> undone) with a lease, so a turn is applied or undone
// exactly once even with two tabs open. A comment Fix waits as `proposed` (texts kept) until its asker applies or discards it. Texts are kept only for changed files and only as long as Undo needs them.
// Agent history (docs/superpowers/specs/2026-11-11-agent-history-design.md): turns are kept, not expired, and capped
// per person and project by prune(): a suggestion nobody applied in 14 days is discarded, an applied turn beyond the
// 20 most recently applied (or 50 MB of Undo texts) becomes `done` without its texts, and beyond 500 turns the oldest
// finished records go (never a suggestion or an applied turn).
// A panel turn carries its chat (chats.mjs); a comment turn never does. "earlier" (turns from before chats) and
// "comments" are the two pseudo-chats.
export const KEEP = Object.freeze({ turns: 500, chats: 200, undoable: 20, undoBytes: 50 << 20, proposalDays: 14, page: 20, search: 200, title: 60 })
// Turns that are finished (a record only), and those under way (never removed, never pruned).
export const SETTLED = Object.freeze(['answered', 'applied', 'done', 'undone', 'failed', 'cancelled', 'discarded', 'proposed'])
export const ACTIVE = Object.freeze(['starting', 'running', 'applying', 'undoing'])
export const OPEN = Object.freeze(['queued', ...ACTIVE, 'proposed'])
// Finished and no longer undoable: a record only, which the caps may remove (an applied turn still has its Undo).
export const FINISHED = Object.freeze(['answered', 'done', 'undone', 'failed', 'cancelled', 'discarded'])
export const PSEUDO_CHATS = Object.freeze(['earlier', 'comments'])
export function chatFilter(chat) {
  // A batch of tagged comments (comment-batch) is a turn from comments too.
  if (chat === 'earlier') return { chat: { $exists: false }, comment: { $exists: false }, batch: { $exists: false } }
  if (chat === 'comments') return { $or: [{ comment: { $exists: true } }, { batch: { $exists: true } }] }
  return { chat }
}
// Search text: trimmed, at most 200 characters, matched as plain text.
export const searchText = q => (typeof q === 'string' ? q.trim().slice(0, KEEP.search) : '')
export const textPattern = text => ({ $regex: text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' })
// Newest first, after an optional { at, id } cursor (the last row of the page before).
export const beforeFilter = (before, field = 'createdAt') => (before ? { $or: [{ [field]: { $lt: before.at } }, { [field]: before.at, _id: { $lt: before.id } }] } : null)
export const REMEMBERED = Object.freeze(['answered', 'applied', 'done', 'undone'])
const transcriptFilter = (project, user, chat, before) => ({ project, user, chat, comment: { $exists: false }, batch: { $exists: false }, status: { $in: [...REMEMBERED] }, createdAt: { $lt: before } })
const textBytes = row => (row.files ?? []).reduce((sum, file) => sum + (typeof file.beforeApply === 'string' ? Buffer.byteLength(file.beforeApply) : 0) + (typeof file.afterApply === 'string' ? Buffer.byteLength(file.afterApply) : 0), 0)
// Most recently applied first, then the larger id.
const appliedTime = row => new Date(row.appliedAt ?? row.createdAt).getTime()
const byApplied = (a, b) => appliedTime(b) - appliedTime(a) || (a._id < b._id ? 1 : a._id > b._id ? -1 : 0)
const LEASE_MS = 120_000
const MAX_BYTES = 12 * 1024 * 1024

export class AgentStoreError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

export function createAgentStore({ collection, documentBytes = value => Buffer.byteLength(JSON.stringify(value)), clock = () => Date.now() }) {
  const now = () => new Date(clock())
  const fits = value => { if (documentBytes(value) > MAX_BYTES) throw new AgentStoreError(413, 'This change is too large to keep with Undo.') }
  const api = {
    async insert(turn) {
      const created = now()
      const row = { ...turn, createdAt: created, updatedAt: created, lease: null }
      fits(row)
      await collection.insertOne(row)
      return row
    },
    get: (id, project, user) => collection.findOne({ _id: id, project, user }),
    byId: id => collection.findOne({ _id: id }),
    list: (project, user, limit = 20) => collection.find({ project, user }, { sort: { createdAt: -1, _id: -1 }, limit }).toArray(),
    // A page of this person's turns here, newest first: of one chat (or pseudo-chat) and/or matching a search.
    async page(project, user, { chat = null, before = null, q = '', limit = KEEP.page } = {}) {
      const and = [], text = searchText(q), after = beforeFilter(before)
      if (after) and.push(after)
      if (text) and.push({ $or: [{ prompt: textPattern(text) }, { answer: textPattern(text) }] })
      const filter = { project, user, ...(chat ? chatFilter(chat) : {}), ...(and.length ? { $and: and } : {}) }
      const rows = await collection.find(filter, { sort: { createdAt: -1, _id: -1 }, limit: limit + 1 }).toArray()
      return { rows: rows.slice(0, limit), more: rows.length > limit }
    },
    // Turns that still ask for something: waiting, under way, or a suggestion to apply.
    openTurns: (project, user) => collection.find({ project, user, status: { $in: [...OPEN] } }, { sort: { createdAt: -1, _id: -1 }, limit: 100 }).toArray(),
    // Marked (inline) turns whose places the editor may show: applied, or one file being reverted.
    marked: (project, user, limit = 50) => collection.find({ project, user, status: { $in: ['applied', 'undoing'] }, inline: true }, { sort: { createdAt: -1, _id: -1 }, limit }).toArray(),
    // The chat memory (memory.mjs): the earlier settled panel turns of one chat, newest first, and how many there are.
    transcriptRows: (project, user, { chat, before, limit = 6 }) => collection.find(transcriptFilter(project, user, chat, before), { sort: { createdAt: -1, _id: -1 }, limit }).toArray(),
    countTranscript: (project, user, { chat, before }) => collection.countDocuments(transcriptFilter(project, user, chat, before)),
    countChat: (project, user, chat) => collection.countDocuments({ project, user, ...chatFilter(chat) }),
    activeIn: (project, user, chat) => collection.countDocuments({ project, user, ...chatFilter(chat), status: { $in: [...ACTIVE] } }),
    async oldestIn(project, user, chat) { return (await collection.find({ project, user, ...chatFilter(chat) }, { sort: { createdAt: 1, _id: 1 }, limit: 1 }).toArray())[0] ?? null },
    async newest(project, user, chat) { return (await collection.find({ project, user, ...chatFilter(chat) }, { sort: { createdAt: -1, _id: -1 }, limit: 1 }).toArray())[0] ?? null },
    // A chat's records go (waiting ones leave the queue); nothing while one of its turns is under way.
    async removeChat(project, user, chat) {
      const active = await collection.countDocuments({ project, user, ...chatFilter(chat), status: { $in: [...ACTIVE] } })
      if (active) return { removed: 0, active }
      const result = await collection.deleteMany({ project, user, ...chatFilter(chat), status: { $in: [...SETTLED, 'queued'] } })
      return { removed: result?.deletedCount ?? 0, active: 0 }
    },
    // The chats that hold a turn here (of these statuses, or any), each once.
    async chatIds(project, user, statuses = null) {
      const rows = await collection.find({ project, user, chat: { $exists: true }, ...(statuses ? { status: { $in: [...statuses] } } : {}) }, { projection: { _id: 0, chat: 1 }, limit: 5000 }).toArray()
      return [...new Set(rows.map(row => row.chat).filter(chat => typeof chat === 'string'))]
    },
    // The 200-chat cap: a chat's finished records go; how many of its turns are left (anything else stays).
    async removeFinishedChat(project, user, chat) {
      await collection.deleteMany({ project, user, chat, status: { $in: [...FINISHED] } })
      return collection.countDocuments({ project, user, chat })
    },
    // Delete all: every finished record here, and applied turns with their Undo; waiting and running turns and
    // suggestions not yet applied stay.
    async forget(project, user) { return (await collection.deleteMany({ project, user, status: { $in: [...FINISHED, 'applied'] } }))?.deletedCount ?? 0 },
    // The caps, each step conditional on the status it changes (see KEEP). keep: a turn that keeps its Undo texts
    // whatever the window says (the one just applied).
    async prune(project, user, { keep = null } = {}) {
      const at = clock(), result = { discarded: 0, slimmed: 0, deleted: 0, chats: [] }
      const stale = await collection.find({ project, user, status: 'proposed', createdAt: { $lt: new Date(at - KEEP.proposalDays * 86_400_000) } }, { projection: { _id: 1, files: 1 }, limit: 1000 }).toArray()
      for (const row of stale) {
        const unset = Object.fromEntries((row.files ?? []).flatMap((_, index) => ['base', 'agent', 'diff'].map(key => [`files.${index}.${key}`, ''])))
        if (await api.finish(row._id, 'proposed', 'discarded', {}, unset)) result.discarded++
      }
      // Undo texts: the 20 most recently applied turns (appliedAt; a row from before it was kept ranks by when it was
      // asked), within 50 MB counted newest first. A row's byte count is kept on it.
      const applied = (await collection.find({ project, user, status: 'applied' }, { sort: { createdAt: -1, _id: -1 }, projection: { _id: 1, undoBytes: 1, files: 1, appliedAt: 1, createdAt: 1 }, limit: 1000 }).toArray()).sort(byApplied)
      let bytes = 0
      for (const [index, row] of applied.entries()) {
        let size = row.undoBytes
        if (!Number.isSafeInteger(size)) { size = textBytes(row); await collection.updateOne({ _id: row._id, status: 'applied' }, { $set: { undoBytes: size } }) }
        bytes += size
        if (row._id === keep || (index < KEEP.undoable && bytes <= KEEP.undoBytes)) continue
        const unset = Object.fromEntries((row.files ?? []).flatMap((_, at) => ['beforeApply', 'afterApply', 'places'].map(key => [`files.${at}.${key}`, ''])))
        if (await api.finish(row._id, 'applied', 'done', {}, { ...unset, undoBytes: '' })) result.slimmed++
      }
      const total = await collection.countDocuments({ project, user })
      if (total > KEEP.turns) {
        // Finished records only: a suggestion not yet applied and an applied turn (inside the Undo window, after the
        // step above) stay.
        const oldest = await collection.find({ project, user, status: { $in: [...FINISHED] } }, { sort: { createdAt: 1, _id: 1 }, projection: { _id: 1, chat: 1 }, limit: total - KEEP.turns }).toArray()
        result.deleted = (await collection.deleteMany({ project, user, _id: { $in: oldest.map(row => row._id) }, status: { $in: [...FINISHED] } }))?.deletedCount ?? 0
        result.chats = [...new Set(oldest.map(row => row.chat).filter(chat => typeof chat === 'string'))]
      }
      return result
    },
    // Turns kept by R3 carried an expiry; they are kept from now on (the TTL index stays and matches nothing).
    async migrate() { return (await collection.updateMany({ expiresAt: { $exists: true } }, { $unset: { expiresAt: '' } }))?.modifiedCount ?? 0 },
    // Turns waiting in the queue, being started, waiting on the library or left mid-apply (for the background watcher
    // and restart recovery).
    unsettled: () => collection.find({ status: { $in: ['queued', 'starting', 'running', 'applying', 'undoing'] } }, { projection: { _id: 1, project: 1, user: 1 }, limit: 200 }).toArray(),
    // The person's waiting requests in this paper, oldest first, and whether one of theirs is under way.
    waiting: (project, user) => collection.find({ project, user, status: 'queued' }, { sort: { queuedAt: 1 }, limit: 50 }).toArray(),
    active: (project, user) => collection.findOne({ project, user, status: { $in: ['starting', 'running', 'applying', 'undoing'] } }),
    count: (project, user, status) => collection.countDocuments({ project, user, status }),
    // Remove waiting requests only (a conditional delete, so one that just started is never removed).
    async remove(id, project, user) { return (await collection.deleteOne({ _id: id, project, user, status: 'queued' }))?.deletedCount === 1 },
    async clear(project, user) { return (await collection.deleteMany({ project, user, status: 'queued' }))?.deletedCount ?? 0 },
    // Move a turn from one status to another (only one caller succeeds), optionally only for its owner.
    async claim(id, from, to, set = {}, owner = {}) {
      if (Object.keys(set).length) fits(set)
      const at = now()
      const result = await collection.findOneAndUpdate({ _id: id, status: from, ...owner }, { $set: { ...set, status: to, lease: at, updatedAt: at } }, { returnDocument: 'after' })
      return result?.value === undefined ? result : result.value
    },
    // Continue an apply or undo whose worker stopped (its lease is older than LEASE_MS).
    async takeOver(id, status) {
      const at = now()
      const result = await collection.findOneAndUpdate({ _id: id, status, lease: { $lt: new Date(at.getTime() - LEASE_MS) } }, { $set: { lease: at, updatedAt: at } }, { returnDocument: 'after' })
      return result?.value === undefined ? result : result.value
    },
    // A turn whose change was just written (applying -> applied) records when, for the Undo window.
    async finish(id, from, to, set = {}, unset = {}) {
      const at = now(), applied = from === 'applying' && to === 'applied' ? { appliedAt: at } : {}
      const result = await collection.findOneAndUpdate({ _id: id, status: from }, { $set: { ...set, ...applied, status: to, lease: null, updatedAt: at }, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { returnDocument: 'after' })
      return result?.value === undefined ? result : result.value
    },
    // Set a time field once: only the first caller gets the row back (the at-most-once gate for the thread reply).
    async mark(id, field) {
      const result = await collection.findOneAndUpdate({ _id: id, [field]: { $exists: false } }, { $set: { [field]: now() } }, { returnDocument: 'after' })
      return result?.value === undefined ? result : result.value
    },
    async note(id, set) { await collection.updateOne({ _id: id }, { $set: { ...set, updatedAt: now() } }) },
    // Record one file's progress during an apply or undo (so a crashed run can be settled).
    async file(id, index, set) {
      fits(set)
      const fields = Object.fromEntries(Object.entries(set).map(([key, value]) => [`files.${index}.${key}`, value]))
      await collection.updateOne({ _id: id }, { $set: { ...fields, lease: now(), updatedAt: now() } })
    },
  }
  return api
}

// The same contract over a Map, for unit tests.
export function createMemoryCollection() {
  const rows = new Map()
  const plain = value => (value instanceof Date ? value.getTime() : value)
  const same = (a, b) => plain(a) === plain(b)
  const comparable = (a, b) => (a instanceof Date && b instanceof Date) || (typeof a === 'string' && typeof b === 'string') || (typeof a === 'number' && typeof b === 'number')
  const match = (row, filter) => Object.entries(filter).every(([key, want]) => {
    if (key === '$or') return want.some(part => match(row, part))
    if (key === '$and') return want.every(part => match(row, part))
    const value = row[key]
    if (want && typeof want === 'object' && !(want instanceof Date)) {
      return Object.entries(want).every(([op, arg]) => {
        if (op === '$in') return arg.some(item => same(item, value))
        if (op === '$nin') return !arg.some(item => same(item, value))
        if (op === '$lt') return comparable(value, arg) && plain(value) < plain(arg)
        if (op === '$gte') return comparable(value, arg) && plain(value) >= plain(arg)
        if (op === '$exists') return (value !== undefined) === arg
        if (op === '$regex') return typeof value === 'string' && new RegExp(arg, want.$options ?? '').test(value)
        if (op === '$options') return true
        throw Error('Unsupported operator ' + op)
      })
    }
    return same(value, want)
  })
  const apply = (row, update, inserted = false) => {
    for (const [path, value] of Object.entries(update.$max ?? {})) if (row[path] === undefined || plain(value) > plain(row[path])) row[path] = structuredClone(value)
    for (const [path, value] of Object.entries({ ...(inserted ? update.$setOnInsert : {}), ...update.$set })) {
      // Like Mongo, a missing object on the way is created (files.0.decisions.3).
      const parts = path.split('.'); let target = row
      for (const part of parts.slice(0, -1)) target = target[part] ??= {}
      target[parts.at(-1)] = structuredClone(value)
    }
    for (const path of Object.keys(update.$unset ?? {})) {
      const parts = path.split('.'); let target = row
      for (const part of parts.slice(0, -1)) target = target?.[part]
      if (target) delete target[parts.at(-1)]
    }
  }
  // Mongo's sort: each key ascending (1) or descending (-1), in order.
  const order = sort => (a, b) => {
    for (const [key, direction] of Object.entries(sort ?? {})) {
      const x = a[key] instanceof Date ? a[key].getTime() : a[key], y = b[key] instanceof Date ? b[key].getTime() : b[key]
      if (x < y) return -direction
      if (x > y) return direction
    }
    return 0
  }
  return {
    rows,
    insertOne: async row => { if (rows.has(row._id)) throw Error('duplicate'); rows.set(row._id, structuredClone(row)) },
    findOne: async filter => { for (const row of rows.values()) if (match(row, filter)) return structuredClone(row); return null },
    find: (filter, { sort, limit = 1000 } = {}) => ({ toArray: async () => [...rows.values()].filter(row => match(row, filter)).sort(order(sort)).slice(0, limit).map(row => structuredClone(row)) }),
    countDocuments: async filter => [...rows.values()].filter(row => match(row, filter)).length,
    deleteOne: async filter => { for (const [id, row] of rows) if (match(row, filter)) { rows.delete(id); return { deletedCount: 1 } } return { deletedCount: 0 } },
    deleteMany: async filter => { let deletedCount = 0; for (const [id, row] of rows) if (match(row, filter)) { rows.delete(id); deletedCount++ } return { deletedCount } },
    findOneAndUpdate: async (filter, update) => { for (const row of rows.values()) if (match(row, filter)) { apply(row, update); return structuredClone(row) } return null },
    // upsert: like Mongo, a missing row is made from the filter's _id and the update.
    updateOne: async (filter, update, { upsert = false } = {}) => {
      for (const row of rows.values()) if (match(row, filter)) { apply(row, update); return { matchedCount: 1, modifiedCount: 1 } }
      if (upsert && typeof filter._id === 'string') {
        // Like Mongo: the filter's plain fields become the new row's; an _id that exists already is a duplicate key.
        if (rows.has(filter._id)) throw Error('duplicate')
        const row = Object.fromEntries(Object.entries(filter).filter(([key, value]) => !key.startsWith('$') && (value === null || typeof value !== 'object' || value instanceof Date)))
        apply(row, update, true); rows.set(row._id, row)
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 }
      }
      return { matchedCount: 0, modifiedCount: 0 }
    },
    updateMany: async (filter, update) => { let modifiedCount = 0; for (const row of rows.values()) if (match(row, filter)) { apply(row, update); modifiedCount++ } return { matchedCount: modifiedCount, modifiedCount } },
  }
}
