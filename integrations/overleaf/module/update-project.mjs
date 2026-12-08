// SPDX-License-Identifier: AGPL-3.0-only
// Operator CLI (not an HTTP endpoint): replace files of an existing Writer project with newer local copies, through
// Overleaf's own upsert path (the one Dropbox/Git sync uses), so open editors update live and History keeps every
// previous version. Run as the web service, e.g.
//   native.mjs run <overleaf> <runtime> --production web modules/litralib/update-project.mjs <project ID> <base dir> <new dir> [--apply] [--add] <path>...
// - Only paths that already exist in the project are replaced; nothing is moved, renamed or deleted. With --add, a
//   missing non-text file (e.g. a supp.aux that xr reads, which Overleaf's upload drops) is added; text is never added.
// - A text document is replaced only while its current text still equals the copy in <base dir> (what was imported),
//   so an edit made in Writer since then is never overwritten: it is reported and skipped.
// - Binary files (e.g. .aux) are replaced without a base check.
// - Without --apply it only reports what it would do. Credited to the project owner.
import fs from 'node:fs/promises'
import path from 'node:path'
import ProjectGetter from '../../app/src/Features/Project/ProjectGetter.mjs'
import ProjectLocator from '../../app/src/Features/Project/ProjectLocator.mjs'
import DocumentUpdaterHandler from '../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import EditorController from '../../app/src/Features/Editor/EditorController.mjs'

const SOURCE = 'litralib-import'
const args = process.argv.slice(2)
const apply = args.includes('--apply'), add = args.includes('--add')
const [projectId, baseDir, newDir, ...paths] = args.filter(arg => arg !== '--apply' && arg !== '--add')
const TEXT = /\.(tex|bib|sty|cls|bst|md|txt)$/i
const same = (a, b) => a.replace(/\n+$/, '') === b.replace(/\n+$/, '')
const safe = value => typeof value === 'string' && value && !path.isAbsolute(value) && !value.split('/').some(part => !part || part === '.' || part === '..')
try {
  if (!/^[0-9a-f]{24}$/.test(projectId || '')) throw new Error('give a project ID')
  if (!baseDir || !newDir || !paths.length) throw new Error('use "<project ID> <base dir> <new dir> [--apply] [--add] <path>..."')
  if (!paths.every(safe)) throw new Error('paths must be relative project paths')
  const project = await ProjectGetter.promises.getProject(projectId, { owner_ref: 1, name: 1 })
  if (!project) throw new Error('no such project')
  const owner = String(project.owner_ref)
  let failed = 0
  for (const item of paths) {
    let found
    try { found = await ProjectLocator.promises.findElementByPath({ project_id: projectId, path: '/' + item, exactCaseMatch: true }) } catch { found = null }
    const local = path.join(newDir, item)
    if (!found && add && !TEXT.test(item)) {
      await fs.access(local)
      if (apply) await EditorController.promises.upsertFileWithPath(projectId, '/' + item, local, null, SOURCE, owner)
      console.log([apply ? 'added' : 'would add', item, 'file'].join('\t'))
      continue
    }
    if (!found || !['doc', 'file'].includes(found.type)) { console.log(['skip', item, 'not in the project'].join('\t')); failed++; continue }
    if (found.type === 'doc') {
      const next = await fs.readFile(local, 'utf8'), base = await fs.readFile(path.join(baseDir, item), 'utf8')
      const current = (await DocumentUpdaterHandler.promises.getDocument(projectId, String(found.element._id), -1)).lines.join('\n')
      if (same(current, next)) { console.log(['same', item].join('\t')); continue }
      if (!same(current, base)) { console.log(['skip', item, 'edited in Writer since the import; left as it is'].join('\t')); failed++; continue }
      if (apply) await EditorController.promises.upsertDocWithPath(projectId, '/' + item, next.split(/\r?\n/), SOURCE, owner)
      console.log([apply ? 'replaced' : 'would replace', item, 'text'].join('\t'))
    } else {
      await fs.access(local)
      if (apply) await EditorController.promises.upsertFileWithPath(projectId, '/' + item, local, null, SOURCE, owner)
      console.log([apply ? 'replaced' : 'would replace', item, 'file'].join('\t'))
    }
  }
  console.log(['project', projectId, project.name, apply ? 'applied' : 'dry run', 'skipped', failed].join('\t'))
  process.exit(failed ? 2 : 0)
} catch (error) { console.error('FAILED:', error.message); process.exit(1) }
