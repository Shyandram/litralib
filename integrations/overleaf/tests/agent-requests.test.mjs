// What the reply box and the Agent panel share in the browser: a "requests changed" signal, and whether this person
// can ask the Agent here (read at most once a minute, however many comment threads are open).
import test from 'node:test'
import assert from 'node:assert/strict'
import { agentAccess, agentRequestsChanged, publishAgentAccess, watchAgentRequests } from '../module/frontend/agent-requests.mjs'

function stubFetch(t, reply) {
  const calls = [], original = globalThis.fetch
  globalThis.fetch = async (url, options) => { calls.push([url, options?.method ?? 'GET']); return reply(calls.length) }
  t.after(() => { globalThis.fetch = original })
  return calls
}
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

test('watchers hear a change in their own project until they unsubscribe', () => {
  const heard = []
  const stop = watchAgentRequests('p-watch', () => heard.push('a'))
  watchAgentRequests('p-other', () => heard.push('other'))
  agentRequestsChanged('p-watch'); stop(); agentRequestsChanged('p-watch')
  assert.deepEqual(heard, ['a'])
})

test('access is read once for many askers and kept for a minute', async t => {
  const calls = stubFetch(t, () => json(200, { turns: [], access: { allowed: true, comments: true } }))
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const [first, second] = await Promise.all([agentAccess('p-once'), agentAccess('p-once')])
  assert.deepEqual(first, { allowed: true, comments: true }); assert.equal(second, first)
  assert.deepEqual(calls, [['/project/p-once/litralib/agent', 'GET']])
  t.mock.timers.tick(59_000); await agentAccess('p-once'); assert.equal(calls.length, 1)
  t.mock.timers.tick(2_000); await agentAccess('p-once'); assert.equal(calls.length, 2)
})

test('a person who may not use the Agent gets null, also kept; a failure is asked again', async t => {
  let status = 403
  const calls = stubFetch(t, () => json(status, { error: 'no' }))
  assert.equal(await agentAccess('p-denied'), null); assert.equal(await agentAccess('p-denied'), null)
  assert.equal(calls.length, 1)
  status = 502
  assert.equal(await agentAccess('p-down'), null); assert.equal(await agentAccess('p-down'), null)
  assert.equal(calls.length, 3)
})

test('the panel shares the access it loaded', async t => {
  const calls = stubFetch(t, () => json(200, { access: { allowed: false } }))
  publishAgentAccess('p-shared', { allowed: true, comments: false })
  assert.deepEqual(await agentAccess('p-shared'), { allowed: true, comments: false })
  assert.equal(calls.length, 0)
})

test('a failed re-check keeps the last answer instead of taking the Agent away', async t => {
  let status = 200
  const calls = stubFetch(t, () => json(status, { access: { allowed: true, comments: true } }))
  t.mock.timers.enable({ apis: ['Date'], now: 2_000_000 })
  assert.deepEqual(await agentAccess('p-keep'), { allowed: true, comments: true })
  t.mock.timers.tick(61_000); status = 502
  assert.deepEqual(await agentAccess('p-keep'), { allowed: true, comments: true })
  assert.deepEqual(await agentAccess('p-keep'), { allowed: true, comments: true })
  assert.equal(calls.length, 3, 'a failure is still asked again')
})

test('an unavailable answer from the panel does not replace a known one', async t => {
  stubFetch(t, () => json(200, { access: { allowed: true, comments: true } }))
  await agentAccess('p-unavailable')
  publishAgentAccess('p-unavailable', { allowed: false, unavailable: true, comments: false })
  assert.deepEqual(await agentAccess('p-unavailable'), { allowed: true, comments: true })
})
