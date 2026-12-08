// The Agent panel's routes: read lists turns with the allowance, the number waiting and the model choices; start
// queues a request with its model and effort; dequeue and clear take waiting requests out; errors keep their status.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentHandlers } from '../module/agent/handlers.mjs'
import { AgentError } from '../module/agent/client.mjs'

const P = 'a'.repeat(24), TURN = '11111111-2222-4333-8444-555555555555'
function call(handler, body = {}) {
  const res = { status: 200, headers: {}, set(key, value) { this.headers[key] = value }, json(value) { this.body = value; return this } }
  res.status = function (code) { this.code = code; return this }
  return handler({ params: { Project_id: P }, body }, res).then(() => res)
}
function make(turns, usage = async () => ({ allowed: true, usage: { remaining: 3, limit: 50, resetsAt: 'r' }, writer: { canChoose: true, choices: [{ id: 'default', name: 'Admin default', available: true }], defaults: { model: 'default', effort: 'medium', name: 'Admin default' } } })) {
  return createAgentHandlers({ turns, library: { usage }, userId: () => 'u', accountFor: async () => 'acc', projectName: async () => 'Paper' })
}

test('read reports how many requests wait and the model choices', async () => {
  const handlers = make({ list: async () => [{ id: '1', status: 'queued' }, { id: '2', status: 'queued' }, { id: '3', status: 'running' }] })
  const { body } = await call(handlers.read)
  assert.equal(body.access.queued, 2)
  assert.equal(body.access.remaining, 3)
  assert.equal(body.access.writer.canChoose, true); assert.equal(body.access.writer.defaults.name, 'Admin default')
  const old = make({ list: async () => [] }, async () => ({ allowed: true, usage: {} }))
  assert.equal((await call(old.read)).body.access.writer, null, 'an older library offers no choices')
})

test('start passes the model and effort; dequeue and clear reach the queue; errors keep their status', async () => {
  const seen = []
  const handlers = make({
    enqueue: async input => { seen.push(input); return { id: TURN, status: 'queued' } },
    dequeue: async input => { seen.push(input); throw new AgentError(409, 'This request already started.') },
    clear: async input => { seen.push(input); return { removed: 2 } },
  })
  assert.deepEqual((await call(handlers.start, { prompt: 'Hi.', modelChoice: 'luna', effort: 'low', compile: { entries: [] } })).body, { turn: { id: TURN, status: 'queued' } })
  assert.deepEqual(seen[0], { projectId: P, userId: 'u', accountId: 'acc', prompt: 'Hi.', focus: undefined, modelChoice: 'luna', effort: 'low', compile: { entries: [] }, projectName: 'Paper' })
  const refused = await call(handlers.dequeue, { turnId: TURN })
  assert.equal(refused.code, 409); assert.equal(refused.body.error, 'This request already started.')
  assert.deepEqual(seen[1], { projectId: P, userId: 'u', turnId: TURN })
  assert.equal((await call(handlers.dequeue, { turnId: 'nope' })).code, 400)
  assert.deepEqual((await call(handlers.clear)).body, { removed: 2 })
})

const T = '7'.repeat(24)
function commenting({ check, enqueue, ready = true, features = ['comment-modes'] } = {}) {
  const calls = []
  const turns = {
    list: async () => [],
    checkComment: async input => { calls.push('check'); assert.deepEqual(input, { projectId: P, userId: 'u', accountId: 'acc', threadId: T, mode: input.mode }); if (check) throw check },
    enqueue: async input => { calls.push(`enqueue:${input.prompt}:${input.comment.mode}`); assert.equal(input.comment.threadId, T); assert.equal(input.projectName, 'Paper'); assert.equal(input.wait, false, 'the reply box is not kept waiting for the library'); if (enqueue) throw enqueue; return { id: TURN, status: 'queued' } },
    apply: async input => { calls.push('apply'); return { id: input.turnId, status: 'applied' } },
    discard: async input => { calls.push('discard'); return { id: input.turnId, status: 'discarded' } },
  }
  const handlers = createAgentHandlers({
    turns, library: { usage: async () => ({ allowed: true, usage: {}, features }) }, userId: () => 'u', accountFor: async () => 'acc', projectName: async () => 'Paper',
    postComment: async (projectId, threadId, userId, content) => { assert.deepEqual([projectId, threadId, userId], [P, T, 'u']); calls.push('post:' + content) },
    commentsReady: async () => ready,
  })
  return { handlers, calls }
}

