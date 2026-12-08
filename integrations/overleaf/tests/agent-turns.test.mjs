// Writer agent turns with an in-memory project, library and store (no Overleaf, no model): the result is applied once,
// merged with the author's concurrent typing through compare-and-set, conflicting files are left alone, new files are
// created, Undo reverses only the agent's lines, and interrupted turns settle without guessing.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentTurns } from '../module/agent/turns.mjs'
import { createAgentStore, createMemoryCollection } from '../module/agent/store.mjs'
import { agentPayload, hashText, buildStart, EXPLAIN_REQUEST } from '../module/agent/payload.mjs'

const P = 'a'.repeat(24), U = 'b'.repeat(24), ACCOUNT = '11111111-2222-4333-8444-555555555555'
const MAIN = 'c'.repeat(24), INTRO = 'd'.repeat(24), BIB = 'e'.repeat(24)
const mainText = '\\documentclass{article}\n\\begin{document}\n\\input{intro}\nHelo world.\n\nResults are good.\n\\end{document}'
const introText = 'Intro line one.\nIntro line two.'

function setup({ result, status = 'completed', canWrite = true, readLinks = null } = {}) {
  const docs = new Map([[MAIN, { path: 'main.tex', text: mainText, version: 5 }], [INTRO, { path: 'intro.tex', text: introText, version: 2 }], [BIB, { path: 'refs.bib', text: '@misc{a}', version: 1 }]])
  const writes = [], started = [], timers = [], deletes = []
  const library = {
    start: async (accountId, input) => { started.push({ accountId, input }); return { id: 'job-1', status: 'queued' } },
    status: async () => typeof status === 'function' ? status() : { id: 'job-1', status, result },
    cancel: async () => ({ id: 'job-1', status: 'cancelled' }),
  }
  const hooks = { beforeWrite: null }, clock = { now: Date.now() }, access = { write: canWrite }
  const deps = {
    store: createAgentStore({ collection: createMemoryCollection(), clock: () => clock.now }), library,
    readSources: async () => ({ documents: [...docs].map(([id, doc]) => ({ id, ...doc })), rootDocumentId: MAIN, limited: [] }),
    readDocument: async (_, id) => docs.has(id) ? { text: docs.get(id).text, version: docs.get(id).version } : null,
    writeDocument: async (_, id, text, expected, user, kind) => {
      await hooks.beforeWrite?.(id)
      const doc = docs.get(id)
      if (!doc || doc.version !== expected) return 'conflict'
      writes.push({ id, text, user, kind }); doc.text = text; doc.version += 1; return 'ok'
    },
    createDocument: async (_, path, text) => { if ([...docs.values()].some(doc => doc.path === path)) return null; const id = 'f'.repeat(23) + docs.size; docs.set(id, { path, text, version: 0 }); return id },
    deleteDocument: async (_, id, user, kind) => { deletes.push({ id, user, kind }); docs.delete(id) },
    canWrite: async () => access.write,
    schedule: (fn, ms) => timers.push(Object.assign(fn, { ms })),
    clock: () => clock.now,
    ...(readLinks ? { readLinks } : {}),
  }
  return { turns: createAgentTurns(deps), docs, writes, deletes, started, timers, hooks, deps, clock, access }
}
const result = (files, extra = {}) => ({ answer: 'Fixed it.', files, bases: Object.fromEntries(Object.keys(files).filter(path => path !== 'new.tex').map(path => [path, path === 'main.tex' ? mainText : path === 'intro.tex' ? introText : ''])), activity: [{ tool: 'edit', path: 'main.tex' }], calls: 2, model: 'gpt-6-luna', ...extra })
const start = turns => turns.start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'Fix the typo.' })
// The queue starts the next request only after this one is done; these tests only look at what was sent.
const stop = (deps, turn) => deps.store.finish(turn.id, 'running', 'cancelled')

test('payload: sources first, largest bibliographies left out first, the agent told what it cannot see', () => {
  const big = { id: '1', path: 'big.bib', text: 'x'.repeat(500_000), version: 1 }, small = { id: '2', path: 'a.bib', text: 'y', version: 1 }
  const { files, sent, hidden } = agentPayload([{ id: '3', path: 'main.tex', text: 'm', version: 4 }, big, small, { id: '4', path: '.research/x.md', text: 'r', version: 1 }])
  assert.deepEqual(Object.keys(files), ['main.tex', 'a.bib'])
  assert.deepEqual(hidden, ['big.bib'])
  assert.equal(sent[0].hash, hashText('m')); assert.equal(sent[0].version, 4)
})

test('a finished turn is applied once, merged with what the author typed meanwhile', async () => {
  const agentMain = mainText.replace('Helo world.', 'Hello world.')
  const { turns, docs, writes, started, timers } = setup({ result: result({ 'main.tex': agentMain }) })
  const turn = await start(turns)
  assert.equal(turn.status, 'running')
  assert.equal(started[0].accountId, ACCOUNT)
  assert.match(started[0].input.prompt, /main document is main\.tex[\s\S]*Fix the typo\./)
  assert.deepEqual(Object.keys(started[0].input.files).sort(), ['intro.tex', 'main.tex', 'refs.bib'])
  // The author keeps typing on another line while the agent works.
  docs.get(MAIN).text = docs.get(MAIN).text.replace('Results are good.', 'Results are very good.'); docs.get(MAIN).version = 6
  await Promise.all([turns.advance(turn.id), turns.advance(turn.id)])
  assert.equal(writes.length, 1, 'applied exactly once')
  assert.equal(docs.get(MAIN).text, mainText.replace('Helo world.', 'Hello world.').replace('Results are good.', 'Results are very good.'))
  assert.equal(writes[0].user, U, 'History credits the user')
  const [listed] = await turns.list({ projectId: P, userId: U })
  assert.equal(listed.status, 'applied'); assert.equal(listed.answer, 'Fixed it.')
  assert.deepEqual(listed.files.map(file => [file.path, file.state, file.added, file.removed]), [['main.tex', 'applied', 1, 1]])
  assert.doesNotMatch(JSON.stringify(listed), /documentclass/, 'the panel never receives file texts')
  assert.ok(timers.length >= 1, 'the server watches the turn itself')
})

