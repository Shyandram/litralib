// Handing tagged comments to the Agent in one go, with an in-memory project, library and store: one library start
// for several threads, one Agent reply per thread, Ask first changing nothing, and Continue after Ask first.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentTurns } from '../module/agent/turns.mjs'
import { createAgentStore, createMemoryCollection } from '../module/agent/store.mjs'

const P = 'a'.repeat(24), U = 'b'.repeat(24), OTHER = '9'.repeat(24), AGENT = '8'.repeat(24), ACCOUNT = '11111111-2222-4333-8444-555555555555'
const MAIN = 'c'.repeat(24), T1 = '7'.repeat(24), T2 = '6'.repeat(24)
const mainText = '\\documentclass{article}\n\\begin{document}\nHelo world.\n\nResults are god.\n\\end{document}'
const FEATURES = ['input-v2', 'request-id', 'virtual-files', 'comment-modes', 'comment-batch']
const msg = (user, content, timestamp) => ({ user_id: user, user: { id: user, first_name: user === U ? 'Bo' : 'Ada' }, content, timestamp })

function setup({ result, features = FEATURES, post } = {}) {
  const docs = new Map([[MAIN, { path: 'main.tex', text: mainText, version: 5 }]])
  const writes = [], started = [], posts = []
  const notes = {
    ranges: [{ id: MAIN, ranges: { comments: [
      { id: T1, op: { t: T1, p: mainText.indexOf('Helo world.'), c: 'Helo world.' } },
      { id: T2, op: { t: T2, p: mainText.indexOf('Results are god.'), c: 'Results are god.' } },
    ] } }],
    threads: { [T1]: { messages: [msg(U, '@Agent typo?', 1)] }, [T2]: { messages: [msg(U, '@Agent and this one', 2)] } },
  }
  const library = {
    usage: async () => ({ allowed: true, features, writer: { permissions: {} } }),
    start: async (accountId, input) => { started.push({ accountId, input }); return { id: 'job-' + started.length, status: 'queued' } },
    status: async () => ({ id: 'job-1', status: 'completed', result: result() }),
    cancel: async () => ({ status: 'cancelled' }),
  }
  const deps = {
    store: createAgentStore({ collection: createMemoryCollection(), clock: () => Date.now() }), library,
    readSources: async () => ({ documents: [...docs].map(([id, doc]) => ({ id, ...doc })), rootDocumentId: MAIN, limited: [] }),
    readDocument: async (_, id) => docs.has(id) ? { text: docs.get(id).text, version: docs.get(id).version } : null,
    writeDocument: async (_, id, text, expected, user) => {
      const doc = docs.get(id)
      if (!doc || doc.version !== expected) return 'conflict'
      writes.push({ id, text, user }); doc.text = text; doc.version += 1; return 'ok'
    },
    createDocument: async () => null, deleteDocument: async () => {},
    canWrite: async () => true,
    schedule: () => {}, clock: () => Date.now(),
    readComments: async () => notes,
    postAgentReply: async (...args) => { posts.push(args); return post ? post(args) : 'posted' },
    personName: async () => 'Bo Writer',
  }
  return { turns: createAgentTurns(deps), docs, writes, started, posts, notes }
}
const fixed = mainText.replace('Helo', 'Hello').replace('god.', 'good.')
const answer = (text, files = {}) => () => ({ answer: text, files, bases: Object.fromEntries(Object.keys(files).map(path => [path, mainText])), activity: [], calls: 2, model: 'm' })
const mine = { projectId: P, userId: U, accountId: ACCOUNT }
const hand = (turns, mode, more = {}) => turns.enqueue({ ...mine, projectName: 'Paper', prompt: 'Act on each comment thread.', batch: { mode, threadIds: [T1, T2], ...more } })
const refused = (promise, status) => assert.rejects(promise, error => { assert.equal(error.status, status); return true })

