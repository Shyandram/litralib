// Agent chats (Agent history, Task 2): a panel request belongs to a chat (the one the panel shows, a new one, or the
// person's current chat), the chats list and a chat's turns are personal and paged, search groups matching requests
// under their chat, a chat is renamed, opened (it becomes current) or deleted (never while a turn of it runs), "delete
// all" leaves the queue alone, and pruning never leaves Undo on a turn whose texts are gone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentTurns, reasonText } from '../module/agent/turns.mjs'
import { createAgentStore, createMemoryCollection } from '../module/agent/store.mjs'
import { createChatStore } from '../module/agent/chats.mjs'
import { createAgentChats } from '../module/agent/chat-service.mjs'

const P = 'a'.repeat(24), A = 'b'.repeat(24), B = 'e'.repeat(24), ACCOUNT = '11111111-2222-4333-8444-555555555555'
const MAIN = 'c'.repeat(24), mainText = 'Line one.\nHelo world.\nLine three.'

function setup({ answer = 'Done it.', result = null } = {}) {
  const clock = { now: Date.parse('2026-11-11T12:00:00Z') }
  const docs = new Map([[MAIN, { path: 'main.tex', text: mainText, version: 3 }]]), writes = []
  const turnsCollection = createMemoryCollection()
  const store = createAgentStore({ collection: turnsCollection, clock: () => clock.now })
  const chatStore = createChatStore({ collection: createMemoryCollection(), current: createMemoryCollection(), clock: () => clock.now })
  const library = { usage: async () => ({ features: ['input-v2'] }), start: async () => ({ id: 'job', status: 'queued' }), status: async () => ({ id: 'job', status: 'completed', result: result ?? { answer, files: {}, bases: {} } }), cancel: async () => ({}) }
  const turns = createAgentTurns({
    store, chats: chatStore, library, clock: () => clock.now, schedule: () => {},
    readSources: async () => ({ documents: [...docs].map(([id, doc]) => ({ id, ...doc })), rootDocumentId: MAIN, limited: [] }),
    readDocument: async (_, id) => (docs.has(id) ? { text: docs.get(id).text, version: docs.get(id).version } : null),
    writeDocument: async (_, id, text, expected) => { const doc = docs.get(id); if (doc.version !== expected) return 'conflict'; writes.push(text); doc.text = text; doc.version++; return 'ok' },
    createDocument: async () => null, deleteDocument: async () => {}, canWrite: async () => true,
  })
  const chats = createAgentChats({ store, chats: chatStore, turns })
  // One request, run to its end (answered: nothing to apply).
  const ask = async (prompt, extra = {}) => {
    clock.now += 1000
    const turn = await turns.enqueue({ projectId: P, projectName: 'Paper', userId: extra.userId ?? A, accountId: ACCOUNT, prompt, ...extra })
    await turns.advance(turn.id)
    return turn
  }
  return { turns, chats, store, chatStore, turnsCollection, clock, ask, docs, writes }
}
const view = (chats, userId = A) => chats.current({ projectId: P, userId })

test('a panel request starts a chat titled with it; the next one continues it; the current chat follows', async () => {
  const { chats, ask } = setup()
  const first = await ask('Tighten the introduction, please', { chat: null })
  assert.match(first.chat, /^[0-9a-f-]{36}$/)
  const second = await ask('Now the abstract', { chat: first.chat })
  assert.equal(second.chat, first.chat)
  const current = await view(chats)
  assert.equal(current.chat.id, first.chat); assert.equal(current.chat.title, 'Tighten the introduction, please')
  assert.deepEqual(current.turns.map(turn => turn.prompt), ['Now the abstract', 'Tighten the introduction, please'])
  // No chat named: the current one. A new chat on request.
  assert.equal((await ask('Third')).chat, first.chat)
  const fresh = await ask('Something else', { chat: null })
  assert.notEqual(fresh.chat, first.chat)
  assert.equal((await view(chats)).chat.id, fresh.chat)
  // Another person's chat id is not theirs to continue: a new chat.
  const theirs = await ask('Mine', { userId: B, chat: first.chat })
  assert.notEqual(theirs.chat, first.chat)
  const list = await chats.list({ projectId: P, userId: A })
  assert.deepEqual(list.chats.map(chat => [chat.title, chat.count]), [['Something else', 1], ['Tighten the introduction, please', 3]])
  assert.deepEqual((await chats.list({ projectId: P, userId: B })).chats.map(chat => chat.title), ['Mine'])
  await assert.rejects(chats.chat({ projectId: P, userId: B, chat: first.chat }), error => error.status === 404 && error.message === 'That chat is not available.')
})

