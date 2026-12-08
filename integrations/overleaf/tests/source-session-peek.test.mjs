import test from 'node:test'
import assert from 'node:assert/strict'
import { loadOutline } from './project-outline-fixture.mjs'

const bib = text => ({ revision: 'r', limited: [], assets: [], documents: [{ id: 'b', path: 'refs.bib', text, version: 1 }] })

test('PDF citation previews read the project once, then answer from the cached index and refresh it in the background', async t => {
  const { createSourceSession } = await loadOutline(t)
  let clock = 0, reads = 0, flushes = 0, data = bib('@article{alpha, title={Alpha}}')
  const session = createSourceSession({ flush: async () => { flushes++ }, readSnapshot: async () => { reads++; return data }, openDefinition: async () => {}, now: () => clock })
  session.warm(); session.warm()
  assert.equal((await session.peek({ kind: 'citation', key: 'alpha' })).entries.length, 1)
  assert.equal(reads, 1, 'warm-up and the first preview share one read')
  for (let i = 0; i < 5; i++) assert.equal((await session.peek({ kind: 'citation', key: 'alpha' })).entries.length, 1)
  assert.equal(reads, 1, 'hovering again does not re-read the project')
  data = bib('@article{alpha, title={Alpha}}\n@article{beta, title={Beta}}')
  clock = 20000
  assert.equal((await session.peek({ kind: 'citation', key: 'beta' })).entries.length, 0, 'a stale index still answers at once')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(reads, 2, 'and is refreshed in the background')
  assert.equal((await session.peek({ kind: 'citation', key: 'beta' })).entries.length, 1)
  assert.equal(flushes, reads)
  session.dispose()
})