test('checkBatch refuses what cannot be handed over', async () => {
  const { turns, notes } = setup({ result: answer('') })
  await turns.checkBatch({ ...mine, threadIds: [T1, T2], mode: 'batch' })
  await refused(turns.checkBatch({ ...mine, userId: OTHER, threadIds: [T1], mode: 'batch' }), 403)
  await refused(turns.checkBatch({ ...mine, threadIds: Array(21).fill(T1), mode: 'batch' }), 400)
  await refused(turns.checkBatch({ ...mine, threadIds: [T1], mode: 'shout' }), 400)
  notes.threads[T1].messages.push(msg(AGENT, 'asked by Bo\nDone', 3))
  await refused(turns.checkBatch({ ...mine, threadIds: [T1], mode: 'batch' }), 409)
  const old = setup({ result: answer(''), features: FEATURES.slice(0, -1) })
  await refused(old.turns.checkBatch({ ...mine, threadIds: [T1], mode: 'batch' }), 409)
})

test('Fix directly: one start for both threads, changes applied and marked, one reply per thread', async () => {
  const { turns, started, writes, posts } = setup({ result: answer('[[T1]] Fixed the typo.\n[[T2]] Fixed god.', { 'main.tex': fixed }) })
  const turn = await hand(turns, 'batch')
  assert.equal(started.length, 1)
  assert.equal(started[0].input.mode, 'batch')
  assert.match(started[0].input.context, /There are 2 comment threads[^]*T1:[^]*Helo world[^]*T2:[^]*Results are god/)
  assert.doesNotMatch(started[0].input.context, /@[\w.-]+\.\w/)
  await turns.advance(turn.id)
  assert.equal(writes.length, 1); assert.equal(writes[0].text, fixed)
  assert.deepEqual(posts.map(post => post.slice(1)), [[T1, 'asked by Bo Writer\nFixed the typo.'], [T2, 'asked by Bo Writer\nFixed god.']])
  const [listed] = await turns.list({ projectId: P, userId: U })
  assert.equal(listed.status, 'applied')
  assert.deepEqual(listed.origin, { kind: 'comments', mode: 'batch', count: 2, threadIds: [T1, T2] })
})

test('Ask first: questions change nothing; a missing reply still gets a note; a gone thread does not stop the rest', async () => {
  const { turns, writes, posts } = setup({ result: answer('[[T2]] Which word?', { 'main.tex': fixed }), post: ([, thread]) => (thread === T1 ? 'gone' : 'posted') })
  const turn = await hand(turns, 'questions')
  await turns.advance(turn.id)
  assert.equal(writes.length, 0)
  assert.equal(posts.length, 2)
  assert.match(posts[0][2], /no separate answer for this comment/)
  assert.equal(posts[1][2], 'asked by Bo Writer\nWhich word?')
})

test('Continue after Ask first: the questions turn\'s threads count although the Agent replied there', async () => {
  const { turns, notes } = setup({ result: answer('[[T1]] Which word?\n[[T2]] Clear, nothing to ask.') })
  const asked = await hand(turns, 'questions')
  await turns.advance(asked.id)
  for (const id of [T1, T2]) notes.threads[id].messages.push(msg(AGENT, 'asked by Bo\n?', 5))
  notes.threads[T1].messages.push(msg(U, 'the first word', 6))
  await refused(turns.checkBatch({ ...mine, threadIds: [T1, T2], mode: 'batch' }), 409)
  await turns.checkBatch({ ...mine, threadIds: [T1, T2], mode: 'batch', after: asked.id })
  await refused(turns.checkBatch({ ...mine, userId: OTHER, threadIds: [T1, T2], mode: 'batch', after: asked.id }), 403)
})

test('review: an Ask first turn is continued once; only the threads it really sent count', async () => {
  const { turns, notes } = setup({ result: answer('[[T1]] ?\n[[T2]] ?') })
  const asked = await hand(turns, 'questions')
  await turns.advance(asked.id)
  for (const id of [T1, T2]) notes.threads[id].messages.push(msg(AGENT, 'asked by Bo\n?', 5))
  await turns.enqueue({ ...mine, projectName: 'Paper', prompt: 'Fix.', batch: { mode: 'batch', threadIds: [T1, T2], after: asked.id } })
  await refused(turns.enqueue({ ...mine, projectName: 'Paper', prompt: 'Fix.', batch: { mode: 'batch', threadIds: [T1, T2], after: asked.id } }), 409)
  const listed = (await turns.list({ projectId: P, userId: U })).find(item => item.id === asked.id)
  assert.equal(listed.continued, true)
})