test('a comment turn has no chat and is listed under "From comments"; earlier turns under "Earlier requests"', async () => {
  const { chats, ask, turnsCollection, clock } = setup()
  await turnsCollection.insertOne({ _id: 'old-1', project: P, user: A, prompt: 'Before chats', status: 'answered', files: [], createdAt: new Date(clock.now - 86_400_000) })
  await ask('In a chat', { chat: null })
  clock.now += 1000
  await turnsCollection.insertOne({ _id: 'cmt-1', project: P, user: A, prompt: 'from a thread', status: 'answered', files: [], comment: { threadId: 'f'.repeat(24), mode: 'ask' }, createdAt: new Date(clock.now) })
  const list = await chats.list({ projectId: P, userId: A })
  assert.deepEqual(list.chats.map(chat => [chat.kind, chat.title, chat.count]), [['comments', 'From comments', 1], ['chat', 'In a chat', 1], ['earlier', 'Earlier requests', 1]])
  assert.deepEqual((await chats.chat({ projectId: P, userId: A, chat: 'earlier' })).turns.map(turn => turn.prompt), ['Before chats'])
  // The comment turn is among the newest, so the panel's main view lists it too (R3 did).
  assert.deepEqual((await view(chats)).elsewhere.map(turn => [turn.prompt, turn.where.kind]), [['from a thread', 'comments']])
  await assert.rejects(chats.open({ projectId: P, userId: A, chat: 'comments' }), error => error.status === 409)
  assert.equal((await chats.list({ projectId: P, userId: B })).chats.length, 0)
})

test('the chats list pages 20 at a time, newest activity first', async () => {
  const { chats, ask } = setup()
  for (let i = 0; i < 25; i++) await ask('Chat ' + i, { chat: null })
  const one = await chats.list({ projectId: P, userId: A })
  assert.equal(one.chats.length, 20); assert.equal(one.more, true); assert.equal(one.chats[0].title, 'Chat 24')
  const last = one.chats.at(-1)
  const two = await chats.list({ projectId: P, userId: A, before: { at: new Date(last.lastAt), id: last.id } })
  assert.deepEqual(two.chats.map(chat => chat.title), ['Chat 4', 'Chat 3', 'Chat 2', 'Chat 1', 'Chat 0']); assert.equal(two.more, false)
})

test('the 201st chat removes the oldest finished chat, never one with a suggestion or an Undo; if none, it is allowed', async () => {
  const { chats, ask, chatStore, store, turnsCollection } = setup()
  const first = await ask('Chat 0', { chat: null }), second = await ask('Chat 1', { chat: null }), third = await ask('Chat 2', { chat: null })
  // Chat 0 holds a suggestion not yet applied, Chat 1 an applied turn that can still be undone.
  turnsCollection.rows.get(first.id).status = 'proposed'
  Object.assign(turnsCollection.rows.get(second.id), { status: 'applied', files: [{ path: 'main.tex', docId: MAIN, state: 'applied', beforeApply: 'a', afterApply: 'b' }] })
  for (let i = 3; i < 200; i++) await ask('Chat ' + i, { chat: null })
  assert.equal(await chatStore.count(P, A), 200)
  const fresh = await ask('Chat 200', { chat: null })
  assert.equal(await chatStore.count(P, A), 200)
  assert.ok(await chatStore.get(first.chat, P, A), 'the chat with a suggestion stays')
  assert.equal(turnsCollection.rows.get(first.id).status, 'proposed')
  assert.ok(await chatStore.get(second.chat, P, A), 'the chat with an Undo stays')
  assert.equal(turnsCollection.rows.get(second.id).status, 'applied')
  assert.equal(await chatStore.get(third.chat, P, A), null, 'the oldest finished chat goes')
  assert.equal(await store.countChat(P, A, third.chat), 0, 'its turns went with it')
  assert.equal((await chats.list({ projectId: P, userId: A })).chats[0].title, 'Chat 200')
  assert.ok(await chatStore.get(fresh.chat, P, A))
  // Every chat still asks for something: the new one is allowed beyond 200.
  for (const row of turnsCollection.rows.values()) row.status = 'proposed'
  const extra = await ask('Chat 201', { chat: null })
  assert.equal(await chatStore.count(P, A), 201)
  assert.ok(await chatStore.get(extra.chat, P, A))
})