test('a file both changed differently is left as the author wrote it; others still apply', async () => {
  const { turns, docs } = setup({ result: result({ 'main.tex': mainText.replace('Helo world.', 'Hello world.'), 'intro.tex': introText.replace('one', 'ONE') }) })
  const turn = await start(turns)
  docs.get(MAIN).text = mainText.replace('Helo world.', 'Hi world.'); docs.get(MAIN).version = 6
  await turns.advance(turn.id)
  const [listed] = await turns.list({ projectId: P, userId: U })
  assert.deepEqual(listed.files.map(file => [file.path, file.state]), [['main.tex', 'skipped'], ['intro.tex', 'applied']])
  assert.match(listed.files[0].reason, /same lines/)
  assert.equal(docs.get(MAIN).text, mainText.replace('Helo world.', 'Hi world.'))
  assert.equal(docs.get(INTRO).text, 'Intro line ONE.\nIntro line two.')
})

test('a write race re-reads and retries; a changed base is never trusted', async () => {
  const { turns, docs, writes, hooks } = setup({ result: result({ 'main.tex': mainText.replace('Helo world.', 'Hello world.') }) })
  const turn = await start(turns)
  let raced = false
  hooks.beforeWrite = () => { if (!raced) { raced = true; docs.get(MAIN).text += '\n% typed'; docs.get(MAIN).version += 1 } }
  await turns.advance(turn.id)
  assert.equal(writes.length, 1)
  assert.equal(docs.get(MAIN).text, mainText.replace('Helo world.', 'Hello world.') + '\n% typed')

  const other = setup({ result: result({ 'main.tex': 'tampered' }, { bases: { 'main.tex': 'not what Writer sent' } }) })
  const second = await start(other.turns)
  await other.turns.advance(second.id)
  const [listed] = await other.turns.list({ projectId: P, userId: U })
  assert.equal(listed.status, 'answered'); assert.equal(listed.files[0].state, 'skipped'); assert.equal(other.writes.length, 0)
})

test('Undo removes only the agent\'s lines and an untouched new file', async () => {
  const agentMain = mainText.replace('Helo world.', 'Hello world.')
  const { turns, docs } = setup({ result: result({ 'main.tex': agentMain, 'new.tex': 'New section.' }) })
  const turn = await start(turns)
  await turns.advance(turn.id)
  assert.ok([...docs.values()].some(doc => doc.path === 'new.tex'))
  docs.get(MAIN).text = docs.get(MAIN).text.replace('Results are good.', 'Results are fine.'); docs.get(MAIN).version += 1
  const undone = await turns.undo({ projectId: P, userId: U, turnId: turn.id })
  assert.equal(undone.status, 'undone')
  assert.equal(docs.get(MAIN).text, mainText.replace('Results are good.', 'Results are fine.'))
  assert.equal([...docs.values()].some(doc => doc.path === 'new.tex'), false)
  await assert.rejects(turns.undo({ projectId: P, userId: U, turnId: turn.id }), error => error.status === 409, 'only once')

  const edited = setup({ result: result({ 'new.tex': 'New section.' }) })
  const second = await start(edited.turns)
  await edited.turns.advance(second.id)
  const created = [...edited.docs.values()].find(doc => doc.path === 'new.tex'); created.text += '\nMine.'
  const kept = await edited.turns.undo({ projectId: P, userId: U, turnId: second.id })
  assert.equal(kept.files[0].state, 'kept'); assert.ok(created === [...edited.docs.values()].find(doc => doc.path === 'new.tex'))
  await assert.rejects(edited.turns.undo({ projectId: P, userId: 'f'.repeat(24), turnId: second.id }), error => error.status === 409, 'another user cannot undo it')
})

test('lost, failed, refused and answer-only turns change nothing', async () => {
  const lost = setup({ status: () => { throw Object.assign(new Error('gone'), { status: 404 }) } })
  const a = await start(lost.turns); await lost.turns.advance(a.id)
  assert.match((await lost.turns.list({ projectId: P, userId: U }))[0].error, /interrupted/)
  const refused = setup({ result: result({ 'main.tex': 'x' }), canWrite: false })
  await assert.rejects(start(refused.turns), error => error.status === 403)
  assert.equal(refused.started.length, 0, 'no Pi request is spent on a turn that could not be applied')
  const revoked = setup({ result: result({ 'main.tex': 'x' }) })
  const b = await start(revoked.turns); revoked.access.write = false; await revoked.turns.advance(b.id)
  const [row] = await revoked.turns.list({ projectId: P, userId: U })
  assert.equal(row.status, 'failed'); assert.equal(revoked.writes.length, 0, 'access lost while it ran: nothing applied')
  const answer = setup({ result: result({}) })
  const c = await start(answer.turns); await answer.turns.advance(c.id)
  assert.equal((await answer.turns.list({ projectId: P, userId: U }))[0].status, 'answered')
  const running = setup({ status: 'running' })
  const d = await start(running.turns)
  assert.equal(await running.turns.advance(d.id), true, 'keeps waiting')
  assert.equal((await running.turns.cancel({ projectId: P, userId: U, turnId: d.id })).status, 'cancelled')
  await assert.rejects(setup().turns.start({ projectId: P, userId: U, accountId: ACCOUNT, prompt: '  ' }), error => error.status === 400)
})

test('changes too large to keep with Undo are refused before anything is written', async () => {
  const huge = 'x'.repeat(3_000_000)
  const { turns, writes } = setup({ result: { ...result({ 'main.tex': mainText + huge, 'intro.tex': introText + huge }) } })
  const turn = await start(turns)
  await turns.advance(turn.id)
  const [listed] = await turns.list({ projectId: P, userId: U })
  assert.equal(listed.status, 'failed'); assert.match(listed.error, /too large/); assert.equal(writes.length, 0)
})