test('an @Agent comment is checked, posted as the person, then queued', async () => {
  const { handlers, calls } = commenting()
  const res = await call(handlers.comment, { threadId: T, content: '@Agent fix this', mode: 'fix', compile: null })
  assert.deepEqual(res.body, { turn: { id: TURN, status: 'queued' } })
  assert.deepEqual(calls, ['check', 'post:@Agent fix this', 'enqueue:fix this:fix'])
})

test('nothing is posted when the request is refused', async () => {
  for (const [content, message] of [['hello', 'Start the reply with @Agent.'], ['@Agent  ', 'Write a question or request after @Agent.'], ['@Agent ' + 'x'.repeat(6001), 'Keep the request after @Agent under 6000 characters.'], [5, 'Start the reply with @Agent.']]) {
    const { handlers, calls } = commenting()
    const res = await call(handlers.comment, { threadId: T, content, mode: 'ask' })
    assert.equal(res.code, 400); assert.equal(res.body.error, message); assert.deepEqual(calls, [])
  }
  for (const status of [429, 404, 403]) {
    const { handlers, calls } = commenting({ check: new AgentError(status, 'No.') })
    const res = await call(handlers.comment, { threadId: T, content: '@Agent hi', mode: 'ask' })
    assert.equal(res.code, status); assert.equal(res.body.error, 'No.'); assert.deepEqual(calls, ['check'])
  }
  const off = commenting({ ready: false })
  const res = await call(off.handlers.comment, { threadId: T, content: '@Agent hi', mode: 'ask' })
  assert.equal(res.code, 409); assert.equal(res.body.error, 'The Agent cannot answer in comments here.'); assert.deepEqual(off.calls, [])
})

test('a queue refusal after the comment was posted says so', async () => {
  const { handlers, calls } = commenting({ enqueue: new AgentError(403, 'The agent needs edit access to this paper as a collaborator.') })
  const res = await call(handlers.comment, { threadId: T, content: '@Agent hi', mode: 'ask' })
  assert.equal(res.code, undefined)
  assert.deepEqual(res.body, { posted: true, error: 'The agent needs edit access to this paper as a collaborator.' })
  assert.deepEqual(calls, ['check', 'post:@Agent hi', 'enqueue:hi:ask'])
  const broken = commenting({ enqueue: Error('mongo text') })
  assert.deepEqual((await call(broken.handlers.comment, { threadId: T, content: '@Agent hi', mode: 'ask' })).body, { posted: true, error: 'The agent is unavailable. Retry.' })
})

test('apply and discard need a turn id; read says whether comments can ask the Agent', async () => {
  const { handlers, calls } = commenting()
  assert.equal((await call(handlers.apply, { turnId: 'nope' })).code, 400)
  assert.equal((await call(handlers.discard, {})).code, 400)
  assert.deepEqual((await call(handlers.apply, { turnId: TURN })).body, { turn: { id: TURN, status: 'applied' } })
  assert.deepEqual((await call(handlers.discard, { turnId: TURN })).body, { turn: { id: TURN, status: 'discarded' } })
  assert.deepEqual(calls, ['apply', 'discard'])
  assert.equal((await call(handlers.read)).body.access.comments, true)
  assert.equal((await call(commenting({ features: ['input-v2'] }).handlers.read)).body.access.comments, false)
  assert.equal((await call(commenting({ ready: false }).handlers.read)).body.access.comments, false)
  assert.equal((await call(make({ list: async () => [] }).read)).body.access.comments, false, 'no comment wiring')
})

test('start asks for review first only when review is exactly true', async () => {
  const seen = []
  const handlers = make({ enqueue: async input => { seen.push(input); return { id: TURN, status: 'queued' } } })
  await call(handlers.start, { prompt: 'Hi.', review: true })
  await call(handlers.start, { prompt: 'Hi.', review: 'yes' })
  await call(handlers.start, { prompt: 'Hi.' })
  assert.equal(seen[0].review, true)
  assert.equal(seen[1].review, undefined, '"yes" is not a review request')
  assert.equal('review' in seen[2], false)
})

