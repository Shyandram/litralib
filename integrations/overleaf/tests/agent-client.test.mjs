// The Writer -> library agent client: refusals keep the library's code (WRITER_AGENT_BUSY, PI_WEEKLY_LIMIT, ...), a
// turn can be looked up by its job id or by the request id Writer chose, and usage comes back as the library sent it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentLibrary, AgentError } from '../module/agent/client.mjs'

const SECRET = 'a'.repeat(64)
function fake(reply) {
  const sent = []
  const fetcher = async (url, init) => {
    sent.push(JSON.parse(init.body))
    const { status, body } = reply(sent.at(-1))
    const bytes = new TextEncoder().encode(JSON.stringify(body))
    return { ok: status < 400, status, body: (async function * () { yield bytes })() }
  }
  return { sent, library: createAgentLibrary({ origin: 'http://127.0.0.1:18319/', secret: SECRET, fetcher }) }
}

test('a refusal keeps its status, message and code', async () => {
  const { library } = fake(() => ({ status: 429, body: { error: { code: 'WRITER_AGENT_BUSY', message: 'The agent is busy.' } } }))
  const error = await library.start('acc', { projectId: 'p' }).then(() => null, e => e)
  assert.ok(error instanceof AgentError)
  assert.equal(error.status, 429); assert.equal(error.code, 'WRITER_AGENT_BUSY'); assert.equal(error.message, 'The agent is busy.')
  const odd = fake(() => ({ status: 429, body: { error: { code: 'lower case!', message: 'x' } } }))
  assert.equal((await odd.library.start('acc', {}).then(() => null, e => e)).code, '', 'only an upper-case code is kept')
  const down = fake(() => ({ status: 502, body: { error: { code: 'BOOM', message: 'internal' } } }))
  const unavailable = await down.library.start('acc', {}).then(() => null, e => e)
  assert.equal(unavailable.status, 503); assert.equal(unavailable.code, '')
  assert.equal(new AgentError(400, 'x').code, '')
})

test('status by job id or by request id; usage is passed through', async () => {
  const { library, sent } = fake(body => ({ status: 200, body: { data: body.action === 'usage' ? { allowed: true, features: ['input-v2'], writer: { canChoose: true } } : { job: { id: 'j' } } } }))
  await library.status('acc', 'job-1')
  await library.status('acc', { jobId: 'job-2' })
  await library.status('acc', { requestId: 'r-1' })
  assert.deepEqual(sent.map(({ jobId, requestId }) => ({ jobId, requestId })), [{ jobId: 'job-1', requestId: undefined }, { jobId: 'job-2', requestId: undefined }, { jobId: undefined, requestId: 'r-1' }])
  assert.ok(sent.every(body => body.bibRules === true), 'status says Writer checks the .bib rules, so .bib changes come back')
  assert.deepEqual(await library.usage('acc'), { allowed: true, features: ['input-v2'], writer: { canChoose: true } })
})

test('a library 500 with a code is a refusal (the start was not accepted), not "unavailable"', async () => {
  const { library } = fake(() => ({ status: 500, body: { error: { code: 'WRITER_AGENT_FAILED', message: 'The agent could not start.' } } }))
  const error = await library.start('acc', {}).then(() => null, e => e)
  assert.equal(error.status, 500); assert.equal(error.code, 'WRITER_AGENT_FAILED')
})
