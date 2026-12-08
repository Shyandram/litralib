// The hosts New project's menu names before any dialog opens: asked of GET /litralib/git/credentials once per page and
// kept (module/frontend/git/git-requests.mjs), unknown (null) until the answer comes, and a failed ask is tried again.
import test from 'node:test'
import assert from 'node:assert/strict'

test('loadHosts asks once, keeps the answer, and asks again after a failure', async () => {
  const asked = []
  let answer = { ok: false, status: 503, body: {} }
  globalThis.fetch = async (path, options) => { asked.push([path, options.method]); return { ok: answer.ok, status: answer.status, json: async () => answer.body } }
  const { cachedHosts, loadHosts } = await import('../module/frontend/git/git-requests.mjs?hosts')
  assert.equal(cachedHosts(), null, 'unknown at first')
  assert.equal(await loadHosts(), null, 'a failed ask leaves them unknown')
  answer = { ok: true, status: 200, body: { credentials: [{ id: 'x', kind: 'overleaf' }], hosts: ['github', 'overleaf'] } }
  const [one, two] = await Promise.all([loadHosts(), loadHosts()])
  assert.deepEqual(one, ['github', 'overleaf']); assert.deepEqual(two, ['github', 'overleaf'])
  assert.deepEqual(await loadHosts(), ['github', 'overleaf'])
  assert.deepEqual(cachedHosts(), ['github', 'overleaf'])
  assert.deepEqual(asked, [['/litralib/git/credentials', 'GET'], ['/litralib/git/credentials', 'GET']], 'once after the failure, then kept')
  delete globalThis.fetch
})