test('the main view: the current chat, the queue and suggestions from elsewhere', async () => {
  const { chats, ask, turnsCollection, clock } = setup()
  const chat = (await ask('First', { chat: null })).chat
  for (let i = 0; i < 24; i++) await ask('More ' + i, { chat })
  clock.now += 1000
  await turnsCollection.insertOne({ _id: 'q-1', project: P, user: A, prompt: 'waiting', status: 'queued', queuedAt: 1, files: [], chat: 'other-chat', createdAt: new Date(clock.now) })
  await turnsCollection.insertOne({ _id: 'fix-1', project: P, user: A, prompt: 'old fix', status: 'proposed', files: [], comment: { threadId: 'f'.repeat(24), mode: 'fix' }, createdAt: new Date(clock.now - 30 * 86_400_000) })
  const current = await view(chats)
  assert.equal(current.turns.length, 20); assert.equal(current.more, true)
  assert.deepEqual(current.elsewhere.map(turn => turn.id).sort(), ['fix-1', 'q-1'])
  const older = await chats.chat({ projectId: P, userId: A, chat, before: { at: new Date(current.turns.at(-1).createdAt), id: current.turns.at(-1).id } })
  assert.equal(older.turns.length, 5); assert.equal(older.more, false); assert.equal(older.turns.at(-1).prompt, 'First')
})

test('search groups the matching requests under their chat; a renamed chat is found by its name', async () => {
  const { chats, ask } = setup({ answer: 'I added notes.' })
  const one = (await ask('Fix the intro', { chat: null })).chat
  await ask('Shorten a.b', { chat: one })
  const two = (await ask('Unrelated', { chat: null })).chat
  const renamed = await chats.rename({ projectId: P, userId: A, chat: two, title: '  Methods  ' })
  assert.equal(renamed.title, 'Methods')
  await assert.rejects(chats.rename({ projectId: P, userId: A, chat: two, title: 'x'.repeat(61) }), error => error.status === 400)
  await assert.rejects(chats.rename({ projectId: P, userId: B, chat: two, title: 'Mine now' }), error => error.status === 404)
  const found = await chats.search({ projectId: P, userId: A, q: 'a.b' })
  assert.deepEqual(found.groups.map(group => [group.chat.title, group.turns.map(turn => turn.prompt)]), [['Fix the intro', ['Shorten a.b']]])
  const byName = await chats.search({ projectId: P, userId: A, q: 'methods' })
  assert.deepEqual(byName.groups.map(group => [group.chat.title, group.turns.length]), [['Methods', 0]])
  const answers = await chats.search({ projectId: P, userId: A, q: 'NOTES' })
  assert.equal(answers.groups.reduce((sum, group) => sum + group.turns.length, 0), 3)
  assert.equal((await chats.search({ projectId: P, userId: B, q: 'notes' })).groups.length, 0)
})

test('deleting a chat waits for its running turn; it removes the records only; delete all keeps the queue', async () => {
  const { chats, ask, turnsCollection, docs, writes, clock } = setup()
  const chat = (await ask('Done one', { chat: null })).chat
  await chats.open({ projectId: P, userId: A, chat })
  clock.now += 1000
  await turnsCollection.insertOne({ _id: 'run-1', project: P, user: A, prompt: 'running', status: 'running', files: [], chat, createdAt: new Date(clock.now) })
  await assert.rejects(chats.remove({ projectId: P, userId: A, chat }), error => error.status === 409 && error.message === 'Stop this request first.')
  assert.equal((await chats.chat({ projectId: P, userId: A, chat })).turns.length, 2)
  turnsCollection.rows.get('run-1').status = 'applied'
  const before = docs.get(MAIN).text
  assert.deepEqual(await chats.remove({ projectId: P, userId: A, chat }), { removed: 2 })
  assert.equal(docs.get(MAIN).text, before); assert.equal(writes.length, 0)
  assert.equal((await view(chats)).chat, null, 'the deleted chat is no longer current')
  await assert.rejects(chats.chat({ projectId: P, userId: A, chat }), error => error.status === 404)

  await ask('a', { chat: null }); await ask('b'); await ask('c')
  clock.now += 1000
  await turnsCollection.insertOne({ _id: 'q-2', project: P, user: A, prompt: 'waiting', status: 'queued', queuedAt: 2, files: [], chat: (await view(chats)).chat.id, createdAt: new Date(clock.now) })
  assert.deepEqual(await chats.forget({ projectId: P, userId: A }), { removed: 3 })
  assert.deepEqual([...turnsCollection.rows.keys()], ['q-2'])
  assert.equal((await chats.list({ projectId: P, userId: A })).chats.length, 1, 'the chat with a waiting request stays')
})

