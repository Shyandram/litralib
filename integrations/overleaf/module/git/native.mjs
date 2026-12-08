// SPDX-License-Identifier: AGPL-3.0-only
// Native wiring for Git: Mongo litralibGitCredentials / litralibGitLinks, Overleaf's own project creation, deletion,
// main document, flush and entity reads, history blobs, and its update path (EditorController upserts and deletes;
// existing docs through the document-updater compare-and-set route, source "litralib-git", credited to the person).
// The vault key comes from the runtime's invite secret; without a usable one the feature is off (every route 404).
// GitHub only when settings say so (litralibGit.github, from LITRALIB_WRITING_GIT_GITHUB=on); otherwise Overleaf only.
// The library's Import from Overleaf (private.mjs) uses the same operations, so the same jobs and requestId rule.
import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import path from 'node:path'
import mongodb from 'mongodb-legacy'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { getCollectionInternal } from '../../../app/src/infrastructure/mongodb.mjs'
import SessionManager from '../../../app/src/Features/Authentication/SessionManager.mjs'
import AuthorizationManager from '../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import TokenAccessHandler from '../../../app/src/Features/TokenAccess/TokenAccessHandler.mjs'
import UserGetter from '../../../app/src/Features/User/UserGetter.mjs'
import ProjectCreationHandler from '../../../app/src/Features/Project/ProjectCreationHandler.mjs'
import ProjectDeleter from '../../../app/src/Features/Project/ProjectDeleter.mjs'
import ProjectRootDocManager from '../../../app/src/Features/Project/ProjectRootDocManager.mjs'
import ProjectEntityHandler from '../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import DocumentUpdaterHandler from '../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import HistoryManager from '../../../app/src/Features/History/HistoryManager.mjs'
import EditorController from '../../../app/src/Features/Editor/EditorController.mjs'
import { createVault } from './vault.mjs'
import { createGit } from './run.mjs'
import { createSync } from './sync.mjs'
import { createGitStore, CREDENTIALS, LINKS } from './store.mjs'
import { createWriterProject } from './project.mjs'
import { createOperations } from './operations.mjs'
import { createGitHandlers } from './handlers.mjs'
import { createPrivateGit } from './private.mjs'
import { privateLibraryRequest } from '../maps/handlers.mjs'

const updater = () => Settings.apis.documentupdater.url.replace(/\/$/, '')
const config = () => Settings.litralibGit ?? {}
// The invite secret native-settings.cjs hands Overleaf (projectInviteEncryptorOptions), at least 128 bits of hex.
function vaultSecret() {
  const options = Settings.projectInviteEncryptorOptions
  const secret = options?.cipherPasswords?.[options?.cipherLabel]
  return typeof secret === 'string' && /^(?:[0-9a-f]{2}){16,}$/i.test(secret) ? secret : null
}
export const gitEnabled = () => process.env.LITRALIB_WRITING_GIT !== 'off' && config().enabled === true && Boolean(vaultSecret()) && path.isAbsolute(config().dataDir ?? '')
// A Writer user as the Git operations take one (their name goes on jobs, last syncs and commits).
async function writerUser(id) {
  const user = await UserGetter.promises.getUser(id, { first_name: 1, last_name: 1, email: 1 })
  return user ? { id: String(id), firstName: user.first_name ?? '', lastName: user.last_name ?? '', email: user.email ?? '' } : null
}
const log = (error, context) => logger.warn({ context, err: { name: error?.name, message: String(error?.message ?? '').slice(0, 300) } }, 'litralib git step failed')

// A deleted project's link and working copy (the library's delete; Overleaf's own soft delete fires no hook, and
// project-metadata-hooks.mjs removes both when a deleted project expires). Through the running operations when Git is
// on, so a job running for the project finishes first; otherwise directly.
let running = null
export async function forgetGitProject(projectId) {
  const id = String(projectId ?? '').toLowerCase()
  if (!/^[a-f0-9]{24}$/.test(id)) return
  if (running) return running.forget(id)
  await (await getCollectionInternal(LINKS)).deleteOne({ projectId: id })
  const { dataDir } = config()
  if (typeof dataDir === 'string' && path.isAbsolute(dataDir)) await fs.promises.rm(path.join(dataDir, 'git', id), { recursive: true, force: true })
}

