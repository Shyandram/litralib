// Overleaf merges our settings over its defaults key by key and recurses into every object value; a null inside a
// nested settings object makes that merge throw (typeof null === 'object'), and with it every build and service start.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'

test('no nested Writer setting can be null', async () => {
  const text = await fs.readFile(new URL('../native-settings.cjs', import.meta.url), 'utf8')
  const block = text.slice(text.indexOf('  litralibGit: {'), text.indexOf('\n  },', text.indexOf('  litralibGit: {')))
  assert.ok(block.length > 50)
  assert.doesNotMatch(block, /\bnull\b/)
})
