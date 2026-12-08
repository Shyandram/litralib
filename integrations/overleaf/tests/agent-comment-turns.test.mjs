// Comment turns (@Agent in a comment thread) with an in-memory project, library and store: an Ask answers in the
// thread and never writes; a Fix waits as a proposal for the commented file until its asker applies or discards it;
// the Agent user replies at most once per turn.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentTurns } from '../module/agent/turns.mjs'
import { createAgentStore, createMemoryCollection } from '../module/agent/store.mjs'

const P = 'a'.repeat(24), U = 'b'.repeat(24), OTHER = '9'.repeat(24), ACCOUNT = '11111111-2222-4333-8444-555555555555'
const MAIN = 'c'.repeat(24), INTRO = 'd'.repeat(24), T = '7'.repeat(24)
const mainText = '\\documentclass{article}\n\\begin{document}\n\\input{intro}\nHelo world.\n\nResults are good.\n\\end{document}'
const introText = 'Intro line one.\nIntro line two.'
const FEATURES = ['input-v2', 'request-id', 'virtual-files', 'comment-modes']
const UPDATE = 'Update LitraLib to use @Agent in comments. Nothing in your paper changed.'

function setup({ result, features = FEATURES, allowed = true, comments = true, post } = {}) {
  const docs = new Map([[MAIN, { path: 'main.tex', text: mainText, version: 5 }], [INTRO, { path: 'intro.tex', text: introText, version: 2 }]])
  const writes = [], started = [], timers = [], posts = []
  const notes = {
    ranges: [{ id: MAIN, ranges: { comments: [{ id: T, op: { t: T, p: mainText.indexOf('Helo world.'), c: 'Helo world.' } }] } }],
    threads: { [T]: { messages: [{ user: { first_name: 'Ada' }, content: 'Is this a typo?' }, { user: { first_name: 'Bo' }, content: '@Agent is it?' }] } },
  }
  const state = { comments, usage: { allowed, features, writer: { permissions: {} } } }
  const library = {
    usage: async () => state.usage,
    start: async (accountId, input) => { started.push({ accountId, input }); return { id: 'job-' + started.length, status: 'queued' } },
    status: async () => ({ id: 'job-1', status: 'completed', result }),
    cancel: async () => ({ status: 'cancelled' }),
  }
  const clock = { now: Date.now() }
  const deps = {
    store: createAgentStore({ collection: createMemoryCollection(), clock: () => clock.now }), library,
    readSources: async () => ({ documents: [...docs].map(([id, doc]) => ({ id, ...doc })), rootDocumentId: MAIN, limited: [] }),
    readDocument: async (_, id) => docs.has(id) ? { text: docs.get(id).text, version: docs.get(id).version } : null,
    writeDocument: async (_, id, text, expected, user) => {
      const doc = docs.get(id)
      if (!doc || doc.version !== expected) return 'conflict'
      writes.push({ id, text, user }); doc.text = text; doc.version += 1; return 'ok'
    },
    createDocument: async () => null, deleteDocument: async () => {},
    canWrite: async () => true,
    schedule: (fn, ms) => timers.push(Object.assign(fn, { ms })),
    clock: () => clock.now,
    ...(comments === 'none' ? {} : { readComments: async () => (state.comments ? notes : null) }),
    postAgentReply: async (...args) => { posts.push(args); return post ? post() : 'posted' },
    personName: async () => 'Bo Writer',
  }
  return { turns: createAgentTurns(deps), docs, writes, started, timers, posts, notes, state, deps, clock }
}
const result = (files, extra = {}) => ({ answer: 'Fixed it.', files, bases: Object.fromEntries(Object.keys(files).map(path => [path, path === 'main.tex' ? mainText : introText])), activity: [], calls: 2, model: 'gpt-6-luna', ...extra })
const fixed = mainText.replace('Helo world.', 'Hello world.')
const ask = (turns, mode = 'ask', more = {}) => turns.enqueue({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'is it?', comment: { threadId: T, mode }, ...more })
const panel = turns => turns.enqueue({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'Tidy up.' })
const mine = { projectId: P, userId: U }
const refused = (promise, status, message) => assert.rejects(promise, error => { assert.equal(error.status, status); if (message) assert.equal(error.message, message); return true })