test('pruning: Undo goes after the 20 most recently applied turns (a real prune); an Undo of a row without texts keeps the file', async () => {
  const { turns, turnsCollection } = setup()
  await turnsCollection.insertOne({ _id: 'slim-1', project: P, user: A, prompt: 'old', status: 'applied', createdAt: new Date(), files: [{ path: 'main.tex', docId: MAIN, state: 'applied', beforeApply: mainText }] })
  const listed = (await turns.list({ projectId: P, userId: A }))[0]
  assert.equal(listed.undoable, true)
  const undone = await turns.undo({ projectId: P, userId: A, turnId: 'slim-1' })
  assert.deepEqual(undone.files.map(file => [file.state, file.reason]), [['kept', reasonText.old]])
  assert.equal(reasonText.old, 'Too old to undo here; restore an earlier version in History.')
  const done = { ...turnsCollection.rows.get('slim-1'), _id: 'done-1', status: 'done', inline: true, files: [{ path: 'main.tex', docId: MAIN, state: 'applied', places: 2 }] }
  await turnsCollection.insertOne(done)
  const shown = (await turns.list({ projectId: P, userId: A })).find(turn => turn.id === 'done-1')
  assert.equal(shown.undoable, false); assert.equal(shown.files[0].review, null, 'no places on a done turn')
  await assert.rejects(turns.undo({ projectId: P, userId: A, turnId: 'done-1' }), error => error.status === 409)

  // prune itself: of 21 applied turns, the least recently applied loses its Undo texts and its places and is shown as
  // done, without Undo; the other 20 keep theirs.
  const fresh = setup()
  const file = { path: 'main.tex', docId: MAIN, state: 'applied', beforeApply: 'a', afterApply: 'b', places: 2 }
  for (let i = 0; i < 21; i++) {
    fresh.clock.now += 1000
    await fresh.turnsCollection.insertOne({ _id: 'win-' + i, project: P, user: A, prompt: 'applied ' + i, status: 'applied', inline: true, createdAt: new Date(fresh.clock.now), appliedAt: new Date(fresh.clock.now), files: [file] })
  }
  const pruned = await fresh.store.prune(P, A)
  assert.equal(pruned.slimmed, 1); assert.equal(pruned.deleted, 0)
  const slimmed = fresh.turnsCollection.rows.get('win-0')
  assert.equal(slimmed.status, 'done')
  assert.deepEqual([slimmed.files[0].beforeApply, slimmed.files[0].afterApply, slimmed.files[0].places], [undefined, undefined, undefined])
  const all = await fresh.turns.list({ projectId: P, userId: A })
  const gone = all.find(turn => turn.id === 'win-0')
  assert.equal(gone, undefined, 'the list shows the 20 newest')
  const shownDone = (await fresh.chats.chat({ projectId: P, userId: A, chat: 'earlier', before: { at: new Date(all.at(-1).createdAt), id: all.at(-1).id } })).turns
  assert.deepEqual(shownDone.map(turn => [turn.id, turn.status, turn.undoable, turn.files[0].review]), [['win-0', 'done', false, null]])
  assert.ok(all.every(turn => turn.status === 'applied' && turn.undoable && turn.files[0].review.undecided === 2))
  await assert.rejects(fresh.turns.undo({ projectId: P, userId: A, turnId: 'win-0' }), error => error.status === 409)
  assert.equal((await fresh.store.prune(P, A)).slimmed, 0, 'a second prune changes nothing')
})