test('an apply interrupted mid-write settles by looking at the document', async () => {
  for (const landed of [true, false]) {
    const agentMain = mainText.replace('Helo world.', 'Hello world.')
    const { turns, docs, writes, deps, clock } = setup()
    const turn = await start(turns)
    // Writer stopped after recording the intended write; the native write did or did not land.
    await deps.store.claim(turn.id, 'running', 'applying', { files: [{ path: 'main.tex', docId: MAIN, state: 'writing', base: mainText, agent: agentMain, beforeApply: mainText, afterApply: agentMain, expectedVersion: 5 }] })
    if (landed) { docs.get(MAIN).text = agentMain; docs.get(MAIN).version = 6 }
    assert.equal(await turns.advance(turn.id), true, 'a fresh lease belongs to the worker that holds it')
    clock.now += 121_000
    await turns.advance(turn.id)
    const [listed] = await turns.list({ projectId: P, userId: U })
    assert.equal(listed.status, 'applied'); assert.equal(listed.files[0].state, 'applied')
    assert.equal(docs.get(MAIN).text, agentMain); assert.equal(docs.get(MAIN).version, 6)
    assert.equal(writes.length, landed ? 0 : 1, 'written exactly once overall')
  }
})

test('the selected passage and the comments on it go to the agent; the turn records where it pointed', async () => {
  const { turns, started, deps } = setup()
  const at = mainText.indexOf('Helo world.')
  deps.readComments = async () => ({
    ranges: [{ id: MAIN, ranges: { comments: [{ op: { t: 't1', p: at, c: 'Helo' } }] } }],
    threads: { t1: { messages: [{ id: 'm', content: 'Typo here', user: { first_name: 'Ada' } }] } },
  })
  const pointed = createAgentTurns(deps)
  const turn = await pointed.start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'Fix this.', focus: { path: 'main.tex', line: 4, text: 'Helo world.', source: 'pdf' } })
  const prompt = started[0].input.prompt
  assert.match(prompt, /selected this passage in the PDF preview; it is main\.tex, line 4:\n<<<\nHelo world\.\n>>>/)
  assert.match(prompt, /Comments on the selected passage[^\n]*\n- main\.tex, line 4, on "Helo":\n {4}Ada: <<<Typo here>>>/)
  assert.match(prompt, /The author's request:\nFix this\.$/)
  assert.deepEqual(turn.focus, { path: 'main.tex', startLine: 4, endLine: 4, source: 'pdf', comments: 1 })
  // A comment service failure drops only the comments; a malformed selection is refused before anything runs.
  await stop(deps, turn)
  deps.readComments = async () => { throw new Error('chat down') }
  const quiet = createAgentTurns(deps)
  const second = await quiet.start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'Fix this.', focus: { path: 'main.tex', line: 4, text: 'Helo world.', source: 'editor' } })
  assert.doesNotMatch(started[1].input.prompt, /Comments on/)
  await assert.rejects(quiet.start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'x', focus: { path: 'main.tex' } }), { status: 400 })
  assert.equal(started.length, 2)
  await stop(deps, second)
  // The library keeps 8000 characters of a request: the context shrinks so the author's request arrives whole.
  deps.readComments = async () => ({
    ranges: [{ id: MAIN, ranges: { comments: Array.from({ length: 20 }, (_, i) => ({ op: { t: 'l' + i, p: at, c: 'Helo' } })) } }],
    threads: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['l' + i, { messages: [{ id: 'm' + i, content: 'z'.repeat(590), user: {} }] }])),
  })
  const long = 'Fix this. ' + 'y'.repeat(5990)
  const third = await createAgentTurns(deps).start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: long, focus: { path: 'main.tex', line: 4, text: 'Helo world.', source: 'pdf' } })
  await stop(deps, third)
  const sent = started[2].input.prompt
  assert.ok(sent.length <= 8000, String(sent.length))
  assert.ok(sent.endsWith("The author's request:\n" + long))
  assert.match(sent, /^(?:[^\n]*\n\n)?The author selected this passage/)
  assert.equal((await start(turns)).focus, null)
})

const V2 = ['input-v2', 'request-id', 'model-choice', 'effort']
test('a library that accepts structured input gets the request and the material apart', async () => {
  const at = mainText.indexOf('Helo world.')
  const { deps, started } = setup()
  deps.library.usage = async () => ({ allowed: true, features: V2 })
  deps.readComments = async () => ({
    ranges: [{ id: MAIN, ranges: { comments: [{ op: { t: 't1', p: at, c: 'Helo' } }] } }],
    threads: { t1: { messages: [{ id: 'm', content: 'Typo here', user: { first_name: 'Ada' } }] } },
  })
  const turn = await createAgentTurns(deps).start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'Fix this.', focus: { path: 'main.tex', line: 4, text: 'Helo world.', source: 'pdf' } })
  const input = started[0].input
  assert.equal(input.prompt, undefined, 'no pre-framed prompt')
  assert.equal(input.request, 'Fix this.\n\n' + EXPLAIN_REQUEST, 'the author\'s words, then Writer\'s line asking what changed and why')
  assert.match(input.context, /^The main document is main\.tex\.\n\nThe author selected this passage in the PDF preview/)
  assert.match(input.context, /Ada: <<<Typo here>>>/)
  assert.doesNotMatch(input.context, /The author's request/)
  assert.match(input.requestId, /^[0-9a-f-]{36}$/); assert.equal(input.requestId, turn.id, 'the turn id is the request id')
  assert.deepEqual(Object.keys(input.files).sort(), ['intro.tex', 'main.tex', 'refs.bib'])
  await stop(deps, turn)

  // A 6000-character request and a large focus: the material shrinks to 8000 characters; the request stays whole.
  deps.readComments = async () => ({
    ranges: [{ id: MAIN, ranges: { comments: Array.from({ length: 20 }, (_, i) => ({ op: { t: 'l' + i, p: at, c: 'Helo' } })) } }],
    threads: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['l' + i, { messages: [{ id: 'm' + i, content: 'z'.repeat(590), user: {} }] }])),
  })
  const long = 'Fix this. ' + 'y'.repeat(5990)
  await createAgentTurns(deps).start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: long, focus: { path: 'main.tex', line: 4, text: 'Helo world.', source: 'pdf' } })
  assert.equal(started[1].input.request, long, 'a request with no room for Writer\'s line goes as it is')
  assert.ok(started[1].input.context.length <= 8000, String(started[1].input.context.length))
  assert.ok(started[1].input.context.length > 6000, 'the budget is not shared with the request any more')
})

