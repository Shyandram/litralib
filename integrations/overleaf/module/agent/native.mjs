// SPDX-License-Identifier: AGPL-3.0-only
// Native wiring for agent turns: Mongo litralibAgentTurns, document-updater reads and compare-and-set writes
// (source "litralib-agent", credited to the user in History), native add/delete for files the agent creates.
import { createReferenceLibrary } from '../references/library.mjs'
import mongodb from 'mongodb-legacy'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { fetchJson } from '@overleaf/fetch-utils'
import { getCollectionInternal } from '../../../app/src/infrastructure/mongodb.mjs'
import SessionManager from '../../../app/src/Features/Authentication/SessionManager.mjs'
import AuthorizationManager from '../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import ProjectGetter from '../../../app/src/Features/Project/ProjectGetter.mjs'
import EditorController from '../../../app/src/Features/Editor/EditorController.mjs'
import Errors from '../../../app/src/Features/Errors/Errors.js'
import { createAgentLibrary } from './client.mjs'
import { createAgentStore } from './store.mjs'
import { createChatStore } from './chats.mjs'
import { createAgentChats } from './chat-service.mjs'
import { createAgentTurns } from './turns.mjs'
import { createAgentHandlers } from './handlers.mjs'
import { createAgentSettings } from './settings.mjs'
import { readProjectComments, commentsEnabled, createNativeCommentPoster } from '../comments/native.mjs'
import UserCreator from '../../../app/src/Features/User/UserCreator.mjs'
import UserGetter from '../../../app/src/Features/User/UserGetter.mjs'
import { ensureAgentUser } from './agent-user.mjs'
import { referenceLinks, mapLinkStore } from '../references/native.mjs'
import { findMapMarkers } from '../maps/markers.mjs'
import { pointsNote } from '../maps/points-note.mjs'
import { pickDiffs, HISTORY_LIMITS } from './history.mjs'

// History's origin kind for an Agent change and for its Undo (history-patches.mjs labels both).
const SOURCE = 'litralib-agent', SOURCES = { apply: 'litralib-agent', undo: 'litralib-agent-undo' }
const updater = () => Settings.apis.documentupdater.url.replace(/\/$/, '')

// The History note's reading (history.mjs): project-history's versions of the last 30 days, its labels, the people's
// names and the picked diffs, all within one 8-second budget; any failure gives null (the turn goes without the note).
const historyApi = () => Settings.apis.project_history.url.replace(/\/$/, '')
const USER_ID = /^[0-9a-f]{24}$/
async function readHistory(projectId, { prefer = [] } = {}) {
  const signal = AbortSignal.timeout(HISTORY_LIMITS.timeoutMs)
  const bounded = promise => Promise.race([promise, new Promise((_, reject) => { if (signal.aborted) reject(signal.reason); signal.addEventListener('abort', () => reject(signal.reason), { once: true }) })])
  try {
    const base = historyApi() + '/project/' + projectId
    // The newest edits reach History first (the editor sends them on a timer).
    const flushed = await fetch(base + '/flush', { method: 'POST', signal })
    await flushed.body?.cancel().catch(() => {})
    if (!flushed.ok) return null
    const now = Date.now(), since = now - HISTORY_LIMITS.days * 86_400_000, versions = []
    let before = null
    for (let page = 0; page < 4 && versions.length < HISTORY_LIMITS.versions; page++) {
      const query = new URLSearchParams({ min_count: String(HISTORY_LIMITS.versions) })
      if (before) query.set('before', String(before))
      const data = await fetchJson(base + '/updates?' + query, { signal })
      if (!Array.isArray(data?.updates)) return null
      versions.push(...data.updates)
      before = data.nextBeforeTimestamp
      if (!before || before < since) break
    }
    const labels = await fetchJson(base + '/labels', { signal }).catch(() => [])
    const ids = new Set()
    for (const version of versions) for (const user of version?.meta?.users ?? []) if (typeof user === 'string' && USER_ID.test(user)) ids.add(user)
    for (const label of Array.isArray(labels) ? labels : []) if (label?.user_id && USER_ID.test(String(label.user_id))) ids.add(String(label.user_id))
    const users = ids.size ? await bounded(UserGetter.promises.getUsers([...ids], { first_name: 1, last_name: 1 })) : []
    const names = new Map(users.map(user => [String(user._id), [user.first_name, user.last_name].filter(Boolean).join(' ')]))
    const diffs = []
    for (const pick of pickDiffs(versions, { now, prefer }, HISTORY_LIMITS)) {
      if (signal.aborted) break
      try {
        const query = new URLSearchParams({ pathname: pick.pathname, from: String(pick.from), to: String(pick.to) })
        diffs.push({ ...pick, parts: (await fetchJson(base + '/diff?' + query, { signal }))?.diff })
      } catch {}
    }
    return { versions, labels: Array.isArray(labels) ? labels : [], names, diffs }
  } catch (error) {
    logger.warn({ projectId, err: { name: error?.name, message: String(error?.message ?? '').slice(0, 300) } }, 'litralib agent could not read History')
    return null
  }
}

