// SPDX-License-Identifier: AGPL-3.0-only
// Native wiring for library reference links, quote anchors and map sections: session user -> stored litralib
// binding -> library account ID; one library client and one lazily indexed collection each.
import Settings from '@overleaf/settings'
import { getCollectionInternal } from '../../../app/src/infrastructure/mongodb.mjs'
import SessionManager from '../../../app/src/Features/Authentication/SessionManager.mjs'
import UserGetter from '../../../app/src/Features/User/UserGetter.mjs'
import { createReferenceHandlers } from './handlers.mjs'
import { createReferenceLibrary } from './library.mjs'
import { createReferenceStore } from './store.mjs'
import { createQuoteHandlers } from '../quotes/handlers.mjs'
import { createQuoteStore } from '../quotes/store.mjs'
import { createMapHandlers, createPrivateMapSections, privateLibraryRequest } from '../maps/handlers.mjs'
import { createMapLinkStore } from '../maps/store.mjs'
import { createScaffoldApplier } from '../maps/scaffold.mjs'
import { newAnchorId } from '../quotes/insert.mjs'
import DocumentUpdaterHandler from '../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import { createNotesHandlers } from '../notes/handlers.mjs'
import { externalIdentity } from '../sso/users.mjs'
import { createPrivateSignOut } from '../sso/private-signout.mjs'
import UserSessionsManager from '../../../app/src/Features/User/UserSessionsManager.mjs'
import AuthorizationManager from '../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import ProjectGetter from '../../../app/src/Features/Project/ProjectGetter.mjs'
import ProjectCreationHandler from '../../../app/src/Features/Project/ProjectCreationHandler.mjs'
import ProjectEntityUpdateHandler from '../../../app/src/Features/Project/ProjectEntityUpdateHandler.mjs'
import EditorController from '../../../app/src/Features/Editor/EditorController.mjs'
import logger from '@overleaf/logger'
import { createPaperAdder } from './add.mjs'
import { createPrivateProjects, createOnce, fail, memberGroup, projectFacts, finishRows, newestFirst } from '../projects/private.mjs'
import ProjectDuplicator from '../../../app/src/Features/Project/ProjectDuplicator.mjs'
import ProjectDeleter from '../../../app/src/Features/Project/ProjectDeleter.mjs'
import { DeletedProjectReasons } from '../../../app/src/Features/Project/DeletedProjectReasons.mjs'
import CollaboratorsHandler from '../../../app/src/Features/Collaborators/CollaboratorsHandler.mjs'
import TagsHandler from '../../../app/src/Features/Tags/TagsHandler.mjs'
import EditorRealTimeController from '../../../app/src/Features/Editor/EditorRealTimeController.mjs'
import Errors from '../../../app/src/Features/Errors/Errors.js'
import { forgetGitProject, gitEnabled } from '../git/native.mjs'
import { LINKS } from '../git/store.mjs'
import { createNativeStarter } from '../templates/native.mjs'
import { createTemplateRoutes } from '../templates/create.mjs'

const userId = req => SessionManager.getLoggedInUserId(req.session)
const publicOrigin = () => process.env.LITRALIB_PUBLIC_URL || ''
export async function accountFor(req) {
  const id = userId(req)
  if (!id) return null
  const user = await UserGetter.promises.getUser(id, { thirdPartyIdentifiers: 1 })
  const binding = user?.thirdPartyIdentifiers?.find(value => value.providerId === 'litralib' && value.issuer === process.env.LITRALIB_PUBLIC_URL)
  return typeof binding?.accountId === 'string' ? binding.accountId : null
}
function lazyStore(name, index, create, more = []) {
  let store
  return async () => {
    if (!store) {
      const collection = await getCollectionInternal(name)
      for (const each of [index, ...more]) await collection.createIndex(...each)
      store = create({ collection })
    }
    return store
  }
}

// The paper's library reference links (one store per process), shared with the Writer Agent's link reads.
export const referenceLinks = lazyStore('litralibReferenceLinks', [{ project: 1, key: 1 }, { name: 'litralib_reference_links_v1', maxTimeMS: 5000 }], createReferenceStore)
// The research-map links of every paper (also read by the Agent for a section's points, agent/native.mjs).
export const mapLinkStore = lazyStore('litralibMapLinks', [{ project: 1, insertedAt: 1 }, { name: 'litralib_map_links_v1', maxTimeMS: 5000 }], createMapLinkStore,
  [[{ accountId: 1, mapId: 1 }, { name: 'litralib_map_links_account_v1', maxTimeMS: 5000 }]])