test('an Ask sends the thread as material and posts one reply', async () => {
  const { turns, writes, started, posts } = setup({ result: result({ 'main.tex': fixed }) })
  const turn = await ask(turns)
  assert.equal(turn.status, 'running')
  assert.equal(started[0].input.mode, 'ask'); assert.equal(started[0].input.request, 'is it?')
  assert.match(started[0].input.context, /The comment thread is on this passage in main\.tex, line 4/)
  assert.match(started[0].input.context, /Ada: <<<Is this a typo\?>>>/)
  await Promise.all([turns.advance(turn.id), turns.advance(turn.id)])
  assert.equal(writes.length, 0)
  assert.deepEqual(posts, [[P, T, 'asked by Bo Writer\nFixed it.']])
  const [listed] = await turns.list(mine)
  assert.equal(listed.status, 'answered'); assert.equal(listed.reply, 'posted')
  assert.deepEqual(listed.origin, { kind: 'comment', mode: 'ask', path: 'main.tex', line: 4 })
  assert.equal(listed.proposal, null); assert.deepEqual(listed.files, [])
})

test('a Fix proposes only the commented document; Apply merges; Undo reverts', async () => {
  const { turns, docs, writes, started, posts, deps } = setup({ result: result({ 'main.tex': fixed, 'intro.tex': 'Changed.' }) })
  const turn = await ask(turns, 'fix')
  assert.equal(started[0].input.mode, 'fix')
  const queued = await panel(turns)
  assert.equal(started.length, 1)
  await turns.advance(turn.id)
  assert.equal(started.length, 2, 'a proposal does not hold the queue')
  await deps.store.finish(queued.id, 'running', 'cancelled')
  const listed = (await turns.list(mine)).find(item => item.id === turn.id)
  assert.equal(listed.status, 'proposed'); assert.equal(writes.length, 0)
  assert.deepEqual(listed.dropped, ['intro.tex'])
  assert.equal(listed.proposal.files.length, 1)
  const [file] = listed.proposal.files
  assert.deepEqual([file.path, file.added, file.removed], ['main.tex', 1, 1])
  assert.ok(file.diff.hunks[0].lines.some(line => line[0] === '-' && line[1] === 'Helo world.'))
  assert.ok(file.diff.hunks[0].lines.some(line => line[0] === '+' && line[1] === 'Hello world.'))
  assert.equal(JSON.stringify(listed).includes('documentclass'), false, 'no file texts beyond the diff context')
  assert.equal(posts.length, 1)
  assert.equal(posts[0][2], 'asked by Bo Writer\nAgent suggests a change to main.tex (+1 \u22121). Bo Writer can review it in the Agent panel.\nChanges to other files were left out: intro.tex.')
  await refused(turns.apply({ projectId: P, userId: OTHER, turnId: turn.id }), 404, 'That agent turn is not available.')
  assert.equal(writes.length, 0)
  docs.get(MAIN).text = docs.get(MAIN).text.replace('Results are good.', 'Results are very good.'); docs.get(MAIN).version = 6
  const applied = await turns.apply({ ...mine, turnId: turn.id })
  assert.equal(applied.status, 'applied'); assert.equal(applied.proposal, null)
  assert.equal(docs.get(MAIN).text, fixed.replace('Results are good.', 'Results are very good.'))
  assert.equal(docs.get(INTRO).text, introText)
  const undone = await turns.undo({ ...mine, turnId: turn.id })
  assert.equal(undone.status, 'undone')
  assert.equal(docs.get(MAIN).text, mainText.replace('Results are good.', 'Results are very good.'))
  assert.equal(posts.length, 1)
})

