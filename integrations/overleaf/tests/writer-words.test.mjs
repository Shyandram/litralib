// Writer's own screens say paper and preview (docs/superpowers/specs/2026-11-13-one-product-design.md, Words): no
// text a person reads in Writer's frontend uses the words that were replaced.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../module/frontend/', import.meta.url))
const BANNED = ['Recompile', 'this project', 'This project', 'Writer project', "the project's", 'the project’s', 'your project', 'Project files', 'Search project', 'Project chat',
  'Project outline', 'TeX and PDF', 'PDF only', 'TeX only', 'Show in PDF', 'Back to PDF', 'Papers panel', 'LitraLib panel']
// Left as they are, each for a reason.
const SKIP = [
  'lattice/',                 // code taken from Lattice with its own wording and licence notes
  'templates/',               // the project list's "New project" menu is Overleaf's screen and keeps Overleaf's word
  'git/git-clone-modal.jsx',  // opened from that same "New project" menu
  'git/git-text.mjs',         // "New project from Git", the menu item's name
]
async function sources(directory, prefix = '') {
  const found = []
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name
    if (SKIP.some(skip => relative.startsWith(skip))) continue
    if (entry.isDirectory()) found.push(...await sources(path.join(directory, entry.name), relative + '/'))
    else if (/\.(jsx|tsx|mjs|ts|js)$/.test(entry.name)) found.push(relative)
  }
  return found
}
// Comments are not shown to anyone: drop whole-line and trailing // comments and /* */ blocks.
const visible = text => text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(line => (/^\s*\/\//.test(line) ? '' : line.replace(/\s\/\/ .*$/, ''))).join('\n')

test("Writer's frontend does not show the words that were replaced", async () => {
  const hits = []
  for (const file of await sources(root)) {
    const lines = visible(await fs.readFile(path.join(root, file), 'utf8')).split('\n')
    lines.forEach((line, index) => { for (const word of BANNED) if (line.includes(word)) hits.push(`${file}:${index + 1}: ${word}`) })
  }
  assert.deepEqual(hits, [])
})

test('the places and the phone view bar carry the new names', async () => {
  const dock = await fs.readFile(path.join(root, 'shell/sidebar-dock.jsx'), 'utf8'), bar = await fs.readFile(path.join(root, 'workspace-controls.jsx'), 'utf8')
  for (const label of ["label: 'Files'", "label: 'Sources'", "label: 'Argument'", "label: 'Review'"]) assert.ok(dock.includes(label), label)
  assert.match(bar, /\['editor', 'Write'\], \['pdf', 'Preview'\], \['library', 'Paper'\], \['files', 'Files'\]/)
  const patches = await fs.readFile(fileURLToPath(new URL('../shell-patches.mjs', import.meta.url)), 'utf8')
  assert.ok(patches.includes('"recompile": "Update preview"'), 'the build button says Update preview')
})
