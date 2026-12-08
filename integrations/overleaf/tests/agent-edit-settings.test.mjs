// "When the Agent edits" on Writer's server: one setting per person for all projects (litralibAgentSettings, the
// default kept as no row), read with the Agent panel's turns and saved through its own route; bad values are refused.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentSettings } from '../module/agent/settings.mjs'
import { createMemoryCollection } from '../module/agent/store.mjs'
import { createAgentHandlers } from '../module/agent/handlers.mjs'

const P = 'a'.repeat(24), U = 'b'.repeat(24), OTHER = 'c'.repeat(24)

test('a person\'s choice is kept for all their projects; the default is no row', async () => {
  const collection = createMemoryCollection(), settings = createAgentSettings({ collection, clock: () => 1000 })
  assert.equal(await settings.edits(U), 'mark')
  assert.equal(await settings.setEdits(U, 'ask'), 'ask')
  assert.equal(await settings.edits(U), 'ask')
  assert.equal(await settings.edits(OTHER), 'mark', 'another person keeps the default')
  assert.deepEqual(collection.rows.get(U), { _id: U, edits: 'ask', updatedAt: new Date(1000) })
  await settings.setEdits(U, 'plain')
  assert.equal(await settings.edits(U), 'plain')
  await settings.setEdits(U, 'mark')
  assert.equal(collection.rows.has(U), false, 'the default is stored by removing the row')
  assert.equal(await settings.edits(U), 'mark')
  for (const value of ['', 'Ask', null, undefined, 3, {}]) await assert.rejects(settings.setEdits(U, value), error => error.status === 400, JSON.stringify(value))
  // A stored value this release does not know reads as the default.
  collection.rows.set(U, { _id: U, edits: 'later' })
  assert.equal(await settings.edits(U), 'mark')
})

function call(handler, body = {}) {
  const res = { status: 200, headers: {}, set(key, value) { this.headers[key] = value }, json(value) { this.body = value; return this } }
  res.status = function (code) { this.code = code; return this }
  return handler({ params: { Project_id: P }, body }, res).then(() => res)
}
function make({ usage = async () => ({ allowed: true, usage: {} }), settings } = {}) {
  const collection = createMemoryCollection()
  const store = settings ?? createAgentSettings({ collection })
  return { handlers: createAgentHandlers({ turns: { list: async () => [] }, library: { usage }, userId: () => U, accountFor: async () => 'acc', projectName: async () => 'Paper', settings: store }), collection }
}

test('the panel reads the setting with its turns, also when LitraLib is unavailable', async () => {
  const { handlers, collection } = make()
  assert.deepEqual((await call(handlers.read)).body.settings, { edits: 'mark' })
  collection.rows.set(U, { _id: U, edits: 'plain' })
  assert.deepEqual((await call(handlers.read)).body.settings, { edits: 'plain' })
  const down = make({ usage: async () => { throw new Error('down') } })
  const read = await call(down.handlers.read)
  assert.equal(read.body.access.unavailable, true); assert.deepEqual(read.body.settings, { edits: 'mark' })
  // A failed settings read does not hide the turns.
  const broken = make({ settings: { edits: async () => { throw new Error('mongo') } } })
  const answer = await call(broken.handlers.read)
  assert.equal(answer.code, undefined); assert.deepEqual(answer.body.turns, []); assert.equal(answer.body.settings, null)
})

test('the settings route saves a valid choice for the person and refuses anything else', async () => {
  const { handlers, collection } = make()
  const saved = await call(handlers.settings, { edits: 'ask' })
  assert.equal(saved.code, undefined); assert.deepEqual(saved.body, { settings: { edits: 'ask' } })
  assert.equal(saved.headers['Cache-Control'], 'private, no-store')
  assert.equal(collection.rows.get(U).edits, 'ask')
  for (const body of [{}, { edits: 'never' }, { edits: ['ask'] }, { edits: null }]) {
    const refused = await call(handlers.settings, body)
    assert.equal(refused.code, 400, JSON.stringify(body)); assert.equal(refused.body.error, 'Choose what the Agent does when it edits.')
  }
  assert.equal(collection.rows.get(U).edits, 'ask', 'a refused value changes nothing')
  // Without a LitraLib account there is no Agent, and no setting either.
  const signedOut = createAgentHandlers({ turns: { list: async () => [] }, library: { usage: async () => null }, userId: () => U, accountFor: async () => null, projectName: async () => 'Paper', settings: createAgentSettings({ collection }) })
  assert.equal((await call(signedOut.settings, { edits: 'plain' })).code, 403)
  assert.equal(collection.rows.get(U).edits, 'ask')
})
