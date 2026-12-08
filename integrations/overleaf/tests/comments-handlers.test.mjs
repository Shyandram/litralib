import test from 'node:test'
import assert from 'node:assert/strict'
import { createCommentHandlers, createCommentPoster, mergeRanges, MAX_COMMENT } from '../module/comments/handlers.mjs'

const P = 'a'.repeat(24), T = 'b'.repeat(24), M = 'c'.repeat(24), D = 'd'.repeat(24), U = 'e'.repeat(24), V = 'f'.repeat(24)

function setup({ restricted = false, user = U, author = U, failUpdater = null } = {}) {
  const calls = [], events = []
  const record = name => async (...args) => { calls.push([name, ...args]); return null }
  const deps = {
    userId: () => user,
    isRestricted: async () => restricted,
    chat: {
      getThreads: async () => ({ [T]: { messages: [{ id: M, content: 'hi', user_id: U, timestamp: 1 }] } }),
      getThreadMessage: async () => ({ id: M, user_id: author, content: 'hi' }),
      sendComment: async (p, t, u, content) => { calls.push(['sendComment', p, t, u, content]); return { id: M, content, user_id: u, timestamp: 5 } },
      editMessage: record('chat.editMessage'), deleteMessage: record('chat.deleteMessage'), deleteUserMessage: record('chat.deleteUserMessage'),
      resolveThread: record('chat.resolveThread'), reopenThread: record('chat.reopenThread'), deleteThread: record('chat.deleteThread'),
    },
    updater: {
      getProjectRanges: async () => [{ id: D, ranges: { comments: [{ id: T, op: { c: 'live', p: 1, t: T } }] } }],
      resolveThread: async (...args) => { if (failUpdater) throw failUpdater; calls.push(['du.resolveThread', ...args]) },
      reopenThread: record('du.reopenThread'), deleteThread: record('du.deleteThread'),
    },
    docstore: { getAllRanges: async () => [{ _id: D, ranges: { comments: [] } }, { _id: '1'.repeat(24), ranges: { comments: [{ id: 'x' }] } }] },
    users: {
      injectUserInfoIntoThreads: async threads => { for (const thread of Object.values(threads)) for (const m of thread.messages) m.user = { id: m.user_id, first_name: 'Ada' }; return threads },
      personalInfo: async id => ({ id, email: 'ada@example.com', first_name: 'Ada', last_name: 'L' }),
    },
    emit: (...args) => events.push(args),
  }
  return { handlers: createCommentHandlers(deps), calls, events }
}

function call(handler, { params = {}, body } = {}) {
  return new Promise(resolve => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this }, json(value) { resolve({ status: this.statusCode, body: value }) }, sendStatus(code) { resolve({ status: code }) } }
    handler({ params: { Project_id: P, ...params }, body }, res)
  })
}

test('threads come with user info; a token-link user sees none', async () => {
  const { handlers } = setup()
  const result = await call(handlers.threads)
  assert.equal(result.body[T].messages[0].user.first_name, 'Ada')
  assert.deepEqual((await call(setup({ restricted: true }).handlers.threads)).body, {})
})

test('ranges merge every document from docstore with the newer live copy', async () => {
  const { handlers } = setup()
  const result = await call(handlers.ranges)
  assert.equal(result.body.length, 2)
  assert.equal(result.body.find(doc => doc.id === D).ranges.comments[0].op.c, 'live')
  assert.deepEqual((await call(setup({ restricted: true }).handlers.ranges)).body, [])
  assert.deepEqual(mergeRanges([{ _id: D, ranges: { a: 1 } }], []), [{ id: D, ranges: { a: 1 } }])
})

test('adding a comment validates, stores, and tells everyone with the author attached', async () => {
  const { handlers, calls, events } = setup()
  assert.equal((await call(handlers.addMessage, { params: { thread_id: T }, body: { content: 'Tighten this' } })).status, 204)
  assert.deepEqual(calls[0], ['sendComment', P, T, U, 'Tighten this'])
  assert.equal(events[0][1], 'new-comment'); assert.equal(events[0][2], T)
  assert.equal(events[0][3].user.first_name, 'Ada'); assert.equal(events[0][3].timestamp, 5)
  for (const body of [{}, { content: '   ' }, { content: 3 }]) assert.equal((await call(handlers.addMessage, { params: { thread_id: T }, body })).status, 400)
  assert.equal((await call(handlers.addMessage, { params: { thread_id: T }, body: { content: 'x'.repeat(MAX_COMMENT + 1) } })).status, 413)
  assert.equal((await call(handlers.addMessage, { params: { thread_id: '../x' }, body: { content: 'ok' } })).status, 400)
  assert.equal((await call(handlers.addMessage, { params: { thread_id: T, Project_id: 'nope' }, body: { content: 'ok' } })).status, 400)
})

