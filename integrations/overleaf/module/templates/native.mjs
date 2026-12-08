// SPDX-License-Identifier: AGPL-3.0-only
// Native wiring for project templates and copies: Overleaf's own zip import, root document, compiler, spelling
// language and duplicate; the library's templates over the Agent's private channel.
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import ProjectUploadManager from '../../../app/src/Features/Uploads/ProjectUploadManager.mjs'
import ProjectRootDocManager from '../../../app/src/Features/Project/ProjectRootDocManager.mjs'
import ProjectOptionsHandler from '../../../app/src/Features/Project/ProjectOptionsHandler.mjs'
import ProjectDuplicator from '../../../app/src/Features/Project/ProjectDuplicator.mjs'
import ProjectGetter from '../../../app/src/Features/Project/ProjectGetter.mjs'
import ProjectHelper from '../../../app/src/Features/Project/ProjectHelper.mjs'
import { createTemplateLibrary } from './client.mjs'
import { createProjectStarter } from './create.mjs'

export function createNativeStarter() {
  return createProjectStarter({
    library: createTemplateLibrary({ origin: process.env.LITRALIB_URL, secret: process.env.PAPERLIB_WRITER_SSO_SECRET }),
    importZip: async (userId, name, file) => String((await ProjectUploadManager.promises.createProjectFromZipArchiveWithName(userId, name, file)).project._id),
    setRootDocFromName: (projectId, main) => ProjectRootDocManager.promises.setRootDocFromName(projectId, main),
    setCompiler: (projectId, compiler) => ProjectOptionsHandler.promises.setCompiler(projectId, compiler),
    duplicate: async (userId, projectId, name) => String((await ProjectDuplicator.promises.duplicate({ _id: userId }, projectId, name, []))._id),
    projectFor: async projectId => {
      const project = await ProjectGetter.promises.getProject(projectId, { owner_ref: 1, spellCheckLanguage: 1 })
      return project ? { owner: String(project.owner_ref), spellCheckLanguage: project.spellCheckLanguage } : null
    },
    setSpellCheckLanguage: (projectId, code) => ProjectOptionsHandler.promises.setSpellCheckLanguage(projectId, code),
    // Projects the person owns and has not trashed (archived ones included), newest first.
    ownedProjects: async userId => {
      const groups = await ProjectGetter.promises.findAllUsersProjects(userId, { _id: 1, name: 1, lastUpdated: 1, archived: 1, trashed: 1 })
      return (groups.owned || []).filter(project => !ProjectHelper.isTrashed(project, userId))
        .map(project => ({ id: String(project._id), name: project.name || 'Untitled project', lastUpdated: project.lastUpdated ? new Date(project.lastUpdated).toISOString() : null }))
        .sort((a, b) => String(b.lastUpdated).localeCompare(String(a.lastUpdated)))
    },
    tempDir: Settings.path.dumpFolder,
    onError: (error, context) => logger.warn({ context, err: { name: error?.name, message: String(error?.message ?? '').slice(0, 300) } }, 'litralib project start step failed'),
  })
}
