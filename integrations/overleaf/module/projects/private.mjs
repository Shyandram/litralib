// SPDX-License-Identifier: AGPL-3.0-only
// LitraLib's "Writing projects": the library calls these on Writer's loopback web port with the shared sign-in secret
// (the public gateway blocks /internal/). Writer finds its own user from the library account ID, never from an ID the
// library sends, and checks native project access itself.
//   POST /internal/litralib/projects            {accountId}                         -> {projects:[row]}  (newest first, at most 500)
//     row: {id,name,lastUpdated,access,owner:{name},lastUpdatedBy:{name}|null,archived,trashed,git:{display}|null},
//     archived and trashed for this person (Overleaf's meaning), both included. Names are display names, never emails.
//   POST /internal/litralib/projects/manage     {accountId,projectId,action,name?}  -> {project: row|null, copyId?}
//     rename (owner) · copy (any member) · archive · unarchive · trash · untrash (any member, for that person only) ·
//     delete (owner, from their trash; Overleaf's soft delete) · leave (not the owner, from their trash)
//   POST /internal/litralib/projects/create     {accountId,name,requestId,template?|copyOf?,scaffold?} -> {projectId,outline?}   (same requestId: same project)
//     scaffold: a research map's storyline (maps/scaffold.mjs). outline: {linked,dropped}, or {failed:true} when the
//     project was made but its outline was not.
//   POST /internal/litralib/projects/add-paper  {accountId,projectId,paperId,documentId?,ownFile?} -> {key,path,added,created,needsBibliography}
//   POST /internal/litralib/projects/uses       {accountId,paperId}                  -> {projects:[{id,name,keys,quotes}]}
//     The person's projects (not in their trash) whose references link the library paper (keys) or that hold quotes of
//     the person's own highlights on it (quotes: annotation IDs). Other people's quotes are never listed.
const ACCOUNT = /^(?:admin|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const ID = /^[a-f0-9]{24}$/
import { cleanScaffold } from '../maps/scaffold.mjs'
const TEMPLATE = /^(kit-[a-z0-9-]{1,40}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/
export const fail = (status, error, extra = {}) => Object.assign(new Error(error), { status, extra })
export const cleanName = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) : ''
// How a new project starts: blank ({}), from a library template ({ template }) or as a copy of one's own ({ copyOf }).
export function startChoice(input) {
  const { template, copyOf } = input
  if (template === undefined && copyOf === undefined) return {}
  const ok = (template === undefined) !== (copyOf === undefined) && (template === undefined || (typeof template === 'string' && TEMPLATE.test(template))) && (copyOf === undefined || (typeof copyOf === 'string' && ID.test(copyOf)))
  if (!ok) throw fail(400, 'Choose a template or one of your projects.')
  return template !== undefined ? { template } : { copyOf }
}
// The same request ID from the same account gives the same new project for 10 minutes (a repeated click or retry).
export function createOnce(now = Date.now) {
  const made = new Map() // requestId -> {accountId, projectId|Promise, at}
  return async (requestId, accountId, work) => {
    for (const [id, row] of made) if (now() - row.at > 10 * 60 * 1000) made.delete(id)
    const previous = made.get(requestId)
    if (previous) { if (previous.accountId !== accountId) throw fail(409, 'Start again.'); return await previous.projectId }
    const row = { accountId, at: now(), projectId: work() }
    made.set(requestId, row)
    try { row.projectId = await row.projectId } catch (error) { made.delete(requestId); throw error }
    return row.projectId
  }
}

// A person as the Writing page shows them: first and last name, else the email's local part (never the address).
export function displayName(user) {
  const full = [user?.first_name, user?.last_name].map(part => typeof part === 'string' ? part.trim() : '').filter(Boolean).join(' ')
  return (full || (typeof user?.email === 'string' ? user.email.split('@')[0].trim() : '')).slice(0, 200)
}
export const ACCESS = { owned: 'owner', readAndWrite: 'edit', tokenReadAndWrite: 'edit', review: 'review', readOnly: 'view', tokenReadOnly: 'view' }
const has = (list, userId) => Array.isArray(list) && list.some(id => String(id) === String(userId))
// The person's group for one project, in ProjectGetter.findAllUsersProjects' order; link-sharing members count only while
// the paper's link sharing is on (CollaboratorsGetter.getProjectsUserIsMemberOf). null: not a member.
export function memberGroup(project, userId) {
  if (!project) return null
  if (String(project.owner_ref) === String(userId)) return 'owned'
  if (has(project.collaberator_refs, userId)) return 'readAndWrite'
  if (has(project.readOnly_refs, userId)) return 'readOnly'
  const links = project.publicAccesLevel === 'tokenBased'
  if (links && has(project.tokenAccessReadAndWrite_refs, userId)) return 'tokenReadAndWrite'
  if (links && has(project.tokenAccessReadOnly_refs, userId)) return 'tokenReadOnly'
  if (has(project.reviewer_refs, userId)) return 'review'
  return null
}
// One project as ProjectListController._formatProjectInfo sees it: archived wins over trashed, and a view-only link
// does not reveal who owns or last changed the project.
export function projectFacts(project, group, userId) {
  const archived = has(project.archived, userId)
  const hidden = group === 'tokenReadOnly'
  return {
    id: String(project._id), name: typeof project.name === 'string' && project.name ? project.name : 'Untitled project',
    lastUpdated: project.lastUpdated ? new Date(project.lastUpdated).toISOString() : null, access: ACCESS[group] || 'view',
    archived, trashed: has(project.trashed, userId) && !archived,
    ownerId: hidden || project.owner_ref == null ? null : String(project.owner_ref),
    updatedById: hidden || project.lastUpdatedBy == null ? null : String(project.lastUpdatedBy),
  }
}
// users: Map userId -> {first_name,last_name,email}; git: Map projectId -> display.
export function finishRows(facts, users, git) {
  return facts.map(fact => row({
    ...fact, owner: { name: fact.ownerId ? displayName(users.get(fact.ownerId)) : '' },
    lastUpdatedBy: fact.updatedById && users.has(fact.updatedById) ? { name: displayName(users.get(fact.updatedById)) } : null,
    git: git.has(fact.id) ? { display: git.get(fact.id) } : null,
  }))
}
// Exactly the contract's fields, whatever the native side found.
const text = (value, max = 200) => typeof value === 'string' ? value.slice(0, max) : ''
function row(p) {
  return {
    id: String(p.id), name: text(p.name, 150), lastUpdated: typeof p.lastUpdated === 'string' ? p.lastUpdated : null,
    access: ['owner', 'edit', 'review', 'view'].includes(p.access) ? p.access : 'view',
    owner: { name: text(p.owner?.name) }, lastUpdatedBy: p.lastUpdatedBy ? { name: text(p.lastUpdatedBy.name) } : null,
    archived: p.archived === true, trashed: p.trashed === true,
    git: p.git && typeof p.git.display === 'string' ? { display: text(p.git.display) } : null,
  }
}
export const LIST_LIMIT = 500
// Newest first, undated last, at most 500.
export const newestFirst = projects => [...projects].sort((a, b) => (a.lastUpdated === null) - (b.lastUpdated === null) || String(b.lastUpdated).localeCompare(String(a.lastUpdated))).slice(0, LIST_LIMIT)
const copyName = name => (cleanName(name).slice(0, 150 - ' (copy)'.length).trim() || 'Untitled project') + ' (copy)'
const ACTIONS = new Set(['rename', 'copy', 'archive', 'unarchive', 'trash', 'untrash', 'delete', 'leave'])

// deps: { authorized(req), userForAccount(accountId) -> userId|null, listProjects(userId) -> [row],
// createProject(userId, name) -> projectId, canWrite(userId, projectId), addPaper({accountId,projectId,userId,paperId,documentId}),
// now() }
// createProject(userId, name, { accountId, template } | { accountId, copyOf } | {}) -> projectId
// applyScaffold({ projectId, userId, accountId, scaffold, blank }) -> { linked, dropped }
// Management (each acts as userId; Writer's own handlers): projectState(userId, projectId) -> row | null (null: not a
// member), rename(userId, projectId, name), copy(userId, projectId, name) -> projectId, setArchived(userId, projectId, on),
// setTrashed(userId, projectId, on), remove(userId, projectId), leave(userId, projectId).
// paperUses({ projectIds, paperId, accountId }) -> { cited: [{ projectId, key }], quoted: [{ projectId, annotationId }] }
export function createPrivateProjects({ authorized, userForAccount, listProjects, createProject, canWrite, addPaper, applyScaffold, projectState, rename, copy, setArchived, setTrashed, remove, leave, paperUses, onError = () => {}, now = Date.now, once = createOnce(now) }) {
  const route = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store')
    try {
      if (!authorized(req)) throw fail(401, 'Not allowed.')
      const input = req.body && typeof req.body === 'object' ? req.body : {}
      if (typeof input.accountId !== 'string' || !ACCOUNT.test(input.accountId)) throw fail(400, 'Send accountId.')
      const userId = await userForAccount(input.accountId)
      res.json(await fn(input, userId))
    } catch (error) {
      const status = Number.isSafeInteger(error?.status) && error.status >= 400 && error.status < 500 ? error.status : 502
      res.status(status).json({ error: status === 502 ? 'Writer projects are unavailable.' : error.message, ...(status === 502 ? {} : error.extra || {}) })
    }
  }
  return {
    list: route(async (input, userId) => ({ projects: userId ? newestFirst((await listProjects(userId)).map(row)) : [] })),
    uses: route(async (input, userId) => {
      if (typeof input.paperId !== 'string' || !UUID.test(input.paperId)) throw fail(400, 'Send paperId.')
      if (!userId || !paperUses) return { projects: [] }
      const projects = newestFirst((await listProjects(userId)).map(row)).filter(project => !project.trashed)
      if (!projects.length) return { projects: [] }
      const { cited = [], quoted = [] } = await paperUses({ projectIds: projects.map(project => project.id), paperId: input.paperId.toLowerCase(), accountId: input.accountId })
      const keys = new Map(), quotes = new Map()
      for (const { projectId, key } of cited) keys.set(projectId, [...new Set([...(keys.get(projectId) || []), key])])
      for (const { projectId, annotationId } of quoted) quotes.set(projectId, [...new Set([...(quotes.get(projectId) || []), annotationId])])
      return { projects: projects.filter(project => keys.has(project.id) || quotes.has(project.id)).slice(0, 50)
        .map(project => ({ id: project.id, name: project.name, keys: (keys.get(project.id) || []).slice(0, 20), quotes: (quotes.get(project.id) || []).slice(0, 200) })) }
    }),
    manage: route(async (input, userId) => {
      const { projectId, action } = input
      if (typeof projectId !== 'string' || !ID.test(projectId)) throw fail(400, 'Send projectId.')
      if (typeof action !== 'string' || !ACTIONS.has(action)) throw fail(400, 'Choose an action.')
      const name = input.name === undefined && action === 'copy' ? null : cleanName(input.name)
      if ((action === 'rename' || action === 'copy') && name === '') throw fail(400, 'Name the project.')
      if (!userId) throw fail(409, 'Open Writer once to set up your account, then try again.', { code: 'WRITER_ACCOUNT_MISSING' })
      const state = await projectState(userId, projectId)
      if (!state) throw fail(404, 'This project is not available to your account.')
      const owner = state.access === 'owner'
      const fresh = async () => { const current = await projectState(userId, projectId); return { project: current ? row(current) : null } }
      switch (action) {
        case 'rename':
          if (!owner) throw fail(409, 'Only the owner can rename this project.')
          await rename(userId, projectId, name)
          return fresh()
        case 'copy': {
          const copyId = String(await copy(userId, projectId, name ?? copyName(state.name)))
          if (!ID.test(copyId)) throw new Error('copy returned no project')
          return { project: row(state), copyId }
        }
        case 'archive': case 'unarchive':
          await setArchived(userId, projectId, action === 'archive')
          return fresh()
        case 'trash': case 'untrash':
          await setTrashed(userId, projectId, action === 'trash')
          return fresh()
        case 'delete':
          if (!owner) throw fail(409, 'Only the owner can delete this project.')
          if (state.trashed !== true) throw fail(409, 'Move the project to Trash first.')
          await remove(userId, projectId)
          return { project: null }
        case 'leave':
          if (owner) throw fail(409, 'The owner cannot leave their own project.')
          if (state.trashed !== true) throw fail(409, 'Move the project to Trash first.')
          await leave(userId, projectId)
          return { project: null }
      }
    }),
    create: route(async (input, userId) => {
      const name = cleanName(input.name)
      if (!name) throw fail(400, 'Name the project.')
      if (typeof input.requestId !== 'string' || !UUID.test(input.requestId)) throw fail(400, 'Send requestId.')
      const choice = startChoice(input)
      // The account has not opened Writer yet: it must sign in once so Writer can create its account.
      if (!userId) throw fail(409, 'Open Writer once to set up your account, then try again.', { code: 'WRITER_ACCOUNT_MISSING' })
      const extra = Object.keys(choice).length ? [{ accountId: input.accountId, ...choice }] : []
      if (input.scaffold === undefined) return { projectId: await once(input.requestId, input.accountId, () => createProject(userId, name, ...extra)) }
      const scaffold = applyScaffold && cleanScaffold(input.scaffold)
      if (!scaffold) throw fail(400, 'The research map outline could not be read.')
      // The outline is part of the one start: a repeated request gets the same project and the same report.
      return await once(input.requestId, input.accountId, async () => {
        const projectId = await createProject(userId, name, ...extra)
        const outline = await applyScaffold({ projectId, userId, accountId: input.accountId, scaffold, blank: !extra.length }).catch(error => { onError(error, 'scaffold'); return { failed: true } })
        return { projectId, outline }
      })
    }),
    addPaper: route(async (input, userId) => {
      if (typeof input.projectId !== 'string' || !ID.test(input.projectId) || typeof input.paperId !== 'string' || !UUID.test(input.paperId)) throw fail(400, 'Send projectId and paperId.')
      if (input.documentId !== undefined && (typeof input.documentId !== 'string' || !ID.test(input.documentId))) throw fail(400, 'Choose a bibliography file.')
      if (input.ownFile !== undefined && typeof input.ownFile !== 'boolean') throw fail(400, 'Choose a bibliography file.')
      // A missing or deleted project makes the native check throw; either way the answer is the same refusal.
      const allowed = userId ? await Promise.resolve(canWrite(userId, input.projectId)).catch(() => false) : false
      if (!allowed) throw fail(404, 'This project is not available to your account for editing.')
      try {
        return await addPaper({ accountId: input.accountId, projectId: input.projectId, userId, paperId: input.paperId.toLowerCase(), documentId: input.documentId, ...(input.ownFile ? { ownFile: true } : {}) })
      } catch (error) {
        if (Number.isSafeInteger(error?.status) && error.status < 500) throw fail(error.status, error.message, error.files ? { files: error.files } : {})
        throw error
      }
    }),
  }
}
