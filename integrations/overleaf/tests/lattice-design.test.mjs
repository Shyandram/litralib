import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'

const root = new URL('../module/frontend/lattice/design/', import.meta.url)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

test('vendored Lattice design files keep their provenance and licences', async () => {
  const manifest = JSON.parse(await fs.readFile(new URL('upstream.json', root), 'utf8'))
  assert.equal(manifest.commit, 'ad103a1156b5423c2216e1ab678fec48a10b7ded')
  for (const [name, record] of Object.entries(manifest.files)) {
    const bytes = await fs.readFile(new URL(name, root))
    if (!record.modified) assert.equal(sha(bytes), record.sha256, name + ' is byte-for-byte upstream')
  }
  // Apache-2.0 LICENSE and NOTICE sit beside the vendored Lattice code; the font carries its OFL.
  assert.match(await fs.readFile(new URL('../LICENSE', root), 'utf8'), /Apache License/)
  assert.match(await fs.readFile(new URL('../NOTICE', root), 'utf8'), /Lattice/)
  assert.match(await fs.readFile(new URL('fonts/OFL.txt', root), 'utf8'), /SIL OPEN FONT LICENSE/i)
  const tokens = await fs.readFile(new URL('tokens.scss', root), 'utf8')
  assert.match(tokens, /^\/\/ SPDX-License-Identifier: Apache-2\.0/)
  // Every token is prefixed so none collides with Overleaf's own custom properties.
  const names = [...tokens.matchAll(/^\s*(--[\w-]+)\s*:/gm)].map(match => match[1])
  assert.ok(names.length > 100)
  assert.deepEqual(names.filter(name => !name.startsWith('--lt-')), [])
  assert.match(tokens, /body\[data-theme='default'\]/)
})