export function createNativeAgentHandlers({ readSources, accountFor }) {
  const library = createAgentLibrary({ origin: process.env.LITRALIB_URL, secret: process.env.PAPERLIB_WRITER_SSO_SECRET })
  // The library's own-map answers (mapState), for the points as the map reads now.
  const mapLibrary = createReferenceLibrary({ origin: process.env.LITRALIB_URL, secret: process.env.PAPERLIB_WRITER_SSO_SECRET })
  // Indexes and the store, set up on first use; a failure (Mongo not ready at boot) is retried on the next call.
  let ready = null
  const open = () => ready ??= (async () => {
    const collection = await getCollectionInternal('litralibAgentTurns')
    await collection.createIndex({ project: 1, user: 1, createdAt: -1 }, { name: 'litralib_agent_turns_v1', maxTimeMS: 5000 })
    await collection.createIndex({ status: 1 }, { name: 'litralib_agent_turns_status_v1', maxTimeMS: 5000 })
    await collection.createIndex({ project: 1, user: 1, status: 1, queuedAt: 1 }, { name: 'litralib_agent_turns_queue_v1', maxTimeMS: 5000 })
    // R3's expiry index stays (a rollback keeps it); from R4 rows carry no expiresAt, and the ones R3 kept lose theirs.
    await collection.createIndex({ expiresAt: 1 }, { name: 'litralib_agent_turns_expiry_v1', expireAfterSeconds: 0, maxTimeMS: 5000 })
    await collection.createIndex({ project: 1, user: 1, chat: 1, createdAt: -1 }, { name: 'litralib_agent_turns_chat_v1', maxTimeMS: 5000 })
    const store = createAgentStore({ collection, documentBytes: mongodb.BSON.calculateObjectSize })
    await store.migrate()
    return store
  })().catch(error => { ready = null; throw error })
  // Chats (chats.mjs): the chat rows and each person's current chat in a project.
  let chatsReady = null
  const openChats = () => chatsReady ??= (async () => {
    const collection = await getCollectionInternal('litralibAgentChats'), current = await getCollectionInternal('litralibAgentCurrent')
    await collection.createIndex({ project: 1, user: 1, lastAt: -1 }, { name: 'litralib_agent_chats_v1', maxTimeMS: 5000 })
    return createChatStore({ collection, current })
  })().catch(error => { chatsReady = null; throw error })
  const chats = new Proxy({}, { get: (_, name) => async (...args) => (await openChats())[name](...args) })
  // Every call waits for the collection; the turn service itself only sees the store contract.
  const lazy = new Proxy({}, { get: (_, name) => async (...args) => (await open())[name](...args) })
  // A person's Agent settings (litralibAgentSettings, keyed by Writer user id): "When the Agent edits".
  let settingsReady = null
  const openSettings = () => settingsReady ??= getCollectionInternal('litralibAgentSettings').then(collection => createAgentSettings({ collection })).catch(error => { settingsReady = null; throw error })
  const settings = { edits: async user => (await openSettings()).edits(user), setEdits: async (user, edits) => (await openSettings()).setEdits(user, edits) }
  // The Agent user (comment replies). Found or created once; a failure is logged and tried again on the next call.
  // Its id is also what the project page marks as "Agent" in the review panel (Settings.litralibAgentUserId).
  const poster = createNativeCommentPoster()
  let agent = null
  const agentUser = () => agent ??= (async () => {
    const user = await ensureAgentUser({ collection: await getCollectionInternal('users'), createUser: attributes => UserCreator.promises.createNewUser(attributes, { confirmedAt: new Date() }) })
    Settings.litralibAgentUserId = user.id
    return user
  })().catch(error => { agent = null; logger.warn({ err: { name: error?.name, message: String(error?.message ?? '').slice(0, 300) } }, 'litralib agent user is not ready'); throw error })
  const turns = createAgentTurns({
    postAgentReply: async (projectId, threadId, content) => poster.postAgentComment(projectId, threadId, (await agentUser()).id, content),
    personName: async userId => { const user = await UserGetter.promises.getUser(userId, { first_name: 1, last_name: 1 }); return [user?.first_name, user?.last_name].filter(Boolean).join(' ') },
    store: lazy, chats, library, readSources, readComments: readProjectComments,
    // The person's "When the Agent edits" (Ask before changing; Change without marks), read by the server itself.
    editsFor: user => settings.edits(user),
    // Which citation keys are linked to library papers (cited papers to send; .bib entries the Agent must leave alone).
    readLinks: async projectId => (await referenceLinks()).list(projectId),
    readHistory,
    // The asking person's points for each linked section (Argument), as the read-only note .litralib/points.md.
    // The points as the map reads now (the library's mapState, the person's own maps only); the stored text when the
    // library cannot be reached.
    readPoints: async (projectId, accountId, snapshot) => {
      const rows = await (await mapLinkStore()).list(projectId), own = rows.filter(row => row.accountId === accountId)
      let current = new Map()
      try {
        const states = own.length ? await mapLibrary.mapState(accountId, own.slice(0, 200).map(({ mapId, targetId, version }) => ({ mapId, targetId, version }))) : new Map()
        current = new Map(own.map(row => [row.linkId, states.get(row.mapId + ':' + row.targetId)]).filter(([, state]) => state))
      } catch {}
      return pointsNote({ rows, markers: findMapMarkers(snapshot), accountId, order: snapshot.documents.map(doc => doc.path), current })
    },
    readDocument: async (projectId, docId) => {
      try {
        const doc = await fetchJson(updater() + '/project/' + projectId + '/doc/' + docId + '?fromVersion=-1', { signal: AbortSignal.timeout(15000) })
        if (!Array.isArray(doc?.lines) || !Number.isSafeInteger(doc.version)) return null
        return { text: doc.lines.join('\n'), version: doc.version }
      } catch (error) { if (error?.response?.status === 404) return null; throw error }
    },
    writeDocument: async (projectId, docId, text, expectedVersion, userId, kind = 'apply') => {
      const response = await fetch(updater() + '/project/' + projectId + '/doc/' + docId + '/litralib-cas', {
        method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lines: text.split('\n'), expectedVersion, source: SOURCES[kind] ?? SOURCE, user_id: userId }), signal: AbortSignal.timeout(35000),
      })
      await response.body?.cancel().catch(() => {})
      if (response.status === 409) return 'conflict'
      if (!response.ok) throw Error('Document write failed')
      return 'ok'
    },
    createDocument: async (projectId, path, text, userId) => {
      const parts = path.split('/'), name = parts.pop()
      let folderId
      if (parts.length) folderId = (await EditorController.promises.mkdirp(projectId, '/' + parts.join('/'), userId)).lastFolder._id
      else folderId = (await ProjectGetter.promises.getProject(projectId, { rootFolder: 1 })).rootFolder[0]._id
      try { return String((await EditorController.promises.addDoc(projectId, folderId, name, text.split('\n'), SOURCE, userId))._id) }
      catch (error) { if (error instanceof Errors.DuplicateNameError) return null; throw error }
    },
    deleteDocument: (projectId, docId, userId, kind = 'undo') => EditorController.promises.deleteEntity(projectId, docId, 'doc', SOURCES[kind] ?? SOURCE, userId),
    canWrite: (userId, projectId) => AuthorizationManager.promises.canUserWriteProjectContent(new mongodb.ObjectId(userId), projectId, null),
    // Turn ids and error class only; never project text.
    onError: (error, turnId) => logger.warn({ turnId, err: { name: error?.name, message: String(error?.message ?? '').slice(0, 300) } }, 'litralib agent turn step failed'),
  })
  // Settle turns left running or half-applied by a restart.
  const timer = setTimeout(() => { if (commentsEnabled()) void agentUser().catch(() => {}); void turns.resume().catch(() => {}) }, 5000); timer.unref?.()
  return createAgentHandlers({
    turns, library, accountFor, settings, chats: createAgentChats({ store: lazy, chats, turns }),
    postComment: poster.postComment, commentsReady: async () => commentsEnabled() && Boolean(await agentUser()),
    userId: req => SessionManager.getLoggedInUserId(req.session),
    projectName: async projectId => (await ProjectGetter.promises.getProject(projectId, { name: 1 }))?.name || 'Untitled project',
  })
}