// The Writer user bound to a library account (also the library's private Git routes, git/native.mjs).
export async function userForAccount(accountId) {
  const user = await (await getCollectionInternal('users')).findOne({ 'thirdPartyIdentifiers.litralibId': externalIdentity(process.env.LITRALIB_PUBLIC_URL, accountId) }, { projection: { _id: 1 } })
  return user?._id ? String(user._id) : null
}
const writerOrigin = () => String(Settings.siteUrl || '') // public origin + mount, e.g. https://host/writer

export function createNativeLibraryHandlers({ readBibliography, readSources }) {
  const library = createReferenceLibrary({ origin: process.env.LITRALIB_URL, secret: process.env.PAPERLIB_WRITER_SSO_SECRET })
  const links = referenceLinks
  const quotes = lazyStore('litralibQuoteAnchors', [{ project: 1, insertedAt: 1 }, { name: 'litralib_quote_anchors_v1', maxTimeMS: 5000 }], createQuoteStore)
  const mapLinks = mapLinkStore
  // Server-side add of a library paper to the paper's .bib (native locked append; History credits the user).
  const addPaper = createPaperAdder({
    library, readBibliography, readSources, store: links,
    append: (projectId, docId, lines, user) => ProjectEntityUpdateHandler.promises.appendToDocWithPath(projectId, docId, lines, 'litralib', user),
    createBib: async (projectId, name, lines, user) => {
      const project = await ProjectGetter.promises.getProject(projectId, { rootFolder: 1 })
      return String((await EditorController.promises.addDoc(projectId, project.rootFolder[0]._id, name, lines, 'litralib', user))._id)
    },
  })
  // One request-ID rule for every new project, from LitraLib's Writing page or Writer's own menu.
  const once = createOnce()
  const starter = createNativeStarter()
  // The Writing page's rows (projects/private.mjs builds them): owner and last editor names from users, Git links when
  // the Git release is on. Membership as Overleaf's own project list finds it.
  const FIELDS = { _id: 1, name: 1, lastUpdated: 1, lastUpdatedBy: 1, owner_ref: 1, archived: 1, trashed: 1 }
  const MEMBERS = { ...FIELDS, collaberator_refs: 1, readOnly_refs: 1, reviewer_refs: 1, tokenAccessReadAndWrite_refs: 1, tokenAccessReadOnly_refs: 1, publicAccesLevel: 1 }
  const describe = async facts => {
    const people = [...new Set(facts.flatMap(fact => [fact.ownerId, fact.updatedById]).filter(Boolean))]
    const [users, git] = await Promise.all([
      people.length ? UserGetter.promises.getUsers(people, { first_name: 1, last_name: 1, email: 1 }) : [],
      facts.length && gitEnabled() ? getCollectionInternal(LINKS).then(c => c.find({ projectId: { $in: facts.map(fact => fact.id) } }, { projection: { projectId: 1, display: 1 } }).toArray()) : [],
    ])
    return finishRows(facts, new Map(users.map(user => [String(user._id), user])), new Map(git.map(link => [link.projectId, link.display])))
  }
  // Overleaf's own refusals, as plain sentences (the name is already cleaned, so these are rare).
  const plain = error => {
    if (error instanceof Errors.InvalidNameError) return fail(400, 'Writer cannot use this name. Choose another.')
    if (error instanceof Errors.FileTooLargeError) return fail(409, 'A file in this project is too large to copy.')
    return error
  }
  return {
    references: createReferenceHandlers({ userId, accountFor, library, readBibliography, readSources, publicOrigin, store: links, addPaper }),
    projects: createPrivateProjects({
      authorized: req => privateLibraryRequest(req), userForAccount, addPaper,
      // The library's "Cited in" / "Quoted in": reference links to the paper, and the account's own quote anchors.
      paperUses: async ({ projectIds, paperId, accountId }) => {
        const [cited, quoted] = await Promise.all([(await links()).byPaper(projectIds, paperId), (await quotes()).byPaper(projectIds, paperId, accountId)])
        return { cited, quoted }
      },
      // Archived and trashed included (the page has those views); the 500 newest get names.
      listProjects: async user => {
        const groups = await ProjectGetter.promises.findAllUsersProjects(user, FIELDS)
        return describe(newestFirst(Object.entries(groups).flatMap(([group, rows]) => rows.map(project => projectFacts(project, group, user)))))
      },
      projectState: async (user, projectId) => {
        const project = await ProjectGetter.promises.getProject(projectId, MEMBERS)
        const group = memberGroup(project, user)
        return group ? (await describe([projectFacts(project, group, user)]))[0] : null
      },
      // As upstream's own routes do: EditorController renames and tells open editors; the copy is Overleaf's "Make a
      // copy"; archive and trash are the person's own; delete is Overleaf's soft delete (an admin can restore it until
      // it expires; its Git link and working copy go at once, so a restored project is connected again by hand); leave
      // is CollaboratorsController's removeSelfFromProject.
      rename: (user, projectId, name) => EditorController.promises.renameProject(projectId, name).catch(error => { throw plain(error) }),
      copy: async (user, projectId, name) => String((await ProjectDuplicator.promises.duplicate({ _id: user }, projectId, name, []).catch(error => { throw plain(error) }))._id),
      setArchived: (user, projectId, on) => on ? ProjectDeleter.promises.archiveProject(projectId, user) : ProjectDeleter.promises.unarchiveProject(projectId, user),
      setTrashed: (user, projectId, on) => on ? ProjectDeleter.promises.trashProject(projectId, user) : ProjectDeleter.promises.untrashProject(projectId, user),
      remove: async (user, projectId) => {
        await ProjectDeleter.promises.deleteProject(projectId, { deleterUser: { _id: user }, deletedReason: DeletedProjectReasons.USER })
        // Not awaited: it waits for a Git job still running for the project, which must not hold the answer.
        void forgetGitProject(projectId).catch(error => logger.warn({ context: 'git forget', err: { name: error?.name, message: String(error?.message ?? '').slice(0, 300) } }, 'litralib project delete step failed'))
      },
      leave: async (user, projectId) => {
        await CollaboratorsHandler.promises.removeUserFromProject(projectId, user)
        EditorRealTimeController.emitToRoom(projectId, 'userRemovedFromProject', user)
        EditorRealTimeController.emitToRoom(projectId, 'project:membership:changed', { members: true })
        await TagsHandler.promises.removeProjectFromAllTags(user, projectId)
      },
      createProject: async (user, name, choice) => choice ? starter.create(user, name, choice) : String((await ProjectCreationHandler.promises.createBasicProject(user, name))._id),
      once,
      onError: (error, context) => logger.warn({ context, err: { name: error?.name, message: String(error?.message ?? '').slice(0, 300) } }, 'litralib project start step failed'),
      // A start from a research map: Overleaf's own set-document on the new project's main file, credited to the user.
      applyScaffold: createScaffoldApplier({
        readSources, links: mapLinks, newId: newAnchorId,
        setDocument: (projectId, docId, user, lines) => DocumentUpdaterHandler.promises.setDocument(projectId, docId, user, lines, 'litralib'),
      }),
      canWrite: (user, project) => AuthorizationManager.promises.canUserWriteProjectContent(user, project, null),
    }),
    templates: createTemplateRoutes({ starter, userId, accountFor, once }),
    quotes: createQuoteHandlers({ userId, accountFor, library, readSources, publicOrigin, quotes, links }),
    notes: createNotesHandlers({ accountFor, library, links, publicOrigin }),
    maps: createMapHandlers({ userId, accountFor, library, links: mapLinks, readSources, publicOrigin }),
    mapSections: createPrivateMapSections({
      authorized: req => privateLibraryRequest(req), userForAccount,
      canRead: (user, project) => AuthorizationManager.promises.canUserReadProject(user, project, null),
      projectName: async project => (await ProjectGetter.promises.getProject(project, { name: 1 }))?.name || '',
      links: mapLinks, readSources, writerOrigin,
    }),
    signOut: createPrivateSignOut({ authorized: req => privateLibraryRequest(req), userForAccount, removeSessions: id => UserSessionsManager.promises.removeSessionsFromRedis({ _id: id }, null) }),
  }
}