test('inline review routes: the places of one document, Keep / Revert per place or Keep all, one file reverted', async () => {
  const seen = []
  const handlers = make({
    review: async input => { seen.push(['review', input]); return { places: [], over: [] } },
    decide: async input => { seen.push(['decide', input]); return { id: input.turnId, status: 'applied' } },
    revertFile: async input => { seen.push(['revertFile', input]); return { id: input.turnId, status: 'applied' } },
  })
  const get = query => { const res = { headers: {}, set(key, value) { this.headers[key] = value }, json(value) { this.body = value; return this }, status(code) { this.code = code; return this } }; return handlers.review({ params: { Project_id: P }, query }, res).then(() => res) }
  const DOC = 'c'.repeat(24)
  const read = await get({ doc: DOC })
  assert.deepEqual(read.body, { places: [], over: [] }); assert.equal(read.headers['Cache-Control'], 'private, no-store')
  assert.deepEqual(seen.at(-1), ['review', { projectId: P, userId: 'u', docId: DOC }])
  for (const query of [{}, { doc: 'nope' }, { doc: [DOC] }]) assert.equal((await get(query)).code, 400, JSON.stringify(query))
  assert.deepEqual((await call(handlers.decide, { turnId: TURN, file: 0, decisions: [[1, 'kept']] })).body, { turn: { id: TURN, status: 'applied' } })
  assert.deepEqual(seen.at(-1), ['decide', { projectId: P, userId: 'u', turnId: TURN, file: 0, decisions: [[1, 'kept']] }])
  await call(handlers.decide, { turnId: TURN, all: 'kept' })
  assert.deepEqual(seen.at(-1), ['decide', { projectId: P, userId: 'u', turnId: TURN, file: undefined, decisions: undefined, all: 'kept' }])
  assert.equal((await call(handlers.decide, { turnId: 'nope', all: 'kept' })).code, 400)
  await call(handlers.revertFile, { turnId: TURN, file: 1 })
  assert.deepEqual(seen.at(-1), ['revertFile', { projectId: P, userId: 'u', turnId: TURN, file: 1 }])
})