export function createNativeGitHandlers() {
  const { dataDir, tempRoot } = config()
  // The local file:// transport only in a test profile (settings already drop it in production).
  const testRoot = !Settings.litralibProduction && config().testRoot ? config().testRoot : null
  let ready = null
  const open = () => ready ??= (async () => {
    const credentials = await getCollectionInternal(CREDENTIALS), links = await getCollectionInternal(LINKS)
    await credentials.createIndex({ userId: 1, createdAt: 1 }, { name: 'litralib_git_credentials_v1', maxTimeMS: 5000 })
    await links.createIndex({ projectId: 1 }, { name: 'litralib_git_links_v1', unique: true, maxTimeMS: 5000 })
    return createGitStore({ credentials, links })
  })().catch(error => { ready = null; throw error })
  const lazy = part => new Proxy({}, { get: (_, name) => async (...args) => (await open())[part][name](...args) })
  const store = { credentials: lazy('credentials'), links: lazy('links') }
  const git = createGit({ tempRoot, testRoot })
  const project = createWriterProject({
    // ProjectCreationHandler.mjs:45 createBlankProject(ownerId, projectName, attributes, options): a root folder only.
    create: async (userId, name) => String((await ProjectCreationHandler.promises.createBlankProject(userId, name))._id),
    // A clone that failed after its project was made: deleted, then expired at once (nobody has seen it).
    destroy: async (projectId, userId) => {
      await ProjectDeleter.promises.deleteProject(projectId, { deleterUser: { _id: userId }, deletedReason: 'litralib-git-clone-failed' })
      await ProjectDeleter.promises.expireDeletedProject(projectId).catch(error => log(error, 'git clone expire'))
    },
    setMain: projectId => ProjectRootDocManager.promises.setRootDocAutomatically(projectId),
    flush: projectId => DocumentUpdaterHandler.promises.flushProjectToMongo(projectId),
    docs: async projectId => Object.entries(await ProjectEntityHandler.promises.getAllDocs(projectId)).map(([name, doc]) => ({ path: name, id: String(doc._id), lines: doc.lines })),
    files: async projectId => Object.entries(await ProjectEntityHandler.promises.getAllFiles(projectId)).map(([name, file]) => ({ path: name, id: String(file._id), hash: file.hash })),
    tree: async projectId => {
      const { docs, files } = await ProjectEntityHandler.promises.getAllEntities(projectId)
      return { docs: docs.map(({ path: name, doc }) => ({ path: name, id: String(doc._id) })), files: files.map(({ path: name, file }) => ({ path: name, id: String(file._id), hash: file.hash })) }
    },
    readBlob: async (projectId, hash, target) => {
      const { stream } = await HistoryManager.promises.requestBlobWithProjectId(projectId, hash)
      await pipeline(stream, fs.createWriteStream(target, { flags: 'wx', mode: 0o600 }))
    },
    readDoc: async (projectId, docId) => {
      try {
        const doc = await DocumentUpdaterHandler.promises.getDocument(projectId, docId, -1)
        return Array.isArray(doc?.lines) && Number.isSafeInteger(doc.version) ? { lines: doc.lines, version: doc.version } : null
      } catch (error) { if (error?.response?.status === 404) return null; throw error }
    },
    // The document-updater compare-and-set route (document-cas-patches.mjs): 409 when the version moved.
    writeDoc: async (projectId, docId, lines, expectedVersion, userId, source) => {
      const response = await fetch(updater() + '/project/' + projectId + '/doc/' + docId + '/litralib-cas', {
        method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lines, expectedVersion, source, user_id: userId }), signal: AbortSignal.timeout(35000),
      })
      await response.body?.cancel().catch(() => {})
      if (response.status === 409) return 'conflict'
      if (!response.ok) throw Error('Document write failed')
      return 'ok'
    },
    // EditorController.mjs:202/244/399 take (..., source, userId).
    upsertDoc: (projectId, target, lines, userId, source) => EditorController.promises.upsertDocWithPath(projectId, target, lines, source, userId),
    upsertFile: (projectId, target, fsPath, userId, source) => EditorController.promises.upsertFileWithPath(projectId, target, fsPath, null, source, userId),
    remove: (projectId, target, userId, source) => EditorController.promises.deleteEntityWithPath(projectId, target, source, userId),
    textExtensions: Settings.textExtensions, editableFilenames: Settings.editableFilenames, maxDocLength: Settings.max_doc_length,
    onError: log,
  })
  const operations = createOperations({
    store, vault: createVault(vaultSecret()), git, sync: createSync({ git }), project,
    dataDir, scratchDir: path.join(dataDir, 'git', '.scratch'), testRoot, github: config().github === true, onError: log,
  })
  running = operations
  void operations.cleanup().catch(error => log(error, 'git scratch cleanup'))
  // Private directories (a key may be in one) left by a process that was killed before its own cleanup ran.
  void git.sweep().catch(error => log(error, 'git temp sweep'))
  const handlers = createGitHandlers({
    operations, enabled: gitEnabled, onError: log,
    userFor: async req => {
      const id = SessionManager.getLoggedInUserId(req.session)
      return id ? writerUser(id) : null
    },
    canWrite: (req, projectId) => AuthorizationManager.promises.canUserWriteProjectContent(new mongodb.ObjectId(SessionManager.getLoggedInUserId(req.session)), projectId, TokenAccessHandler.getRequestToken(req, projectId)),
  })
  return { ...handlers, operations }
}

// The library's private Git routes (private.mjs), loopback + shared secret. operations: the running Git operations
// (createNativeGitHandlers().operations), or null while Git is off (access then says enabled:false, the rest 404).
// limitClone(userId): Writer's own clone limiter, keyed as its route keys it; rate: { read(accountId), write(accountId) }.
export function createNativePrivateGit({ operations = null, userForAccount, limitClone, rate }) {
  return createPrivateGit({
    authorized: req => privateLibraryRequest(req), enabled: () => Boolean(operations) && gitEnabled(),
    userForAccount, userById: writerUser, operations, limitClone, rate, onError: log,
  })
}