test('buildStart: v2 body only for libraries that list input-v2; each option only when listed', () => {
  const base = { request: 'Fix it.', notes: { mainPath: 'main.tex', hidden: [], limited: [] }, focusContext: () => '', projectName: 'Paper', files: { 'main.tex': 'x' }, projectId: P, requestId: ACCOUNT, modelChoice: 'sonnet', effort: 'high' }
  assert.deepEqual(buildStart({ ...base, features: V2 }), { projectId: P, projectName: 'Paper', files: { 'main.tex': 'x' }, request: 'Fix it.\n\n' + EXPLAIN_REQUEST, context: 'The main document is main.tex.', requestId: ACCOUNT, modelChoice: 'sonnet', effort: 'high' })
  assert.deepEqual(buildStart({ ...base, features: ['input-v2'] }), { projectId: P, projectName: 'Paper', files: { 'main.tex': 'x' }, request: 'Fix it.\n\n' + EXPLAIN_REQUEST, context: 'The main document is main.tex.' })
  assert.equal(buildStart({ ...base, features: ['input-v2', 'comment-modes'], mode: 'fix' }).request, 'Fix it.\n\n' + EXPLAIN_REQUEST, 'a comment\'s Fix too')
  assert.equal(buildStart({ ...base, features: ['input-v2', 'comment-modes'], mode: 'ask' }).request, 'Fix it.', 'a comment question changes no file')
  assert.deepEqual(buildStart({ ...base, features: [] }), { projectId: P, projectName: 'Paper', files: { 'main.tex': 'x' }, prompt: 'The main document is main.tex.\n\nFix it.' })
  const legacy = buildStart({ ...base, features: undefined, focusContext: budget => 'P'.repeat(Math.min(budget, 50)) })
  assert.match(legacy.prompt, /^The main document is main\.tex\.\n\nP{50}\n\nThe author's request:\nFix it\.$/)
})

// The per-person queue: one request runs at a time per person and project; the next starts on the project as the
// previous one left it. A start whose answer was lost is adopted by its request id, never sent twice.
const ask = (turns, prompt, extra = {}) => turns.enqueue({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt, ...extra })
const busy = () => Object.assign(new Error('The agent is busy.'), { status: 429, code: 'WRITER_AGENT_BUSY' })
const runAll = async timers => { for (const fn of timers.splice(0)) await fn() }

test('queued requests start one after another, each on the project as the previous one left it', async () => {
  const fixed = mainText.replace('Helo', 'Hello')
  const env = setup({ result: result({ 'main.tex': fixed }) })
  let n = 0
  env.deps.library.start = async (accountId, input) => { env.started.push({ accountId, input }); return { id: 'job-' + (++n), status: 'queued' } }
  const first = await ask(env.turns, 'Fix the typo.')
  const second = await ask(env.turns, 'Now shorten it.', { modelChoice: 'sonnet', effort: 'high' })
  assert.equal(first.status, 'running'); assert.equal(second.status, 'queued')
  assert.equal(second.effort, 'high'); assert.equal(second.modelChoice, 'sonnet'); assert.equal(second.waiting, null)
  assert.equal(env.started.length, 1, 'the second waits for the first')
  await env.turns.advance(first.id)
  assert.equal((await env.deps.store.byId(first.id)).status, 'applied')
  assert.equal(env.started.length, 2, 'the second started once the first was applied')
  assert.match(env.started[1].input.files['main.tex'], /Hello world/, 'and read the project after the first change')
  assert.equal(env.started[1].input.prompt.endsWith('Now shorten it.'), true)
  assert.equal((await env.deps.store.byId(second.id)).status, 'running')
  assert.equal((await env.deps.store.byId(second.id)).jobId, 'job-2')
})

test('at most five wait; Remove and Clear take only waiting requests', async () => {
  const env = setup({ status: 'running' })
  const running = await ask(env.turns, 'One.')
  const waiting = []
  for (let i = 0; i < 5; i++) waiting.push(await ask(env.turns, 'Wait ' + i))
  assert.deepEqual(waiting.map(turn => turn.status), Array(5).fill('queued'))
  await assert.rejects(ask(env.turns, 'Too many.'), error => error.status === 429 && /up to 5/.test(error.message))
  await assert.rejects(ask(env.turns, 'x', { effort: 'max' }), { status: 400 })
  await assert.rejects(ask(env.turns, 'x', { modelChoice: 'gpt' }), { status: 400 })
  assert.deepEqual(await env.turns.dequeue({ projectId: P, userId: U, turnId: waiting[0].id }), { removed: waiting[0].id })
  await assert.rejects(env.turns.dequeue({ projectId: P, userId: U, turnId: running.id }), error => error.status === 409 && /already started/.test(error.message))
  await assert.rejects(env.turns.dequeue({ projectId: P, userId: 'f'.repeat(24), turnId: waiting[1].id }), { status: 404 })
  assert.deepEqual(await env.turns.clear({ projectId: P, userId: U }), { removed: 4 })
  const rows = await env.turns.list({ projectId: P, userId: U })
  assert.deepEqual(rows.map(row => [row.id, row.status]), [[running.id, 'running']], 'the running turn is left alone')
  assert.equal(env.started.length, 1)
})

test('a busy library puts the request back in the queue and tries again after 5 s; a refusal fails only that request', async () => {
  const env = setup({ status: 'running' })
  const replies = [busy(), { id: 'job-1', status: 'queued' }]
  env.deps.library.start = async (accountId, input) => { env.started.push({ accountId, input }); const reply = replies.shift(); if (reply instanceof Error) throw reply; return reply }
  const turn = await ask(env.turns, 'Fix it.')
  assert.equal(turn.status, 'queued'); assert.equal(turn.waiting, 'busy')
  const retry = env.timers.find(fn => fn.ms === 5000)
  assert.ok(retry, 'a retry is scheduled in 5 s')
  env.timers.length = 0
  await retry()
  assert.equal(env.started.length, 1, 'not before 5 s have passed')
  assert.ok(env.timers.some(fn => fn.ms > 0), 'rescheduled for the rest of the wait')
  env.clock.now += 5000; env.timers.length = 0
  await retry()
  assert.equal(env.started.length, 2); assert.equal((await env.deps.store.byId(turn.id)).status, 'running')
  assert.equal(env.started[0].input.requestId, undefined, 'a library without request ids gets none')

  const limited = setup({ status: 'running' })
  const answers = [Object.assign(new Error('Weekly Pi limit reached (50 requests).'), { status: 429, code: 'PI_WEEKLY_LIMIT' }), { id: 'job-2', status: 'queued' }]
  let hold = true
  limited.deps.library.start = async (accountId, input) => { limited.started.push({ accountId, input }); if (hold) throw busy(); const reply = answers.shift(); if (reply instanceof Error) throw reply; return reply }
  const a = await ask(limited.turns, 'First.'), b = await ask(limited.turns, 'Second.')
  assert.equal(a.waiting, 'busy'); assert.equal(b.status, 'queued')
  hold = false; limited.clock.now += 5000
  await runAll(limited.timers)
  const failed = await limited.deps.store.byId(a.id)
  assert.equal(failed.status, 'failed'); assert.equal(failed.error, 'Weekly Pi limit reached (50 requests).')
  assert.equal((await limited.deps.store.byId(b.id)).status, 'running', 'the next waiting request is tried')
})

test('an interrupted start is adopted by its request id, requeued if the library never got it, never sent twice', async () => {
  const V2 = ['input-v2', 'request-id', 'model-choice', 'effort']
  const env = setup({ status: 'running' })
  env.deps.library.usage = async () => ({ features: V2 })
  const lookups = []
  let known = true
  env.deps.library.status = async (accountId, ref) => {
    lookups.push(ref)
    if (typeof ref === 'object' && ref.requestId) { if (known) return { id: 'job-9', status: 'running', requestId: ref.requestId }; throw Object.assign(new Error('gone'), { status: 404 }) }
    return { id: 'job-9', status: 'running' }
  }
  // The answer to the start is lost (LitraLib did not reply): the turn stays starting, then is adopted.
  env.deps.library.start = async (accountId, input) => { env.started.push({ accountId, input }); throw Object.assign(new Error('LitraLib is unavailable. Try again shortly.'), { status: 503, code: '' }) }
  const turn = await ask(env.turns, 'Fix it.')
  assert.equal(turn.status, 'starting')
  assert.equal(await env.turns.advance(turn.id), true, 'a fresh lease: the start may still be answered')
  env.clock.now += 121_000
  await env.turns.advance(turn.id)
  const adopted = await env.deps.store.byId(turn.id)
  assert.equal(adopted.status, 'running'); assert.equal(adopted.jobId, 'job-9')
  assert.deepEqual(lookups[0], { requestId: turn.id })
  assert.equal(env.started.length, 1, 'never started again')

  // The library never saw it: back to the queue, and started again (with the same request id).
  const lost = setup({ status: 'running' })
  lost.deps.library.usage = async () => ({ features: V2 })
  lost.deps.library.status = async () => { throw Object.assign(new Error('gone'), { status: 404 }) }
  let fail = true
  lost.deps.library.start = async (accountId, input) => { lost.started.push({ accountId, input }); if (fail) throw Object.assign(new Error('unavailable'), { status: 503, code: '' }); return { id: 'job-3', status: 'queued' } }
  const again = await ask(lost.turns, 'Fix it.')
  fail = false; lost.clock.now += 121_000
  await lost.turns.advance(again.id)
  assert.equal(lost.started.length, 2)
  assert.equal(lost.started[1].input.requestId, again.id)
  assert.equal((await lost.deps.store.byId(again.id)).status, 'running')

  // Sent to a library without request ids: it cannot be looked up, so it is reported as interrupted, not resent.
  const old = setup({ status: 'running' })
  old.deps.library.start = async (accountId, input) => { old.started.push({ accountId, input }); throw Object.assign(new Error('unavailable'), { status: 503, code: '' }) }
  const blind = await ask(old.turns, 'Fix it.')
  old.clock.now += 121_000
  await old.turns.advance(blind.id)
  const row = await old.deps.store.byId(blind.id)
  assert.equal(row.status, 'failed'); assert.match(row.error, /interrupted/)
  assert.equal(old.started.length, 1)

  // A queued turn left by a restart is picked up by resume.
  const restarted = setup({ status: 'running' })
  await restarted.deps.store.insert({ _id: '99999999-2222-4333-8444-555555555555', project: P, user: U, accountId: ACCOUNT, projectName: 'Paper', prompt: 'Left over.', pointed: null, status: 'queued', queuedAt: 1, sent: [], hidden: [], files: [] })
  await restarted.turns.resume(); await runAll(restarted.timers)
  assert.equal((await restarted.deps.store.byId('99999999-2222-4333-8444-555555555555')).status, 'running')
})

test('a started turn records the model and effort the library chose', async () => {
  const env = setup({ status: 'running' })
  env.deps.library.start = async (accountId, input) => { env.started.push({ accountId, input }); return { id: 'job-1', status: 'queued', model: 'gpt-6-luna', effort: 'low' } }
  const turn = await ask(env.turns, 'Fix it.')
  assert.equal(turn.model, 'gpt-6-luna'); assert.equal(turn.effort, 'low')
  const chosen = await ask(env.turns, 'Then this.', { effort: 'high' })
  assert.equal(chosen.effort, 'high', 'a waiting request shows the effort it asked for')
})

// Final review fixes.
test('a start the library never answers is retried at most three times, then fails (Stop/Remove are not stuck)', async () => {
  const env = setup({ status: 'running' })
  env.deps.library.usage = async () => ({ features: ['input-v2', 'request-id', 'model-choice', 'effort'] })
  env.deps.library.status = async () => { throw Object.assign(new Error('gone'), { status: 404 }) }
  env.deps.library.start = async (accountId, input) => { env.started.push({ accountId, input }); throw Object.assign(new Error('unavailable'), { status: 503, code: '' }) }
  const turn = await ask(env.turns, 'Fix it.')
  for (let i = 0; i < 5; i++) { env.clock.now += 121_000; await env.turns.advance(turn.id) }
  const row = await env.deps.store.byId(turn.id)
  assert.equal(row.status, 'failed'); assert.match(row.error, /did not answer/)
  assert.equal(env.started.length, 3)
})

test('a model or effort the Admin no longer lets you choose runs on the defaults instead of failing', async () => {
  const env = setup({ status: 'running' })
  env.deps.library.usage = async () => ({ features: ['input-v2', 'request-id', 'model-choice', 'effort'] })
  env.deps.library.start = async (accountId, input) => {
    env.started.push({ accountId, input })
    if (input.modelChoice || input.effort) throw Object.assign(new Error("Your Admin has set the agent's model and effort."), { status: 403, code: 'WRITER_AGENT_CHOICE_FORBIDDEN' })
    return { id: 'job-1', status: 'queued', model: 'gpt-6-luna', effort: 'high' }
  }
  const turn = await ask(env.turns, 'Fix it.', { modelChoice: 'sonnet', effort: 'low' })
  assert.equal(turn.status, 'running')
  assert.equal(env.started.length, 2); assert.equal(env.started[1].input.requestId, turn.id, 'the same request id')
  assert.equal(env.started[1].input.modelChoice, undefined); assert.equal(env.started[1].input.effort, undefined)
  assert.equal(turn.modelChoice, null); assert.equal(turn.effort, 'high'); assert.equal(turn.model, 'gpt-6-luna')
})

test('a waiting request does not start once its author can no longer edit the project', async () => {
  const env = setup({ status: 'running' })
  const first = await ask(env.turns, 'One.'), second = await ask(env.turns, 'Two.')
  env.access.write = false
  await env.turns.cancel({ projectId: P, userId: U, turnId: first.id })
  const row = await env.deps.store.byId(second.id)
  assert.equal(row.status, 'failed'); assert.match(row.error, /no longer edit/)
  assert.equal(env.started.length, 1, 'no Pi request spent')
})

test('the compile messages are checked when queued and kept with the request', async () => {
  const { turns, deps } = setup({ status: 'running' })
  await assert.rejects(turns.start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'Fix it.', compile: { entries: 'x' } }), { status: 400, message: 'The compile messages could not be read. Compile again.' })
  assert.equal(await deps.store.count(P, U, 'queued'), 0)
  const turn = await turns.start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'Fix it.', compile: { entries: [{ level: 'error', file: 'main.tex', line: 2, message: 'Undefined control sequence.' }] } })
  assert.deepEqual((await deps.store.byId(turn.id)).compile, { entries: [{ level: 'error', file: 'main.tex', line: 2, message: 'Undefined control sequence.' }], counts: { error: 1, warning: 0, typesetting: 0 } })
  const none = await turns.start({ projectId: 'f'.repeat(24), projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'Fix it.' })
  assert.equal((await deps.store.byId(none.id)).compile, null)
})