test('one outcome when two people act', async () => {
  const { turns, writes, deps } = setup({ result: result({ 'main.tex': fixed }) })
  const first = await ask(turns, 'fix')
  await turns.advance(first.id)
  const both = await Promise.allSettled([turns.apply({ ...mine, turnId: first.id }), turns.apply({ ...mine, turnId: first.id })])
  assert.deepEqual(both.map(item => item.status).sort(), ['fulfilled', 'rejected'])
  const lost = both.find(item => item.status === 'rejected').reason
  assert.equal(lost.status, 409); assert.equal(lost.message, 'This suggestion cannot be applied now.')
  assert.equal(writes.length, 1)
  await turns.undo({ ...mine, turnId: first.id })
  const second = await ask(turns, 'fix')
  await turns.advance(second.id)
  const race = await Promise.allSettled([turns.apply({ ...mine, turnId: second.id }), turns.discard({ ...mine, turnId: second.id })])
  assert.equal(race.filter(item => item.status === 'fulfilled').length, 1)
  await turns.undo({ ...mine, turnId: second.id }).catch(() => {})
  const third = await ask(turns, 'fix')
  await turns.advance(third.id)
  const before = writes.length
  const gone = await turns.discard({ ...mine, turnId: third.id })
  assert.equal(gone.status, 'discarded'); assert.equal(gone.proposal, null)
  const row = await deps.store.byId(third.id)
  assert.equal('base' in row.files[0], false); assert.equal('agent' in row.files[0], false)
  assert.equal(writes.length, before)
  await refused(turns.apply({ ...mine, turnId: third.id }), 409)
  await refused(turns.discard({ projectId: P, userId: OTHER, turnId: third.id }), 404)
})

test('Apply after the author rewrote the line', async () => {
  const { turns, docs, writes } = setup({ result: result({ 'main.tex': fixed }) })
  const turn = await ask(turns, 'fix')
  await turns.advance(turn.id)
  docs.get(MAIN).text = mainText.replace('Helo world.', 'Hi world.'); docs.get(MAIN).version = 6
  const applied = await turns.apply({ ...mine, turnId: turn.id })
  assert.equal(applied.status, 'answered'); assert.equal(writes.length, 0)
  assert.equal(applied.files[0].reason, 'You changed the same lines while the agent worked, so this file was left as you wrote it.')
})

test('at most one reply across a restart', async () => {
  let calls = 0
  const { turns, posts } = setup({ result: result({}), post: () => { calls++; throw Error('chat is down') } })
  const turn = await ask(turns)
  await turns.advance(turn.id)
  await turns.advance(turn.id)
  await turns.resume()
  await turns.advance(turn.id)
  assert.equal(calls, 1); assert.equal(posts.length, 1)
  const [listed] = await turns.list(mine)
  assert.equal(listed.reply, 'failed'); assert.equal(listed.answer, 'Fixed it.'); assert.equal(listed.status, 'answered')
})

test('the thread changed before the request started', async () => {
  const cases = [
    [s => { s.notes.threads[T].resolved = true }, 'The comment was resolved, so the Agent did not run.'],
    [s => { s.notes.ranges[0].ranges.comments = [] }, 'The comment was deleted, so the Agent did not run.'],
    [s => { s.docs.get(MAIN).text = mainText + '\n' + 'x'.repeat(400_001) }, 'The commented file is not available to the Agent, so it did not run.'],
  ]
  for (const [change, message] of cases) {
    const s = setup({ result: result({}) })
    const first = await panel(s.turns)
    const waiting = await ask(s.turns)
    assert.equal(waiting.status, 'queued')
    change(s)
    await s.turns.advance(first.id)
    const listed = (await s.turns.list(mine)).find(item => item.id === waiting.id)
    assert.equal(listed.status, 'failed'); assert.equal(listed.error, message)
    assert.equal(s.started.length, 1, 'only the panel turn reached the library')
    assert.deepEqual(s.posts, [])
  }
})

test('mixed versions', async () => {
  const old = setup({ result: result({}), features: ['input-v2', 'request-id', 'virtual-files'] })
  const turn = await ask(old.turns)
  assert.equal(turn.status, 'failed'); assert.equal(turn.error, UPDATE)
  assert.equal(old.started.length, 0)
  await panel(old.turns)
  assert.equal(old.started.length, 1); assert.equal('mode' in old.started[0].input, false)
  const now = setup({ result: result({}) })
  await panel(now.turns)
  assert.equal('mode' in now.started[0].input, false, 'a panel turn never carries a mode')
  const s = setup({ result: result({ 'main.tex': fixed }) })
  const fix = await ask(s.turns, 'fix')
  await s.turns.advance(fix.id)
  assert.equal((await s.deps.store.byId(fix.id)).status, 'proposed')
  assert.deepEqual(await s.deps.store.unsettled(), [])
  assert.equal(await s.deps.store.active(P, U), null)
})

