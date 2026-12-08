// Writer's words (docs/superpowers/specs/2026-11-21-writer-own-transitions-design.md, decision 2): every interface string
// says "Writer" where Overleaf's says "Overleaf"; only the capitalised product name changes, so addresses keep working.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { writerWords } from '../module/frontend/brand-words.mjs'

test('the product name becomes Writer, with its article and possessive', () => {
  assert.deepEqual(writerWords({
    a: 'Log in to Overleaf', b: 'Create an Overleaf account', c: 'An Overleaf project', d: 'Overleaf’s PDF viewer', e: "Overleaf's servers",
    f: 'Overleaf', g: 'Work with non-Overleaf users',
  }), {
    a: 'Log in to Writer', b: 'Create a Writer account', c: 'A Writer project', d: 'Writer’s PDF viewer', e: "Writer's servers",
    f: 'Writer', g: 'Work with non-Writer users',
  })
})

test('addresses, values and other words stay as they are', () => {
  const kept = { a: 'see https://www.overleaf.com/learn', b: 'git.overleaf.com', c: 'overleaf_dark', d: 'Recompile', e: '<0>__appName__</0>' }
  assert.deepEqual(writerWords(kept), kept)
})

test('every English string of the pinned Overleaf is free of the name afterwards', async () => {
  // The pinned commit's own file, whatever state the working checkout is in.
  const upstream = fileURLToPath(new URL('../../../../overleaf-writing-upstream/', import.meta.url))
  const pin = JSON.parse(await fs.readFile(new URL('../upstream.json', import.meta.url), 'utf8')).commit
  const en = JSON.parse(execFileSync('git', ['show', `${pin}:services/web/locales/en.json`], { cwd: upstream, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
  const left = Object.entries(writerWords(en)).filter(([, value]) => /Overleaf/.test(value))
  assert.deepEqual(left, [])
  assert.ok(Object.values(en).filter(value => /Overleaf/.test(value)).length > 100, 'the pinned strings do name Overleaf')
})