// Release 2: .litralib notes are never written into the project; .bib changes only from a library that ran the job
// with bibRules (result.bibEditable), and only within the rules.
const BIB_TEXT = '@misc{he2016, title={Deep Residual}}\n\n@misc{ren2015, title={Faster}}\n'
async function bibTurn(files, { bibEditable, readLinks } = {}) {
  const calls = []
  const links = readLinks ?? (async () => { calls.push('links'); return [{ key: 'he2016', paperId: '00000000-0000-4000-8000-000000000001' }] })
  const env = setup({ result: { answer: 'Done.', files, bases: { 'refs.bib': BIB_TEXT, 'main.tex': mainText }, activity: [], ...(bibEditable === undefined ? {} : { bibEditable }) }, readLinks: links })
  env.docs.get(BIB).text = BIB_TEXT
  const turn = await start(env.turns)
  await env.turns.advance(turn.id)
  const [listed] = await env.turns.list({ projectId: P, userId: U })
  return { ...env, listed, calls }
}

test('.litralib notes in a result are never written, whether sent or new', async () => {
  const { listed, docs } = await bibTurn({ '.litralib/outline.md': 'mine', '.litralib/new.md': 'x', 'main.tex': mainText.replace('Helo', 'Hello') })
  assert.deepEqual(listed.files.map(file => file.path), ['main.tex'])
  assert.ok(![...docs.values()].some(doc => doc.path.startsWith('.litralib')))
})

