// SPDX-License-Identifier: AGPL-3.0-only
// Starting a Writer project from a LitraLib template or as a copy of one's own project (both places: LitraLib's
// Writing page through the private create, and Writer's own New project menu through the routes below).
//   Template: the library's zip goes through Overleaf's own zip import (same filters and limits as an upload, folders
//   and names kept), then the main document and the compiler the template names.
//   Copy: Overleaf's own duplicate (current files, compiler, main document; no History, comments, chat, sharing or
//   tags), only for a project the person owns, plus its spelling language.
//   GET  /litralib/templates          -> { templates: [...] | null, projects: [{ id, name, lastUpdated }] }
//   POST /litralib/templates/create   { name, requestId, template? | copyOf? } -> { projectId }
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { cleanName, createOnce, fail, startChoice } from '../projects/private.mjs'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

// deps: { library: { list(accountId), zip(accountId, id) }, importZip(userId, name, file) -> projectId,
// setRootDocFromName(projectId, path), setCompiler(projectId, compiler), duplicate(userId, projectId, name) -> projectId,
// projectFor(projectId) -> { owner, spellCheckLanguage } | null, setSpellCheckLanguage(projectId, code),
// ownedProjects(userId) -> [{ id, name, lastUpdated }], tempDir, onError(error, context) }
export function createProjectStarter({ library, importZip, setRootDocFromName, setCompiler, duplicate, projectFor, setSpellCheckLanguage, ownedProjects, tempDir, onError = () => {} }) {
  async function fromTemplate(userId, name, accountId, template) {
    const { bytes, main, compiler } = await library.zip(accountId, template)
    await fs.mkdir(tempDir, { recursive: true })
    const file = path.join(tempDir, 'litralib-template-' + crypto.randomBytes(12).toString('hex') + '.zip')
    let projectId
    try {
      await fs.writeFile(file, bytes, { mode: 0o600 })
      projectId = await importZip(userId, name, file)
    } catch (error) {
      // Overleaf's own refusals of the zip (invalid, empty, too large) are permanent: say so instead of "try again".
      if (/Zip(File|ContentsTooLarge)Error$/.test(error?.constructor?.name ?? '') || /^(invalid_zip_file|empty_zip_file|zip_contents_too_large)$/.test(error?.message ?? '')) throw fail(400, 'Writer cannot import this template. Ask your Admin to check its zip.')
      throw error
    } finally { await fs.rm(file, { force: true }) }
    // The project exists now: a main document or compiler that cannot be set is logged, never a lost project.
    if (main) await Promise.resolve(setRootDocFromName(projectId, main)).catch(error => onError(error, 'template main document'))
    await Promise.resolve(setCompiler(projectId, compiler)).catch(error => onError(error, 'template compiler'))
    return projectId
  }
  async function copyOf(userId, name, source) {
    const original = await Promise.resolve(projectFor(source)).catch(() => null)
    if (!original || String(original.owner) !== String(userId)) throw fail(404, 'This project is not available to copy.')
    const projectId = await duplicate(userId, source, name)
    if (original.spellCheckLanguage !== undefined) await Promise.resolve(setSpellCheckLanguage(projectId, original.spellCheckLanguage)).catch(error => onError(error, 'copy spelling language'))
    return projectId
  }
  return {
    async create(userId, name, { accountId, template, copyOf: source } = {}) {
      if (template) return fromTemplate(userId, name, accountId, template)
      if (source) return copyOf(userId, name, source)
      throw fail(400, 'Choose a template or one of your projects.')
    },
    async choices({ accountId, userId }) {
      const [templates, projects] = await Promise.all([library.list(accountId), ownedProjects(userId)])
      return { templates, projects: projects.slice(0, 200) }
    },
  }
}

// deps: { starter, userId(req), accountFor(req) -> accountId|null, once }
export function createTemplateRoutes({ starter, userId, accountFor, once = createOnce() }) {
  const route = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store')
    try {
      const user = userId(req), accountId = user ? await accountFor(req) : null
      if (!user || !accountId) throw fail(403, 'Sign in with your LitraLib account to use templates.')
      res.json(await fn(req.body && typeof req.body === 'object' ? req.body : {}, user, accountId))
    } catch (error) {
      const status = Number.isSafeInteger(error?.status) && error.status >= 400 && error.status < 500 ? error.status : 502
      res.status(status).json({ error: status === 502 ? (error?.status === 503 ? error.message : 'Writer could not create the project. Try again shortly.') : error.message })
    }
  }
  return {
    choices: route(async (input, user, accountId) => starter.choices({ accountId, userId: user })),
    create: route(async (input, user, accountId) => {
      const name = cleanName(input.name)
      if (!name) throw fail(400, 'Name the project.')
      if (typeof input.requestId !== 'string' || !UUID.test(input.requestId)) throw fail(400, 'Start again.')
      const choice = startChoice(input)
      if (!Object.keys(choice).length) throw fail(400, 'Choose a template or one of your projects.')
      return { projectId: await once(input.requestId, accountId, () => starter.create(user, name, { accountId, ...choice })) }
    }),
  }
}
