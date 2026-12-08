// Writer's New project menu gains "From a template…" through Overleaf's own module slots (importProjectFromGithubMenu
// and importProjectFromGithubModalWrapper, empty in CE). The patch matches the pinned upstream exactly once, points at
// files that exist, and prepare.mjs accepts a checkout prepared before this release (it upgrades it in place).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import templatesPatches from '../templates-patches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..')
const upstream = path.join(root, '../../../overleaf-writing-upstream')
const pin = JSON.parse(await fs.readFile(path.join(root, 'upstream.json'), 'utf8')).commit

test('the two slots are registered with our menu item and dialog', async () => {
  const [[file, replacements]] = templatesPatches
  assert.equal(file, 'services/web/config/settings.defaults.js')
  const original = execFileSync('git', ['show', `${pin}:${file}`], { cwd: upstream, encoding: 'utf8' })
  for (const [before, after] of replacements) {
    assert.equal(original.split(before).length, 2, before)
    const target = after.match(/'\.\.\/modules\/litralib\/(frontend\/templates\/[^']+)'/)[1]
    assert.ok((await fs.stat(path.join(root, 'module', target))).isFile(), target)
  }
  assert.deepEqual(replacements.map(([before]) => before.trim()), ['importProjectFromGithubModalWrapper: [],', 'importProjectFromGithubMenu: [],'])
})

test('prepare.mjs applies the patch and accepts a checkout prepared without it', async () => {
  const prepare = await fs.readFile(path.join(root, 'prepare.mjs'), 'utf8')
  assert.match(prepare, /import templatesPatches from '\.\/templates-patches\.mjs'/)
  assert.match(prepare, /\.\.\.templatesPatches,\n/)
  assert.match(prepare, /\[\.\.\.transactionPatches, \.\.\.auditUiPatches, \.\.\.wordcountPatches, \.\.\.templatesPatches, \.\.\.iconsPatches, \.\.\.commentsPatches, \.\.\.gitPatches, \.\.\.phonePatches\]/)
})

// A person with no projects yet sees Overleaf's welcome page, whose own "Create a new project" list never reads the
// module slot: without this patch a new account is offered neither "From a template…" nor "From Git...".
test('the welcome page of an empty project list offers the same New project entries', () => {
  const FILE = 'services/web/frontend/js/features/project-list/components/welcome-message-new/welcome-message-create-new-project-dropdown.tsx'
  const entry = templatesPatches.find(([file]) => file === FILE)
  assert.ok(entry, 'the welcome dropdown is patched')
  let text = execFileSync('git', ['show', `${pin}:${FILE}`], { cwd: upstream, encoding: 'utf8' })
  for (const [before, after] of entry[1]) { assert.equal(text.split(before).length, 2, before); text = text.replace(before, after) }
  assert.match(text, /import LitralibNewProjectItems from '[./]+\/modules\/litralib\/frontend\/templates\/template-menu'/)
  assert.match(text, /<LitralibNewProjectItems onClick=\{e => handleDropdownItemClick\(e, 'import_from_github', 'import-from-github'\)\} \/>/)
  // Seven levels up from the file reaches services/web.
  const target = text.match(/import LitralibNewProjectItems from '([^']+)'/)[1]
  assert.equal(path.normalize(path.join(path.dirname(FILE), target)), 'services/web/modules/litralib/frontend/templates/template-menu')
})