test('.bib changes need bibEditable from the library, then the rules', async () => {
  const fixed = BIB_TEXT.replace('title={Faster}', 'title={Faster R-CNN}')
  const oldLibrary = await bibTurn({ 'refs.bib': fixed })
  assert.deepEqual(oldLibrary.listed.files, []); assert.equal(oldLibrary.docs.get(BIB).text, BIB_TEXT)
  assert.deepEqual(oldLibrary.calls, [], 'links are read only when a .bib change can apply')

  const applied = await bibTurn({ 'refs.bib': fixed }, { bibEditable: true })
  assert.deepEqual(applied.listed.files.map(file => [file.path, file.state]), [['refs.bib', 'applied']])
  assert.equal(applied.docs.get(BIB).text, fixed)

  const added = await bibTurn({ 'refs.bib': BIB_TEXT + '\n@misc{new2026, title={N}}\n' }, { bibEditable: true })
  assert.deepEqual(added.listed.files.map(file => [file.state, file.reason]), [['skipped', 'The Agent may not add references; add the paper from Sources.']])

  const linked = await bibTurn({ 'refs.bib': BIB_TEXT.replace('Deep Residual', 'Deep Residual Learning') }, { bibEditable: true })
  assert.deepEqual(linked.listed.files.map(file => [file.state, file.reason]), [['skipped', 'A library-linked entry changed; update it from Sources.']])

  const broken = await bibTurn({ 'refs.bib': BIB_TEXT.replace('title={Faster}', 'title={Faster') }, { bibEditable: true })
  assert.deepEqual(broken.listed.files.map(file => file.reason), ["The Agent's version of this bibliography could not be read, so it was left as it is."])

  const unchecked = await bibTurn({ 'refs.bib': fixed, 'main.tex': mainText.replace('Helo', 'Hello') }, { bibEditable: true, readLinks: async () => { throw Error('mongo down') } })
  assert.deepEqual(unchecked.listed.files.map(file => [file.path, file.state, file.reason]), [['refs.bib', 'skipped', "Writer could not check this file's library links, so it was left as it is."], ['main.tex', 'applied', '']])

  const noBib = await bibTurn({ 'main.tex': mainText.replace('Helo', 'Hello') }, { bibEditable: true })
  assert.deepEqual(noBib.calls, [], 'no .bib change, no link read')
})

