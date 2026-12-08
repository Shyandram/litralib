// Writer's loading screens (docs/superpowers/specs/2026-11-21-writer-own-transitions-design.md), as icons-patches.mjs
// turns the pinned Overleaf files into them: a screen reader hears the label without "…" (the dots are decoration),
// a failed load announces no progress bar, the bar's name is translated, and the dark track matches the dark tokens.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import iconsPatches from '../icons-patches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..')
const upstream = path.join(root, '../../../overleaf-writing-upstream')
const pin = JSON.parse(await fs.readFile(path.join(root, 'upstream.json'), 'utf8')).commit
function patched(file) {
  const entry = iconsPatches.find(([name]) => name === file)
  assert.ok(entry, file)
  let text = execFileSync('git', ['show', `${pin}:${file}`], { cwd: upstream, encoding: 'utf8' })
  for (const [before, after] of entry[1]) { assert.equal(text.split(before).length, 2, before.slice(0, 60)); text = text.replace(before, () => after) }
  return text
}
const dots = /…/

test('the editor and project list loader: decorative dots, no bar after an error, translated name', () => {
  const text = patched('services/web/frontend/js/shared/components/loading-branded.tsx')
  for (const line of text.split('\n').filter(line => dots.test(line))) assert.match(line, /<span aria-hidden="true">…<\/span>/)
  assert.match(text, /\{!hasError && \(\s*<div\s+className="lt-loading-bar"/, 'the bar is not shown once loading has failed')
  assert.doesNotMatch(text, /'Loading'/)
  assert.match(text, /useTranslation\(\)/)
  assert.match(text, /aria-label=\{label \|\| t\('loading'\)\}/)
})

test('the share link "Join project" screen: decorative dots on both branches', () => {
  const text = patched('services/web/frontend/js/features/token-access/components/access-attempt-screen.tsx')
  const lines = text.split('\n').filter(line => dots.test(line))
  assert.equal(lines.length, 2)
  for (const line of lines) assert.match(line, /<span aria-hidden="true">…<\/span>/)
})

test('the server-drawn loaders: decorative dots', () => {
  for (const file of ['services/web/app/views/project/ide-react.pug', 'services/web/app/views/project/editor/new_from_template.pug']) {
    const lines = patched(file).split('\n').filter(line => dots.test(line))
    assert.equal(lines.length, 1, file)
    assert.match(lines[0], /^\t+span\(aria-hidden='true'\) …$/, file)
  }
})

test('the dark loader track is the dark tokens\' strong line', async () => {
  const tokens = await fs.readFile(path.join(root, 'module/frontend/lattice/design/tokens.scss'), 'utf8')
  const theme = await fs.readFile(path.join(root, 'module/frontend/shell/theme.scss'), 'utf8')
  const darkLines = [...tokens.matchAll(/--lt-color-line-strong: (rgb\(255 255 255 \/ \d+%\))/g)].map(match => match[1])
  assert.equal(darkLines.length, 1)
  const mixin = theme.match(/@mixin lt-loading-dark \{[^}]*\}/)[0]
  assert.match(mixin, new RegExp('--lt-color-line-strong: ' + darkLines[0].replace(/[()/]/g, '\\$&') + ';'))
})
