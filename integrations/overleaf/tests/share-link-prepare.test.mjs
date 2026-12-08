// A share link ("Anyone with this link ...") must include Writer's base path. Upstream builds it from
// window.location.origin for everyone but admins, which drops /writer; the patch uses the site address for everyone.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import prefixPatches from '../prefix-patches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..')
const upstream = path.join(root, '../../../overleaf-writing-upstream')
const pin = JSON.parse(await fs.readFile(path.join(root, 'upstream.json'), 'utf8')).commit
const FILE = 'services/web/frontend/js/features/share-project-modal/components/link-sharing.tsx'

test('share links are built from the site address, which carries the base path', () => {
  const entry = prefixPatches.find(([file]) => file === FILE)
  assert.ok(entry, 'link-sharing.tsx is patched')
  let text = execFileSync('git', ['show', `${pin}:${FILE}`], { cwd: upstream, encoding: 'utf8' })
  for (const [before, after] of entry[1]) {
    assert.equal(text.split(before).length, 2, before)
    text = text.replace(before, after)
  }
  assert.doesNotMatch(text, /let origin = window\.location\.origin\n/)
  const origin = text.match(/let origin = (.+)\n/)[1]
  const build = (siteUrl, location) => new Function('getMeta', 'window', `return ${origin}`)(() => ({ siteUrl }), { location: { origin: location } })
  assert.equal(build('https://host.example/writer', 'https://host.example') + '/read/abc', 'https://host.example/writer/read/abc')
  assert.equal(build('https://host.example/writer/', 'https://host.example') + '/read/abc', 'https://host.example/writer/read/abc')
  assert.equal(build('', 'https://host.example') + '/read/abc', 'https://host.example/read/abc')
})