test('agentPayload leaves out real files under a top-level .litralib folder', () => {
  const { files, hidden } = agentPayload([{ id: '1', path: 'main.tex', text: 'm', version: 1 }, { id: '2', path: '.litralib/x.tex', text: 'x', version: 1 }, { id: '3', path: 'sec/.litralib/y.tex', text: 'y', version: 1 }])
  assert.deepEqual(Object.keys(files), ['main.tex', 'sec/.litralib/y.tex'])
  assert.deepEqual(hidden, [])
})

// Release 2: a library that lists virtual-files, references and bib-edit gets the read-only notes, the linked papers
// the request is about and bibRules; an older library gets exactly the release 1 body.
const R2 = [...V2, 'virtual-files', 'references', 'bib-edit']
const LINKED = '00000000-0000-4000-8000-000000000001'
function r2Setup({ features = R2, permissions = { editBib: true, readPapers: true }, readLinks } = {}) {
  const env = setup({ status: 'running', readLinks: readLinks ?? (async () => [{ key: 'he2016', paperId: LINKED }]) })
  env.deps.library.usage = async () => ({ allowed: true, features, writer: { permissions } })
  env.docs.get(MAIN).text = '\\documentclass{article}\n\\begin{document}\n\\section{Intro}\n\\input{intro}\nHelo world \\cite{he2016}.\n\\end{document}'
  env.docs.get(BIB).text = '@misc{he2016, title={Deep Residual}}\n\n@misc{other, title={O}}\n'
  return env
}
const pointedAt = { path: 'main.tex', line: 5, text: 'Helo world \\cite{he2016}.', source: 'pdf' }

test('the notes, the linked papers and bibRules go to a library that lists them', async () => {
  const env = r2Setup()
  const compile = { entries: [{ level: 'error', file: 'main.tex', line: 5, message: 'Undefined control sequence.' }] }
  await ask(env.turns, 'Tighten this.', { focus: pointedAt, compile })
  const input = env.started[0].input
  assert.deepEqual(Object.keys(input.files).sort(), ['.litralib/compile.md', '.litralib/outline.md', 'intro.tex', 'main.tex', 'refs.bib'])
  assert.match(input.files['.litralib/outline.md'], /Section "Intro"/)
  assert.match(input.files['.litralib/outline.md'], /linked to the LitraLib library \(leave unchanged\)\nhe2016/)
  assert.match(input.files['.litralib/compile.md'], /- error · main\.tex:5 · Undefined control sequence\./)
  assert.match(input.context, /^The main document is main\.tex\. Start with \.litralib\/outline\.md/)
  assert.deepEqual(input.references, [{ key: 'he2016', paperId: LINKED }])
  assert.equal(input.bibRules, true)
  const row = await env.deps.store.byId(env.started.length && (await env.turns.list({ projectId: P, userId: U }))[0].id)
  assert.ok(!row.sent.some(item => item.path.startsWith('.litralib')), 'the notes are not project files')
})

test('settings and failures: no bibRules without .bib editing, no papers when reading is off, links may fail', async () => {
  const noBib = r2Setup({ permissions: { editBib: false, readPapers: true } })
  await ask(noBib.turns, 'Tighten this.', { focus: pointedAt })
  assert.equal(noBib.started[0].input.bibRules, undefined)
  assert.doesNotMatch(noBib.started[0].input.files['.litralib/outline.md'], /linked to the LitraLib library/)
  assert.deepEqual(noBib.started[0].input.references, [{ key: 'he2016', paperId: LINKED }])

  const noPapers = r2Setup({ permissions: { editBib: true, readPapers: false } })
  await ask(noPapers.turns, 'Tighten this.', { focus: pointedAt })
  assert.equal(noPapers.started[0].input.references, undefined)

  const down = r2Setup({ readLinks: async () => { throw Error('mongo down') } })
  await ask(down.turns, 'Tighten this.', { focus: pointedAt })
  assert.equal(down.started[0].input.references, undefined)
  assert.doesNotMatch(down.started[0].input.files['.litralib/outline.md'], /linked to the LitraLib library/)
  assert.match(down.started[0].input.files['.litralib/compile.md'], /No compile result was available/)
})

test('an older library gets the release 1 body; the notes keep room by reserving part of the limits', async () => {
  const old = r2Setup({ features: V2 })
  await ask(old.turns, 'Tighten this.', { focus: pointedAt })
  const input = old.started[0].input
  assert.deepEqual(Object.keys(input.files).sort(), ['intro.tex', 'main.tex', 'refs.bib'])
  assert.equal(input.references, undefined); assert.equal(input.bibRules, undefined)
  assert.doesNotMatch(input.context, /\.litralib/)

  // 1,100,000 characters of sources fit the full limit but not the reserved one (1,080,000).
  for (const env of [r2Setup({ features: V2 }), r2Setup()]) {
    for (const [n, size] of [[1, 399_000], [2, 399_000], [3, 300_000]]) env.docs.set(String(n).repeat(24), { path: `big${n}.tex`, text: 'x'.repeat(size), version: 1 })
    await ask(env.turns, 'Tighten this.')
    const sentBig = Object.keys(env.started[0].input.files).filter(path => path.startsWith('big'))
    if (env.started[0].input.files['.litralib/outline.md']) assert.deepEqual(sentBig.sort(), ['big1.tex', 'big2.tex'])
    else assert.deepEqual(sentBig.sort(), ['big1.tex', 'big2.tex', 'big3.tex'])
  }
})

test('buildStart: references and bibRules only when listed', () => {
  const base = { request: 'Fix it.', notes: { mainPath: 'main.tex', virtual: true }, focusContext: () => '', projectName: 'Paper', files: { 'main.tex': 'x' }, projectId: P, references: [{ key: 'a', paperId: LINKED }], bibRules: true }
  const all = buildStart({ ...base, features: R2 })
  assert.deepEqual(all.references, [{ key: 'a', paperId: LINKED }]); assert.equal(all.bibRules, true)
  assert.equal(all.context, 'The main document is main.tex. Start with .litralib/outline.md (the manuscript\'s structure); .litralib/ files are read-only notes.')
  const none = buildStart({ ...base, features: ['input-v2'] })
  assert.equal(none.references, undefined); assert.equal(none.bibRules, undefined)
  assert.equal(buildStart({ ...base, references: [], features: R2 }).references, undefined)
})