test('only the author edits a message', async () => {
  const mine = setup()
  assert.equal((await call(mine.handlers.editMessage, { params: { thread_id: T, message_id: M }, body: { content: 'better' } })).status, 204)
  assert.deepEqual(mine.calls[0], ['chat.editMessage', P, T, M, U, 'better'])
  assert.deepEqual(mine.events[0], [P, 'edit-message', T, M, 'better'])
  const theirs = setup({ author: V })
  assert.equal((await call(theirs.handlers.editMessage, { params: { thread_id: T, message_id: M }, body: { content: 'better' } })).status, 403)
  assert.equal(theirs.calls.length, 0)
})

test('deleting: any message (route needs write access) or one\'s own (scoped by the chat service)', async () => {
  const any = setup()
  await call(any.handlers.deleteMessage, { params: { thread_id: T, message_id: M } })
  assert.deepEqual(any.calls[0], ['chat.deleteMessage', P, T, M]); assert.deepEqual(any.events[0], [P, 'delete-message', T, M])
  const own = setup({ user: V })
  await call(own.handlers.deleteOwnMessage, { params: { thread_id: T, message_id: M } })
  assert.deepEqual(own.calls[0], ['chat.deleteUserMessage', P, T, V, M])
})

test('resolve, reopen, delete: the document range first, then the thread, then the live event', async () => {
  const { handlers, calls, events } = setup()
  const params = { doc_id: D, thread_id: T }
  await call(handlers.resolve, { params })
  await call(handlers.reopen, { params })
  await call(handlers.deleteThread, { params })
  assert.deepEqual(calls.map(c => c[0]), ['du.resolveThread', 'chat.resolveThread', 'du.reopenThread', 'chat.reopenThread', 'du.deleteThread', 'chat.deleteThread'])
  assert.deepEqual(events.map(e => e[1]), ['resolve-thread', 'reopen-thread', 'delete-thread'])
  assert.equal(events[0][3].first_name, 'Ada')
  // A document outside the project: document-updater 404s and the thread is left alone.
  const missing = setup({ failUpdater: Object.assign(new Error('nf'), { response: { status: 404 } }) })
  assert.equal((await call(missing.handlers.resolve, { params })).status, 404)
  assert.equal(missing.calls.length, 0); assert.equal(missing.events.length, 0)
  assert.equal((await call(handlers.resolve, { params: { doc_id: 'x', thread_id: T } })).status, 400)
})

test('no signed-in user is refused; unexpected errors are generic', async () => {
  const { handlers } = setup({ user: null })
  assert.equal((await call(handlers.addMessage, { params: { thread_id: T }, body: { content: 'ok' } })).status, 401)
  const broken = setup({ failUpdater: new Error('boom') })
  const result = await call(broken.handlers.resolve, { params: { doc_id: D, thread_id: T } })
  assert.equal(result.status, 500); assert.equal(result.body.error, 'Comments are unavailable. Retry.')
})

test('the Agent posts in an open thread only; a deleted or resolved thread is never recreated', async () => {
  const AGENT = '9'.repeat(24)
  const make = open => {
    const calls = [], events = []
    const poster = createCommentPoster({
      chat: { sendComment: async (p, t, u, content) => { calls.push([p, t, u, content]); return { id: M, content, user_id: u, timestamp: 5 } } },
      users: { personalInfo: async id => ({ id, first_name: 'Agent' }) },
      emit: (...args) => events.push(args), threadOpen: async (p, t) => { assert.deepEqual([p, t], [P, T]); return open },
    })
    return { poster, calls, events }
  }
  const gone = make(false)
  assert.equal(await gone.poster.postAgentComment(P, T, AGENT, 'Answer.'), 'gone')
  assert.deepEqual(gone.calls, []); assert.deepEqual(gone.events, [])
  const open = make(true)
  assert.equal(await open.poster.postAgentComment(P, T, AGENT, 'Answer.'), 'posted')
  assert.deepEqual(open.calls, [[P, T, AGENT, 'Answer.']])
  assert.deepEqual(open.events, [[P, 'new-comment', T, { id: M, content: 'Answer.', user_id: AGENT, timestamp: 5, user: { id: AGENT, first_name: 'Agent' } }]])
  await open.poster.postComment(P, T, U, '@Agent hi')
  assert.deepEqual(open.calls[1], [P, T, U, '@Agent hi']); assert.equal(open.events.length, 2)
})
