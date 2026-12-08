// SPDX-License-Identifier: AGPL-3.0-only
// Operator CLI (not an HTTP endpoint). Run as the web service, e.g.
//   native.mjs run <overleaf> <runtime> --production web modules/litralib/import-project.mjs list
//   native.mjs run <overleaf> <runtime> --production web modules/litralib/import-project.mjs import <library account ID> <project name> <zip> [main.tex]
// "list" shows library-linked Writer users (no credentials). "import" creates a project owned by that user through
// Overleaf's normal zip-upload code (same ignored files, size handling, History), then sets the main document.
import fs from 'node:fs/promises'
import { User } from '../../app/src/models/User.mjs'
import ProjectUploadManager from '../../app/src/Features/Uploads/ProjectUploadManager.mjs'
import ProjectRootDocManager from '../../app/src/Features/Project/ProjectRootDocManager.mjs'

const [mode, accountId, name, zip, rootDoc] = process.argv.slice(2)
const linked = user => user.thirdPartyIdentifiers?.find(value => value.providerId === 'litralib' && value.issuer === process.env.LITRALIB_PUBLIC_URL)
try {
  const users = (await User.find({ 'thirdPartyIdentifiers.providerId': 'litralib' }, { email: 1, first_name: 1, isAdmin: 1, thirdPartyIdentifiers: 1 }).lean()).filter(linked)
  if (mode === 'list') {
    for (const user of users) console.log([String(user._id), linked(user).accountId, user.first_name, user.email, user.isAdmin ? 'admin' : ''].join('\t'))
  } else if (mode === 'import') {
    if (typeof name !== 'string' || !name.trim() || name.length > 150) throw new Error('give a project name (1-150 characters)')
    if (!(await fs.stat(zip ?? '').catch(() => null))?.isFile()) throw new Error('give the path of a .zip file')
    const owner = users.find(user => linked(user).accountId === accountId)
    if (!owner) throw new Error('no Writer user is linked to library account ' + accountId + ' (they must sign in to Writer once)')
    const { project, docEntries, fileEntries } = await ProjectUploadManager.promises.createProjectFromZipArchiveWithName(owner._id, name.trim(), zip)
    if (rootDoc) await ProjectRootDocManager.promises.setRootDocFromName(project._id, rootDoc)
    console.log(['project', String(project._id), project.name, 'docs', docEntries.length, 'files', fileEntries.length].join('\t'))
  } else throw new Error('use "list" or "import <library account ID> <project name> <zip> [main.tex]"')
  process.exit(0)
} catch (error) { console.error('FAILED:', error.message); process.exit(1) }