test('a .bib the reference parser cannot read (over 10,000 entries, or a %20 URL before a linked entry) still finds its papers', async () => {
  const big = r2Setup()
  big.docs.get(BIB).text = '@misc{he2016, title={Deep Residual}}\n' + Array.from({ length: 10_001 }, (_, i) => `@misc{k${i}, title={T}}\n`).join('')
  await ask(big.turns, 'Tighten this.', { focus: pointedAt })
  assert.equal(big.started.length, 1, 'the turn started')
  assert.deepEqual(big.started[0].input.references, [{ key: 'he2016', paperId: LINKED }])

  const zotero = r2Setup()
  zotero.docs.get(BIB).text = '@misc{zot, url={https://example.org/a%20b}, title={Z}}\n\n@misc{he2016, title={Deep Residual}}\n'
  await ask(zotero.turns, 'Tighten this.', { focus: pointedAt })
  assert.deepEqual(zotero.started[0].input.references, [{ key: 'he2016', paperId: LINKED }])
})

// Phones ask for review first (docs/superpowers/specs/2026-11-11-writer-on-phones-design.md): the Agent's change comes
// back as a suggestion, written only on Apply (merged with typing done since), or dropped on Discard.
test('a review turn waits as a suggestion; Apply merges it with typing done since; Discard writes nothing', async () => {
  const agentMain = mainText.replace('Helo world.', 'Hello world.')
  const env = setup({ result: result({ 'main.tex': agentMain, 'notes.md': 'Notes.' }) })
  let n = 0
  env.deps.library.start = async (accountId, input) => { env.started.push({ accountId, input }); return { id: 'job-' + (++n), status: 'queued' } }
  const turn = await ask(env.turns, 'Fix the typo.', { review: true })
  assert.equal((await env.deps.store.byId(turn.id)).review, true)
  await env.turns.advance(turn.id)
  const [listed] = await env.turns.list({ projectId: P, userId: U })
  assert.equal(listed.status, 'proposed')
  assert.deepEqual(listed.proposal.files.map(file => file.path).sort(), ['main.tex', 'notes.md'])
  for (const file of listed.proposal.files) assert.ok(file.diff.hunks.length > 0, file.path)
  assert.equal(env.writes.length, 0); assert.equal(env.docs.get(MAIN).text, mainText)
  assert.equal([...env.docs.values()].some(doc => doc.path === 'notes.md'), false, 'nothing created yet')
  assert.doesNotMatch(JSON.stringify(listed), /documentclass/, 'the panel never receives file texts')

  // The author types elsewhere in main.tex before applying.
  env.docs.get(MAIN).text = env.docs.get(MAIN).text.replace('Results are good.', 'Results are very good.'); env.docs.get(MAIN).version += 1
  const applied = await env.turns.apply({ projectId: P, userId: U, turnId: turn.id })
  assert.equal(applied.status, 'applied')
  assert.equal(env.docs.get(MAIN).text, agentMain.replace('Results are good.', 'Results are very good.'))
  assert.equal([...env.docs.values()].find(doc => doc.path === 'notes.md')?.text, 'Notes.')
  assert.deepEqual(applied.files.map(file => [file.path, file.state]).sort(), [['main.tex', 'applied'], ['notes.md', 'applied']])

  const writes = env.writes.length, count = env.docs.size
  env.deps.library.status = async () => ({ id: 'job-2', status: 'completed', result: result({ 'intro.tex': introText.replace('one', 'ONE') }) })
  const second = await ask(env.turns, 'Again.', { review: true })
  await env.turns.advance(second.id)
  assert.equal((await env.deps.store.byId(second.id)).status, 'proposed')
  const discarded = await env.turns.discard({ projectId: P, userId: U, turnId: second.id })
  assert.equal(discarded.status, 'discarded')
  assert.equal(env.writes.length, writes); assert.equal(env.docs.size, count)
})

test('a turn without review: true is applied at once, as before', async () => {
  const env = setup({ result: result({ 'main.tex': mainText.replace('Helo', 'Hello') }) })
  const turn = await ask(env.turns, 'Fix the typo.', { review: 'yes' })
  assert.equal((await env.deps.store.byId(turn.id)).review, undefined, 'old rows and non-review rows carry no review field')
  await env.turns.advance(turn.id)
  assert.equal((await env.deps.store.byId(turn.id)).status, 'applied')
  assert.equal(env.writes.length, 1)
})

test('the queue moves on while a review turn waits as a suggestion', async () => {
  const env = setup({ result: result({ 'main.tex': mainText.replace('Helo', 'Hello') }) })
  let n = 0
  env.deps.library.start = async (accountId, input) => { env.started.push({ accountId, input }); return { id: 'job-' + (++n), status: 'queued' } }
  const first = await ask(env.turns, 'Fix the typo.', { review: true })
  const second = await ask(env.turns, 'Now shorten it.', { review: true })
  assert.equal(second.status, 'queued')
  await env.turns.advance(first.id)
  assert.equal((await env.deps.store.byId(first.id)).status, 'proposed')
  assert.equal(env.started.length, 2, 'the next request started')
  assert.equal((await env.deps.store.byId(second.id)).status, 'running')
})

// Agent history: History tells an Agent change from its Undo (each its own source), so the compressor cannot fold an
// Undo into the change it reverses.
test('an apply writes as the Agent\'s change; Undo writes and deletes as its undo', async () => {
  const { turns, writes, deletes } = setup({ result: result({ 'main.tex': mainText.replace('Helo world.', 'Hello world.'), 'new.tex': 'New file.' }) })
  const turn = await start(turns)
  await turns.advance(turn.id)
  assert.deepEqual(writes.map(write => [write.user, write.kind]), [[U, 'apply']])
  await turns.undo({ projectId: P, userId: U, turnId: turn.id })
  assert.deepEqual(writes.map(write => write.kind), ['apply', 'undo'])
  assert.deepEqual(deletes.map(item => [item.user, item.kind]), [[U, 'undo']])
})
