// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import prefixPatches from './prefix-patches.mjs'
import documentCasPatches from './document-cas-patches.mjs'
import transactionPatches,{figureRoutesSuffix} from './transaction-patches.mjs'
import auditUiPatches from './audit-ui-patches.mjs'
import wordcountPatches from './wordcount-patches.mjs'
import ssoPatches from './sso-patches.mjs'
import shellPatches from './shell-patches.mjs'
import commentsPatches from './comments-patches.mjs'
import templatesPatches from './templates-patches.mjs'
import gitPatches from './git-patches.mjs'
import phonePatches from './phone-patches.mjs'
import historyPatches from './history-patches.mjs'
import iconsPatches, { brandCopies } from './icons-patches.mjs'

const root = fileURLToPath(new URL('./', import.meta.url))
const pin = JSON.parse(await fs.readFile(path.join(root, 'upstream.json'), 'utf8'))
const args = process.argv.slice(2), check = args.includes('--check')
const destination = args.find(arg => !arg.startsWith('--'))
if (!destination) throw new Error('Usage: node integrations/overleaf/prepare.mjs /path/to/overleaf-checkout [--check]')
const checkout = await fs.realpath(destination)
const git = args => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trimEnd()
if (git(['rev-parse', 'HEAD']) !== pin.commit) throw new Error(`Use the pinned Overleaf commit ${pin.commit}; review and update the integration before upgrading.`)
const changes = [
  ...prefixPatches,
  ...documentCasPatches,
  ...transactionPatches,
  ...auditUiPatches,
  ...wordcountPatches,
  ...ssoPatches,
  ...shellPatches,
  ...commentsPatches,
  ...templatesPatches,
  ...gitPatches,
  ...phonePatches,
  ...historyPatches,
  ...iconsPatches,
  // Outline rows say which line their heading is on, so the Outline can move sections (move-section-extension.ts).
  ['services/web/frontend/js/features/outline/components/outline-item.tsx', [
    ['      aria-label={outlineItem.title}\n', '      aria-label={outlineItem.title}\n      data-line={outlineItem.line}\n'],
  ]],
  ['services/web/frontend/js/features/source-editor/utils/tree-operations/outline.ts', [
    ["import { texOrPdfString } from './commands'", "import { texOrPdfString } from './commands'\nimport { formatOutlineTitle } from '../../../../../../modules/litralib/frontend/outline-title'"],
    ["return titleParts.join('')", "return formatOutlineTitle(titleParts.join(''))"],
  ]],
  ['services/clsi/app/js/CommandRunner.js', [
    ['if ((Settings.clsi != null ? Settings.clsi.dockerRunner : undefined) === true) {', "if (Settings.clsi?.nativeRunner === true) {\n  commandRunnerPath = './litralib-native/adapter.mjs'\n} else if ((Settings.clsi != null ? Settings.clsi.dockerRunner : undefined) === true) {"],
  ]],
  ['services/web/config/settings.defaults.js', [
    ["    'user-activate',", "    'user-activate',\n    'litralib',"],
    ['    sourceEditorExtensions: [],', "    sourceEditorExtensions: [Path.resolve(__dirname, '../modules/litralib/frontend/source-reference-extension.ts')],"],
    ['    sourceEditorComponents: [],', "    sourceEditorComponents: [Path.resolve(__dirname, '../modules/litralib/frontend/source-context-bridge.jsx')],"],
    ['    sourceEditorToolbarEndButtons: [],', "    sourceEditorToolbarEndButtons: [Path.resolve(__dirname, '../modules/litralib/frontend/source-reference-button.jsx')],"],
    ['    mainEditorLayoutModals: [],', "    mainEditorLayoutModals: [Path.resolve(__dirname, '../modules/litralib/frontend/workspace-controls.jsx')],"],
    ['    railEntries: [],', "    railEntries: [Path.resolve(__dirname, '../modules/litralib/frontend/rail-entry.jsx')],"],
    ['    autoCompleteExtensions: [],', "    autoCompleteExtensions: [Path.resolve(__dirname, '../modules/litralib/frontend/cite-completion.ts')],"],
  ]],
  ['services/web/frontend/js/features/ide-react/context/rail-context.tsx', [
    ["  | 'file-tree'", "  | 'file-tree'\n  | 'litralib'"],
  ]],
  ['services/history-v1/app.js', [
    ['app.listen(port, err => {', "app.listen(port, process.env.LISTEN_ADDRESS || '127.0.0.1', err => {"],
  ]],
]
const grouped = new Map()
for (const [file, replacements] of changes) grouped.set(file, [...(grouped.get(file) || []), ...replacements])
const prepared = []
for (const [file, replacements] of grouped) {
  const original = execFileSync('git', ['show', `${pin.commit}:${file}`], { cwd: checkout, encoding: 'utf8' })
  let patched = original
  for (const [before, after] of replacements) {
    if (patched.split(before).length !== 2) throw new Error(`Upstream integration point changed in ${file}`)
    patched = patched.replace(before, () => after)
  }
  const current = await fs.readFile(path.join(checkout, file), 'utf8')
  const previous = patched.replace("    mainEditorLayoutModals: [Path.resolve(__dirname, '../modules/litralib/frontend/workspace-controls.jsx')],", '    mainEditorLayoutModals: [],')
  const accepted = [original, patched, previous]
  if(file==='services/document-updater/app.js')accepted.push(patched.replace(figureRoutesSuffix,''))
  // Upgrade the exact previous CAS-only source without accepting unrelated edits.
  for (const [name, replacements] of [...transactionPatches, ...auditUiPatches, ...wordcountPatches, ...templatesPatches, ...iconsPatches, ...commentsPatches, ...gitPatches, ...phonePatches]) if (name === file) {
    let old = patched
    // Each step back is accepted too: a checkout prepared before the newest replacements of a group were added.
    for (const [before, after] of [...replacements].reverse()) { old = old.replace(after, () => before); accepted.push(old) }
  }
  // Upgrade a checkout prepared before \cite{ library completion was registered.
  if (file === 'services/web/config/settings.defaults.js') accepted.push(patched.replace("    autoCompleteExtensions: [Path.resolve(__dirname, '../modules/litralib/frontend/cite-completion.ts')],", '    autoCompleteExtensions: [],'))
  if (file === 'services/web/config/settings.defaults.js') accepted.push(patched
    .replace("    sourceEditorExtensions: [Path.resolve(__dirname, '../modules/litralib/frontend/source-reference-extension.ts')],", '    sourceEditorExtensions: [],')
    .replace("    sourceEditorComponents: [Path.resolve(__dirname, '../modules/litralib/frontend/source-context-bridge.jsx')],", '    sourceEditorComponents: [],')
    .replace("    sourceEditorToolbarEndButtons: [Path.resolve(__dirname, '../modules/litralib/frontend/source-reference-button.jsx')],", '    sourceEditorToolbarEndButtons: [],'))
  if (file.endsWith('/tree-operations/outline.ts')) accepted.push(patched
    .replace("import { formatOutlineTitle } from '../../../../../../modules/litralib/frontend/outline-title'", "import { headingTitle } from '../../../../../../modules/litralib/frontend/lattice/latex-heading-title'")
    .replace("return formatOutlineTitle(titleParts.join(''))", "return headingTitle(titleParts.join(''))"))
  // Upgrade the earlier sign-in page (button only) to the one that goes straight to LitraLib sign-in.
  if (file.endsWith('/User/UserPagesController.mjs')) accepted.push(patched.replace("    if (Settings.litralibSsoEnabled && !req.query?.sso) return res.redirect(ssoLoginPath(query.redir || req.session.postLoginRedirect, Settings.publicPath))\n", ''))
  if (!accepted.includes(current)) throw new Error(`Refusing to overwrite edits in ${file}`)
  if (check && current !== patched) throw new Error(`Integration is not registered in ${file}`)
  prepared.push([file, patched])
}
async function files(directory, prefix = '') {
  const result = []
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name)
    if (entry.isDirectory()) result.push(...await files(path.join(directory, entry.name), relative))
    else if (entry.isFile()) result.push(relative)
    else throw new Error('Symlinks are not permitted in integration source')
  }
  return result
}
const copies = [
  ...brandCopies,
  ...['client.mjs','config.mjs','socket.mjs'].map(file=>['module/sso/'+file,'services/real-time/app/js/litralib-sso/'+file]),
  ['module/views/litralib-login.pug', 'services/web/app/views/user/litralib-login.pug'],
  ['pnp-register.mjs', '.pnp.register.mjs'],
  ['module', 'services/web/modules/litralib'],
  ['compiler', 'services/clsi/app/js/litralib-native'],
  ['module/checklist/wordcount-proof.mjs','services/clsi/app/js/litralib-native/wordcount-proof.mjs'],
  ['project-transaction', 'services/document-updater/app/js/litralib-audit'],
  ['module/figures','services/document-updater/app/js/litralib-audit/shared/figures'],
  ...['transaction-identity.mjs', 'project-guard.mjs', 'bibtex.mjs', 'identity.mjs', 'proposal.mjs', 'lattice/bib-entry.mjs', 'lattice/health.mjs'].map(file => ['module/audit/' + file, 'services/document-updater/app/js/litralib-audit/shared/audit/' + file]),
  ['module/frontend/lattice/audit/author-names.ts', 'services/document-updater/app/js/litralib-audit/shared/frontend/lattice/audit/author-names.ts'],
  ['module/frontend/bibliography-fields.ts', 'services/document-updater/app/js/litralib-audit/shared/frontend/bibliography-fields.ts'],
  ...['LICENSE', 'NOTICE'].map(file => ['module/frontend/lattice/' + file, 'services/document-updater/app/js/litralib-audit/shared/audit/lattice/' + file]),
  ...['LICENSE', 'NOTICE'].map(file => ['module/frontend/lattice/' + file, 'services/document-updater/app/js/litralib-audit/shared/frontend/lattice/' + file]),
]
for (const [from, to] of copies) {
  const destinationRoot = path.join(checkout, to)
  try { if ((await fs.lstat(destinationRoot)).isSymbolicLink()) throw new Error('Refusing a symlinked integration directory') } catch (e) { if (e.code !== 'ENOENT') throw e }
  const sourceInfo = await fs.lstat(path.join(root, from))
  if (sourceInfo.isSymbolicLink()) throw new Error('Symlinks are not permitted in integration source')
  const sourceFiles = sourceInfo.isFile() ? [''] : await files(path.join(root, from))
  if (check) {
    for (const file of sourceFiles) {
      const expected = await fs.readFile(path.join(root, from, file))
      const actual = await fs.readFile(path.join(destinationRoot, file))
      if (!actual.equals(expected)) throw new Error('Integration file differs: ' + from + '/' + file)
    }
  }
}
if (!check) {
  for (const [file, source] of prepared) await fs.writeFile(path.join(checkout, file), source)
  for (const [from, to] of copies) {
    await fs.mkdir(path.dirname(path.join(checkout, to)), { recursive: true })
    await fs.cp(path.join(root, from), path.join(checkout, to), { recursive: true })
  }
}
console.log((check ? 'Verified' : 'Prepared') + ' native LitraLib module on Overleaf ' + pin.commit)