test('an old suggestion applied after 20 newer applied turns keeps its Undo: the window ranks by when a turn was applied', async () => {
  const fixed = mainText.replace('Helo', 'Hello')
  const { turns, store, turnsCollection, clock, ask, docs } = setup({ result: { answer: 'Fixed the typo.', files: { 'main.tex': fixed }, bases: { 'main.tex': mainText } } })
  const old = await ask('Fix the typo', { chat: null, review: true })
  assert.equal(turnsCollection.rows.get(old.id).status, 'proposed')
  // 20 applied turns asked later (rows from before appliedAt: they rank by when they were asked).
  for (let i = 0; i < 20; i++) {
    clock.now += 1000
    await turnsCollection.insertOne({ _id: 'newer-' + i, project: P, user: A, prompt: 'newer ' + i, status: 'applied', createdAt: new Date(clock.now), files: [{ path: 'other.tex', docId: 'd'.repeat(24), state: 'applied', beforeApply: 'a', afterApply: 'b' }] })
  }
  clock.now += 1000
  const applied = await turns.apply({ projectId: P, userId: A, turnId: old.id })
  assert.equal(docs.get(MAIN).text, fixed)
  assert.equal(applied.status, 'applied'); assert.equal(applied.undoable, true, 'the turn just applied keeps its Undo')
  const row = turnsCollection.rows.get(old.id)
  assert.equal(row.files[0].afterApply, fixed); assert.equal(row.appliedAt.getTime(), clock.now)
  assert.equal(turnsCollection.rows.get('newer-0').status, 'done', 'the oldest applied one leaves the window instead')
  for (let i = 1; i < 20; i++) assert.equal(turnsCollection.rows.get('newer-' + i).status, 'applied')
  await store.prune(P, A)
  assert.equal(turnsCollection.rows.get(old.id).status, 'applied', 'and keeps it on the next prune')
  const undone = await turns.undo({ projectId: P, userId: A, turnId: old.id })
  assert.equal(undone.status, 'undone'); assert.equal(docs.get(MAIN).text, mainText)
})

test('a turn whose chat row was not written (a failed write) still has its chat: it is listed and opens', async () => {
  const { chats, ask, chatStore } = setup()
  const upsert = chatStore.upsert
  chatStore.upsert = async () => { chatStore.upsert = upsert; throw new Error('mongo down') }
  const lost = await ask('Tighten the methods', { chat: null })
  assert.equal(await chatStore.get(lost.chat, P, A), null, 'the chat row was not written')
  await ask('Another chat', { chat: null })
  const listed = await chats.list({ projectId: P, userId: A })
  assert.deepEqual(listed.chats.map(chat => [chat.title, chat.count]), [['Another chat', 1], ['Tighten the methods', 1]])
  const opened = await chats.chat({ projectId: P, userId: A, chat: lost.chat })
  assert.equal(opened.chat.title, 'Tighten the methods'); assert.deepEqual(opened.turns.map(turn => turn.id), [lost.id])
  assert.equal((await chats.open({ projectId: P, userId: A, chat: lost.chat })).chat.id, lost.chat)
})

test('delete all keeps the chat of a turn that finished while it ran', async () => {
  const { chats, ask, store, turnsCollection, clock } = setup()
  const chat = (await ask('Done one', { chat: null })).chat
  clock.now += 1000
  await turnsCollection.insertOne({ _id: 'run-2', project: P, user: A, prompt: 'running', status: 'running', files: [], chat, createdAt: new Date(clock.now) })
  // The running turn is answered between the delete and the look at what is left.
  const forget = store.forget
  store.forget = async (...args) => { const removed = await forget(...args); turnsCollection.rows.get('run-2').status = 'answered'; return removed }
  assert.deepEqual(await chats.forget({ projectId: P, userId: A }), { removed: 1 })
  assert.deepEqual([...turnsCollection.rows.keys()], ['run-2'])
  const opened = await chats.chat({ projectId: P, userId: A, chat })
  assert.deepEqual(opened.turns.map(turn => turn.id), ['run-2'])
  assert.deepEqual((await chats.list({ projectId: P, userId: A })).chats.map(item => item.id), [chat])
})

test('a tab keeps the chat it shows: the main view of a named chat, or of a new chat, whatever is current elsewhere', async () => {
  const { chats, ask } = setup()
  const x = (await ask('Chat X', { chat: null })).chat
  const y = (await ask('Chat Y', { chat: null })).chat
  assert.equal((await view(chats)).chat.id, y, 'another tab made Y current')
  const shown = await chats.current({ projectId: P, userId: A, chat: x })
  assert.equal(shown.chat.id, x); assert.deepEqual(shown.turns.map(turn => turn.prompt), ['Chat X'])
  assert.deepEqual(shown.elsewhere, [], 'Y\'s answered turn asks for nothing')
  const fresh = await chats.current({ projectId: P, userId: A, chat: null })
  assert.equal(fresh.chat, null); assert.deepEqual(fresh.turns, [])
  // A chat that is gone (or another person's) shows as a new chat.
  assert.equal((await chats.current({ projectId: P, userId: B, chat: x })).chat, null)
  assert.equal((await view(chats)).chat.id, y, 'reading does not change the current chat')
  // A follow-up sent with the chat the tab shows goes there.
  assert.equal((await ask('Follow-up', { chat: x })).chat, x)
})
