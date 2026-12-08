// Agent history, part 2: an Agent edit reads "Ana Li (via Agent)" in Writer's History and an Undo of it "Ana Li (Agent
// change undone)". The patch to the pinned History origin label matches exactly once, the two kinds join the origin
// type, prepare.mjs applies it, and a checkout prepared by R3 (without it) is accepted for an upgrade in place.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import historyPatches from '../history-patches.mjs'
import { AGENT_SOURCES } from '../module/frontend/audit-expected-update.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..')
const upstream = path.join(root, '../../../overleaf-writing-upstream')
const pin = JSON.parse(await fs.readFile(path.join(root, 'upstream.json'), 'utf8')).commit
const present = await fs.stat(path.join(upstream, '.git')).then(() => true, () => false)
const show = file => execFileSync('git', ['show', `${pin}:${file}`], { cwd: upstream, encoding: 'utf8' })
const ORIGIN = 'services/web/frontend/js/features/history/components/change-list/origin.tsx'
const TYPES = 'services/web/frontend/js/features/history/services/types/shared.ts'
const hunks = file => historyPatches.filter(([name]) => name === file).flatMap(([, replacements]) => replacements)
function apply(file, text = show(file)) {
  for (const [before, after] of hunks(file)) {
    assert.equal(text.split(before).length, 2, `${file}: ${before}`)
    text = text.replace(before, () => after)
  }
  return text
}

test('the patches cover the origin label and its type, and use the Agent sources', () => {
  assert.deepEqual(historyPatches.map(([file]) => file), [ORIGIN, TYPES])
  assert.deepEqual(AGENT_SOURCES, ['litralib-agent', 'litralib-agent-undo'])
  const text = hunks(ORIGIN).map(([, after]) => after).join('\n')
  assert.match(text, /origin\?\.kind === 'litralib-agent'\) result = 'via Agent'/)
  assert.match(text, /origin\?\.kind === 'litralib-agent-undo'\) result = 'Agent change undone'/)
})

test('each anchor occurs once in the pinned History files; the label shows both kinds', { skip: !present && 'no pinned checkout' }, () => {
  const origin = apply(ORIGIN)
  assert.match(origin, /if \(origin\?\.kind === 'github'\) result = t\('history_entry_origin_github'\)\n  if \(origin\?\.kind === 'litralib-agent'\) result = 'via Agent'\n  if \(origin\?\.kind === 'litralib-agent-undo'\) result = 'Agent change undone'\n/)
  const types = apply(TYPES)
  assert.match(types, /\| 'history-migration'\n\s+\| 'litralib-agent'\n\s+\| 'litralib-agent-undo'\n/)
})

test('prepare.mjs applies the History patches; a checkout prepared without them is accepted as it is', async () => {
  const prepare = await fs.readFile(path.join(root, 'prepare.mjs'), 'utf8')
  assert.match(prepare, /import historyPatches from '\.\/history-patches\.mjs'/)
  assert.match(prepare, /\.\.\.phonePatches,\n  \.\.\.historyPatches,/)
  // No other patch touches these files, so an R3 checkout has them pristine, which prepare.mjs always accepts.
  const others = (await Promise.all(['prefix', 'document-cas', 'transaction', 'audit-ui', 'wordcount', 'sso', 'shell', 'comments', 'templates', 'git', 'phone', 'icons'].map(name => import(`../${name}-patches.mjs`)))).flatMap(module => module.default.map(([file]) => file))
  for (const [file] of historyPatches) assert.equal(others.includes(file), false, file)
  assert.match(prepare, /const accepted = \[original, patched, previous\]/)
})