test('queue-time refusals', async () => {
  const s = setup({ result: result({}) })
  const count = () => s.deps.store.list(P, U).then(rows => rows.length)
  await refused(ask(s.turns, 'ask', { comment: { threadId: 'x', mode: 'ask' } }), 400, 'Choose a comment thread.')
  await refused(ask(s.turns, 'ask', { comment: { threadId: T, mode: 'edit' } }), 400, 'Choose Ask or Suggest a fix.')
  const off = setup({ result: result({}), comments: 'none' })
  await refused(ask(off.turns), 409, 'Comments are off in this Writer.')
  assert.equal(await count(), 0); assert.equal((await off.deps.store.list(P, U)).length, 0)

  const check = (target, more = {}) => target.turns.checkComment({ projectId: P, userId: U, accountId: ACCOUNT, threadId: T, mode: 'ask', ...more })
  await check(s)
  await refused(check(s, { threadId: '8'.repeat(24) }), 404, 'That comment no longer exists.')
  await refused(check(s, { threadId: 'x' }), 400, 'Choose a comment thread.')
  await refused(check(s, { mode: 'edit' }), 400, 'Choose Ask or Suggest a fix.')
  s.notes.threads[T].resolved = true
  await refused(check(s), 404, 'That comment no longer exists.')
  await refused(check(setup({ allowed: false })), 403, 'The agent is available to LitraLib accounts that can ask Pi.')
  await refused(check(setup({ features: ['input-v2'] })), 409, UPDATE)
  await refused(check(setup({ comments: false })), 409, 'Comments are off in this Writer.')
  assert.equal(await count(), 0); assert.deepEqual(s.posts, [])

  const late = setup({ result: result({}) })
  const first = await panel(late.turns)
  const waiting = await ask(late.turns)
  late.state.comments = false
  await late.turns.advance(first.id)
  const listed = (await late.turns.list(mine)).find(item => item.id === waiting.id)
  assert.equal(listed.status, 'failed'); assert.equal(listed.error, 'Comments are off in this Writer.')
  assert.deepEqual(late.posts, [])
})

test('a comment request can be queued without waiting for the library to take it', async () => {
  const { turns, deps, started } = setup({ result: result({}) })
  let release
  deps.library.start = () => new Promise(resolve => { release = () => resolve({ id: 'job-1', status: 'queued' }) })
  const turn = await ask(turns, 'ask', { wait: false })
  assert.equal(turn.status, 'queued')
  await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve))
  assert.equal(typeof release, 'function', 'it is started in the background')
  release(); assert.equal(started.length, 0)
})

// "When the Agent edits" (inline-review spec, Addendum): a comment's Fix suggests first whatever the setting, and does
// not need it to be readable; marks after Apply follow it.
test('a Fix suggests first whatever "When the Agent edits" says; Change without marks leaves no marks after Apply', async () => {
  for (const editsFor of [async () => 'plain', async () => 'mark', async () => { throw new Error('settings unreadable') }]) {
    const { deps, docs } = setup({ result: result({ 'main.tex': fixed }) })
    const turns = createAgentTurns({ ...deps, editsFor })
    const turn = await ask(turns, 'fix')
    await turns.advance(turn.id)
    const [listed] = await turns.list(mine)
    assert.equal(listed.status, 'proposed', String(editsFor))
    assert.equal(docs.get(MAIN).text, mainText, 'nothing written before Apply')
    const applied = await turns.apply({ ...mine, turnId: turn.id })
    assert.equal(applied.status, 'applied')
    assert.equal(docs.get(MAIN).text, fixed)
    // plain: no marks; mark, or a setting that cannot be read: marks.
    const plain = (await editsFor().catch(() => 'mark')) === 'plain'
    assert.equal(applied.inline, !plain)
    assert.deepEqual(applied.files.map(file => file.review), plain ? [null] : [{ places: 1, undecided: 1 }])
  }
})