test('the router serves the review routes, decisions on their own limiter', async () => {
  const fs = await import('node:fs/promises')
  const router = await fs.readFile(new URL('../module/router.mjs', import.meta.url), 'utf8')
  assert.match(router, /webRouter\.get\('\/project\/:Project_id\/litralib\/agent\/review',login,\s*AuthorizationMiddleware\.ensureUserCanWriteProjectContent,\s*RateLimiterMiddleware\.rateLimit\(agentReadLimiter/)
  assert.match(router, /const agentReviewLimiter=new RateLimiter\('litralib-agent-review',\{points:120,duration:60\}\)/)
  assert.match(router, /for\(const \[action,handler\] of \[\['decide','decide'\],\['revert-file','revertFile'\]\]\)webRouter\.post\('\/project\/:Project_id\/litralib\/agent\/'\+action,login,\s*AuthorizationMiddleware\.ensureUserCanWriteProjectContent,RateLimiterMiddleware\.rateLimit\(agentReviewLimiter,\{params:\['Project_id'\]\}\),agent\[handler\]\)/)
})

// Agent history: the main view is the current chat; the chats list, a chat, search, open, rename, delete and delete
// all are routes of their own, each checked before it reaches the chats service.
const CHAT = '22222222-3333-4444-8555-666666666666'
function chatting() {
  const seen = []
  const chats = {
    current: async input => { seen.push(['current', input]); return { chat: { id: CHAT, title: 'Intro', kind: 'chat' }, turns: [{ id: '2', status: 'answered', createdAt: '2026-11-11T12:00:02.000Z' }], more: true, elsewhere: [{ id: '3', status: 'queued', createdAt: '2026-11-11T12:00:03.000Z', where: { kind: 'chat', id: 'x', title: 'Other' } }] } },
    list: async input => { seen.push(['list', input]); return { chats: [], more: false } },
    search: async input => { seen.push(['search', input]); return { groups: [], more: false } },
    chat: async input => { seen.push(['chat', input]); return { chat: { id: input.chat }, turns: [], more: false } },
    open: async input => { seen.push(['open', input]); return { chat: null } },
    rename: async input => { seen.push(['rename', input]); return { id: input.chat, title: input.title } },
    remove: async input => { seen.push(['remove', input]); return { removed: 2 } },
    forget: async input => { seen.push(['forget', input]); return { removed: 5 } },
  }
  const turns = { queued: async () => 4, enqueue: async input => { seen.push(['enqueue', input]); return { id: TURN, status: 'queued' } } }
  const handlers = createAgentHandlers({ turns, chats, library: { usage: async () => ({ allowed: true, usage: {} }) }, userId: () => 'u', accountFor: async () => 'acc', projectName: async () => 'Paper' })
  const get = (handler, query) => { const res = { headers: {}, set(key, value) { this.headers[key] = value }, json(value) { this.body = value; return this }, status(code) { this.code = code; return this } }; return handler({ params: { Project_id: P }, query }, res).then(() => res) }
  return { handlers, seen, get }
}

test('read: the current chat with what waits elsewhere, newest first, and the queue count from the store', async () => {
  const { handlers } = chatting()
  const { body } = await call(handlers.read)
  assert.deepEqual(body.turns.map(turn => turn.id), ['3', '2'])
  assert.deepEqual(body.chat, { id: CHAT, title: 'Intro', kind: 'chat' }); assert.equal(body.more, true)
  assert.equal(body.access.queued, 4)
  assert.equal(body.access.memory, false, 'a library without conversation remembers nothing')
})

test('read: a tab names the chat it shows (?chat= an id, or new); without it, the person\'s current chat', async () => {
  const { handlers, seen, get } = chatting()
  await get(handlers.read, {})
  await get(handlers.read, { chat: CHAT })
  await get(handlers.read, { chat: 'new' })
  assert.deepEqual(seen.filter(([name]) => name === 'current').map(([, input]) => input), [{ projectId: P, userId: 'u' }, { projectId: P, userId: 'u', chat: CHAT }, { projectId: P, userId: 'u', chat: null }])
  for (const chat of ['nope', 'earlier', '']) assert.equal((await get(handlers.read, { chat })).code, 400, chat)
})

test('read: access.memory says the Agent remembers a chat\'s earlier requests (a library that lists conversation)', async () => {
  const { handlers } = chatting()
  const remembering = createAgentHandlers({ turns: { queued: async () => 0 }, chats: { current: async () => ({ chat: null, turns: [], more: false, elsewhere: [] }) }, library: { usage: async () => ({ allowed: true, usage: {}, features: ['input-v2', 'conversation'] }) }, userId: () => 'u', accountFor: async () => 'acc', projectName: async () => 'Paper' })
  assert.equal((await call(remembering.read)).body.access.memory, true)
  assert.equal((await call(handlers.read)).body.access.memory, false)
})

test('start takes the chat shown (a chat id, null for a new chat, or none for the current one)', async () => {
  const { handlers, seen } = chatting()
  await call(handlers.start, { prompt: 'Hi.', chat: CHAT })
  await call(handlers.start, { prompt: 'Hi.', chat: null })
  await call(handlers.start, { prompt: 'Hi.' })
  assert.deepEqual(seen.map(([, input]) => input.chat), [CHAT, null, undefined])
  assert.equal('chat' in seen[2][1], false)
  for (const chat of ['nope', 5, {}, 'earlier']) assert.equal((await call(handlers.start, { prompt: 'Hi.', chat })).code, 400, String(chat))
})

test('chats: the list, search, one chat and its pages; malformed cursors and chats are refused', async () => {
  const { handlers, seen, get } = chatting()
  assert.deepEqual((await get(handlers.chats, {})).body, { chats: [], more: false })
  assert.deepEqual(seen.at(-1), ['list', { projectId: P, userId: 'u', before: null }])
  await get(handlers.chats, { q: ' notes ' })
  assert.deepEqual(seen.at(-1), ['search', { projectId: P, userId: 'u', q: ' notes ', before: null }])
  await get(handlers.chats, { q: ['a', 'b'] })
  assert.equal(seen.at(-1)[0], 'list', 'a q that is not a string is no search')
  await get(handlers.chats, { before: '2026-11-11T12:00:00.000Z', beforeId: CHAT })
  assert.deepEqual(seen.at(-1)[1].before, { at: new Date('2026-11-11T12:00:00.000Z'), id: CHAT })
  await get(handlers.chats, { before: '2026-11-11T12:00:00.000Z', beforeId: 'earlier' })
  assert.equal(seen.at(-1)[1].before.id, 'earlier')
  for (const query of [{ before: 'nope', beforeId: CHAT }, { before: '2026-11-11T12:00:00.000Z' }, { beforeId: CHAT }, { before: '2026-11-11T12:00:00.000Z', beforeId: '../x' }]) {
    const res = await get(handlers.chats, query)
    assert.equal(res.code, 400, JSON.stringify(query)); assert.equal(res.body.error, 'Choose an earlier page.')
  }
  await get(handlers.chat, { chat: 'comments' })
  assert.deepEqual(seen.at(-1), ['chat', { projectId: P, userId: 'u', chat: 'comments', before: null }])
  await get(handlers.chat, { chat: CHAT, before: '2026-11-11T12:00:00.000Z', beforeId: TURN })
  assert.deepEqual(seen.at(-1)[1].before, { at: new Date('2026-11-11T12:00:00.000Z'), id: TURN })
  for (const chat of [undefined, 'nope', [CHAT]]) assert.equal((await get(handlers.chat, { chat })).code, 400)
})

test('open, rename, delete a chat and delete all; deleting asks for a confirmation', async () => {
  const { handlers, seen } = chatting()
  await call(handlers.openChat, { chat: null })
  assert.deepEqual(seen.at(-1), ['open', { projectId: P, userId: 'u', chat: null }])
  await call(handlers.openChat, { chat: CHAT })
  assert.equal(seen.at(-1)[1].chat, CHAT)
  assert.equal((await call(handlers.openChat, { chat: 'x' })).code, 400)
  assert.equal((await call(handlers.openChat, {})).code, 400)
  await call(handlers.renameChat, { chat: CHAT, title: 'Methods' })
  assert.deepEqual(seen.at(-1), ['rename', { projectId: P, userId: 'u', chat: CHAT, title: 'Methods' }])
  const unconfirmed = await call(handlers.deleteChat, { chat: CHAT })
  assert.equal(unconfirmed.code, 400); assert.equal(unconfirmed.body.error, 'Confirm deleting this chat.')
  assert.deepEqual((await call(handlers.deleteChat, { chat: CHAT, confirm: true })).body, { removed: 2 })
  assert.deepEqual((await call(handlers.deleteChat, { chat: 'earlier', confirm: true })).body, { removed: 2 })
  const notYet = await call(handlers.forget, { confirm: 'yes' })
  assert.equal(notYet.code, 400); assert.equal(notYet.body.error, 'Confirm deleting your Agent history.')
  assert.equal(seen.filter(([name]) => name === 'forget').length, 0)
  assert.deepEqual((await call(handlers.forget, { confirm: true })).body, { removed: 5 })
})

test('the router serves the chats routes with write access', async () => {
  const fs = await import('node:fs/promises')
  const router = await fs.readFile(new URL('../module/router.mjs', import.meta.url), 'utf8')
  assert.match(router, /for\(const \[action,handler\] of \[\['chats','chats'\],\['chat','chat'\]\]\)webRouter\.get\('\/project\/:Project_id\/litralib\/agent\/'\+action,login,\s*AuthorizationMiddleware\.ensureUserCanWriteProjectContent,\s*RateLimiterMiddleware\.rateLimit\(agentReadLimiter/)
  assert.match(router, /\['open-chat','openChat'\],\['rename-chat','renameChat'\],\['delete-chat','deleteChat'\],\['forget','forget'\]\]\)webRouter\.post\('\/project\/:Project_id\/litralib\/agent\/'\+action,login,\s*AuthorizationMiddleware\.ensureUserCanWriteProjectContent,RateLimiterMiddleware\.rateLimit\(agentWriteLimiter/)
})

test('batch: hands tagged threads over after the turns check; read says when the library takes a batch', async () => {
  const seen = []
  const turns = {
    list: async () => [],
    checkBatch: async input => { seen.push(['check', input]) },
    enqueue: async input => { seen.push(['enqueue', input]); return { id: TURN, status: 'queued' } },
  }
  const build = (features, ready = true) => createAgentHandlers({ turns, library: { usage: async () => ({ allowed: true, usage: {}, features }) }, userId: () => 'u', accountFor: async () => 'acc', projectName: async () => 'Paper', postComment: async () => {}, commentsReady: async () => ready })
  const handlers = build(['comment-modes', 'comment-batch'])
  const res = await call(handlers.batch, { threadIds: [T], mode: 'questions', after: undefined })
  assert.deepEqual(res.body, { turn: { id: TURN, status: 'queued' } })
  assert.deepEqual(seen[0], ['check', { projectId: P, userId: 'u', accountId: 'acc', threadIds: [T], mode: 'questions', after: undefined }])
  assert.equal(seen[1][1].batch.mode, 'questions'); assert.deepEqual(seen[1][1].batch.threadIds, [T])
  assert.match(seen[1][1].prompt, /ask/i); assert.equal(seen[1][1].wait, false)
  assert.equal((await call(handlers.read)).body.access.batch, true)
  assert.equal((await call(build(['comment-modes']).read)).body.access.batch, false)
  assert.equal((await call(build(['comment-modes', 'comment-batch'], false).batch, { threadIds: [T], mode: 'batch' })).code, 409)
})
