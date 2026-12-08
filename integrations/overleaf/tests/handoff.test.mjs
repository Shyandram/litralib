import test from 'node:test'
import assert from 'node:assert/strict'
import { createHandlers } from '../module/handlers.mjs'
import { LibraryError } from '../module/client.mjs'
const paper = '11111111-2222-4333-8444-555555555555'
const map = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const response = () => ({ statusCode: 200, set() { return this }, status(code) { this.statusCode = code; return this }, json(value) { this.data = value; return this }, redirect(url) { this.location = url } })
test('handoffs expire, validate IDs, check current source access and never import automatically', async () => {
  let allowed = false, writes = 0, reads = 0
  const handlers = createHandlers({ client: () => ({ origin: 'https://library.example', paper: async () => { reads++; return { paper: { id: paper, title: 'Source' } } }, map: async () => { if (!allowed) throw new LibraryError(403, 'No research scope'); return { map: { id: map, question: 'Q', revision: 2, findings: [] } } } }), addDocument: () => { writes++ } })
  const session = {}, invalid = response()
  await handlers.open({ query: { paper: 'https://attacker.example' }, session }, invalid)
  assert.equal(invalid.statusCode, 400)
  const opened = response()
  await handlers.open({ query: { paper, map, token: 'must-not-be-stored' }, session }, opened)
  assert.equal(opened.location, '/project')
  assert.deepEqual(Object.keys(session.litralibHandoff).sort(), ['expiresAt', 'map', 'paper'])
  const req = { session, headers: { 'x-litralib-token': 'fixture' }, body: { action: 'handoff' } }
  const denied = response(); await handlers.query(req, denied)
  assert.equal(denied.statusCode, 403)
  assert.ok(session.litralibHandoff, 'a denied source must remain available to retry with the correct account')
  allowed = true
  const accepted = response(); await handlers.query(req, accepted)
  assert.equal(accepted.data.paper.id, paper)
  assert.equal(accepted.data.preview.id, map)
  assert.equal(session.litralibHandoff, null)
  assert.equal(writes, 0)
  session.litralibHandoff = { expiresAt: Date.now() - 1, paper }
  reads = 0
  const expired = response(); await handlers.query(req, expired)
  assert.deepEqual(expired.data, {})
  assert.equal(reads, 0)
})
