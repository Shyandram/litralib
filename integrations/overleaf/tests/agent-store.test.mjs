// Agent history's store (docs/superpowers/plans/2026-11-11-agent-history.md, Task 1): turns are kept (no expiry) and
// capped per person and project, an applied turn beyond the Undo window becomes `done` without its texts, old
// suggestions are discarded, pages and search are personal, deletion never touches a waiting or running turn, and
// chats are personal rows with a title and a last activity.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentStore, createMemoryCollection, KEEP, SETTLED } from '../module/agent/store.mjs'
import { createChatStore, chatTitle } from '../module/agent/chats.mjs'

const P = 'a'.repeat(24), Q = 'c'.repeat(24), A = 'b'.repeat(24), B = 'd'.repeat(24)
const NOW = Date.parse('2026-11-11T12:00:00Z')
function setup() {
  const clock = { now: NOW }, collection = createMemoryCollection()
  const store = createAgentStore({ collection, clock: () => clock.now })
  let n = 0
  const add = async (fields = {}) => {
    clock.now += 1
    const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
    await store.insert({ _id: id, project: P, user: A, prompt: 'Request ' + n, status: 'answered', files: [], ...fields })
    return id
  }
  return { store, collection, clock, add }
}

test('kept turns carry no expiry; the 501st removes the oldest settled one, never a running one', async () => {
  const { store, collection, add } = setup()
  const first = await add()
  assert.equal(collection.rows.get(first).expiresAt, undefined)
  for (let i = 1; i < 501; i++) await add()
  const pruned = await store.prune(P, A)
  assert.equal(pruned.deleted, 1)
  assert.equal(collection.rows.size, 500)
  assert.equal(collection.rows.has(first), false)

  const other = setup()
  const running = await other.add({ status: 'running' }), second = await other.add()
  for (let i = 2; i < 501; i++) await other.add()
  await other.store.prune(P, A)
  assert.equal(other.collection.rows.size, 500)
  assert.equal(other.collection.rows.has(running), true, 'a running turn is never removed')
  assert.equal(other.collection.rows.has(second), false)
})

test('the 500-turn cap never removes a suggestion not yet applied or an applied turn inside the Undo window', async () => {
  const { store, collection, add } = setup()
  const file = { path: 'main.tex', state: 'applied', beforeApply: 'a', afterApply: 'b' }
  const proposed = await add({ status: 'proposed', files: [{ path: 'main.tex', state: 'pending', base: 'a', agent: 'b' }] })
  const applied = await add({ status: 'applied', files: [file] })
  const oldest = await add()
  for (let i = 3; i < 502; i++) await add()
  const pruned = await store.prune(P, A)
  assert.equal(pruned.deleted, 2)
  assert.equal(collection.rows.size, 500)
  assert.equal(collection.rows.get(proposed).status, 'proposed', 'the suggestion stays')
  assert.equal(collection.rows.get(applied).status, 'applied', 'the applied turn keeps its record and its Undo')
  assert.equal(collection.rows.get(applied).files[0].afterApply, 'b')
  assert.equal(collection.rows.has(oldest), false, 'the oldest finished record goes instead')
})

test('pages are personal, newest first, 20 at a time; pseudo-chats filter by kind', async () => {
  const { store, add } = setup()
  for (let i = 0; i < 25; i++) await add({ chat: i < 10 ? 'x' : undefined })
  for (let i = 0; i < 5; i++) await add({ user: B })
  for (let i = 0; i < 3; i++) await add({ project: Q })
  await add({ comment: { threadId: 'f'.repeat(24), mode: 'ask' } })
  const one = await store.page(P, A, {})
  assert.equal(one.rows.length, 20); assert.equal(one.more, true)
  assert.ok(one.rows.every(row => row.user === A && row.project === P))
  const last = one.rows.at(-1)
  const two = await store.page(P, A, { before: { at: last.createdAt, id: last._id } })
  assert.equal(two.rows.length, 6); assert.equal(two.more, false)
  const seen = [...one.rows, ...two.rows].map(row => row._id)
  assert.equal(new Set(seen).size, 26, 'no row twice')
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i - 1] > seen[i], 'newest first')
  assert.equal((await store.page(P, A, { chat: 'comments' })).rows.length, 1)
  const earlier = await store.page(P, A, { chat: 'earlier' })
  assert.equal(earlier.rows.length, 15); assert.ok(earlier.rows.every(row => !row.chat && !row.comment))
  assert.equal((await store.page(P, A, { chat: 'x' })).rows.length, 10)
  assert.equal((await store.page(P, B, { chat: 'x' })).rows.length, 0)
})

test('an applied turn beyond the 20 newest, or beyond 50 MB of texts, becomes done without its texts', async () => {
  const { store, collection, add } = setup()
  const file = { path: 'main.tex', state: 'applied', beforeApply: 'a', afterApply: 'b', places: 2 }
  const ids = []
  for (let i = 0; i < 21; i++) ids.push(await add({ status: 'applied', inline: true, files: [file] }))
  const undoing = await add({ status: 'undoing', files: [file] })
  const pruned = await store.prune(P, A)
  assert.equal(pruned.slimmed, 1)
  const oldest = collection.rows.get(ids[0])
  assert.equal(oldest.status, 'done')
  assert.equal(oldest.files[0].beforeApply, undefined); assert.equal(oldest.files[0].afterApply, undefined)
  assert.equal(oldest.files[0].places, undefined, 'no inline-review controls on a done turn')
  assert.equal(oldest.files[0].state, 'applied')
  for (const id of ids.slice(1)) assert.equal(collection.rows.get(id).status, 'applied')
  assert.equal(collection.rows.get(ids[1]).files[0].afterApply, 'b')
  assert.equal(collection.rows.get(undoing).status, 'undoing')

  const big = setup(), text = 'x'.repeat(10 * 1024 * 1024)
  const heavy = []
  for (let i = 0; i < 3; i++) {
    big.clock.now += 1
    const id = 'heavy-' + i
    await big.collection.insertOne({ _id: id, project: P, user: A, status: 'applied', createdAt: new Date(big.clock.now), files: [{ path: 'a.tex', state: 'applied', beforeApply: text, afterApply: text }] })
    heavy.push(id)
  }
  await big.store.prune(P, A)
  assert.equal(big.collection.rows.get(heavy[0]).status, 'done', '60 MB of texts: the oldest goes')
  assert.equal(big.collection.rows.get(heavy[1]).status, 'applied')
  assert.equal(big.collection.rows.get(heavy[2]).status, 'applied')
})

test('a suggestion nobody applied within 14 days is discarded; a newer one stays', async () => {
  const { store, collection, clock, add } = setup()
  const file = { path: 'main.tex', state: 'pending', base: 'a', agent: 'b', diff: { hunks: [] } }
  clock.now = NOW - 15 * 86_400_000
  const old = await add({ status: 'proposed', files: [file] })
  clock.now = NOW - 13 * 86_400_000
  const fresh = await add({ status: 'proposed', files: [file] })
  clock.now = NOW
  assert.equal((await store.prune(P, A)).discarded, 1)
  assert.equal(collection.rows.get(old).status, 'discarded')
  assert.equal(collection.rows.get(old).files[0].base, undefined)
  assert.equal(collection.rows.get(old).files[0].diff, undefined)
  assert.equal(collection.rows.get(fresh).status, 'proposed')
  assert.equal(collection.rows.get(fresh).files[0].base, 'a')
})

test('deleting a chat waits for a running turn; delete all leaves waiting and running turns', async () => {
  const { store, collection, add } = setup()
  const running = await add({ chat: 'x', status: 'running' })
  await add({ chat: 'x' })
  assert.deepEqual(await store.removeChat(P, A, 'x'), { removed: 0, active: 1 })
  assert.equal(collection.rows.size, 2)
  await store.finish(running, 'running', 'cancelled')
  await add({ chat: 'x', status: 'queued' })
  await add({ chat: 'y' })
  assert.deepEqual(await store.removeChat(P, A, 'x'), { removed: 3, active: 0 })
  assert.deepEqual([...collection.rows.values()].map(row => row.chat), ['y'])

  const other = setup()
  for (let i = 0; i < 3; i++) await other.add()
  await other.add({ status: 'queued' }); await other.add({ status: 'running' }); await other.add({ user: B })
  // A suggestion not yet applied stays; an applied turn goes, with its Undo.
  await other.add({ status: 'proposed' }); await other.add({ status: 'applied' })
  assert.equal(await other.store.forget(P, A), 4)
  assert.deepEqual([...other.collection.rows.values()].map(row => row.status).sort(), ['answered', 'proposed', 'queued', 'running'])
  assert.ok(SETTLED.includes('proposed') && !SETTLED.includes('queued'))
})

test('search matches the request or the answer as plain text, case-insensitively, within 200 characters', async () => {
  const { store, add } = setup()
  await add({ prompt: 'see a.b' }); await add({ prompt: 'see axb' })
  await add({ prompt: 'other', answer: 'I added notes.' })
  const long = 'z'.repeat(KEEP.search)
  await add({ prompt: long })
  assert.deepEqual((await store.page(P, A, { q: 'a.b' })).rows.map(row => row.prompt), ['see a.b'])
  assert.deepEqual((await store.page(P, A, { q: '  NOTES ' })).rows.map(row => row.prompt), ['other'])
  assert.deepEqual((await store.page(P, A, { q: long + 'y'.repeat(100) })).rows.map(row => row.prompt), [long])
  assert.equal((await store.page(P, A, { q: '(' })).rows.length, 0, 'a regex character is only text')
  assert.equal((await store.page(P, B, { q: 'notes' })).rows.length, 0)
})

test('migrate stops the turns kept by R3 from expiring', async () => {
  const { store, collection } = setup()
  for (let i = 0; i < 3; i++) await collection.insertOne({ _id: 'r3-' + i, project: P, user: A, status: 'answered', createdAt: new Date(NOW), expiresAt: new Date(NOW + 1000) })
  assert.equal(await store.migrate(), 3)
  assert.ok([...collection.rows.values()].every(row => !('expiresAt' in row)))
  assert.equal(await store.migrate(), 0)
})

test('chats: a titled row per chat, newest activity first, personal, renamed, and the current chat', async () => {
  const clock = { now: NOW }, chats = createChatStore({ collection: createMemoryCollection(), current: createMemoryCollection(), clock: () => clock.now })
  assert.equal(chatTitle('  Tighten\n the   introduction  '), 'Tighten the introduction')
  const long = chatTitle('word '.repeat(30))
  assert.equal(long.length, KEEP.title); assert.ok(long.endsWith('…'))
  const ids = []
  for (let i = 0; i < 25; i++) { clock.now += 1000; const id = `chat-${String(i).padStart(2, '0')}`; ids.push(id); await chats.upsert(id, P, A, 'Request ' + i, new Date(clock.now)) }
  await chats.upsert('other', P, B, 'Theirs', new Date(clock.now))
  // A second request moves the chat up and keeps its title.
  clock.now += 1000
  await chats.upsert(ids[0], P, A, 'A later request', new Date(clock.now))
  const one = await chats.page(P, A, {})
  assert.equal(one.rows.length, 20); assert.equal(one.more, true)
  assert.equal(one.rows[0]._id, ids[0]); assert.equal(one.rows[0].title, 'Request 0')
  const last = one.rows.at(-1)
  const two = await chats.page(P, A, { before: { at: last.lastAt, id: last._id } })
  assert.equal(two.rows.length, 5); assert.equal(two.more, false)
  assert.ok([...one.rows, ...two.rows].every(row => row.user === A))
  assert.equal(await chats.count(P, A), 25)
  assert.equal((await chats.oldest(P, A, 1))[0]._id, ids[1])
  assert.equal(await chats.get(ids[3], P, B), null, 'another person never gets the chat')
  assert.equal(await chats.rename(ids[3], P, B, 'Hijack'), null)
  const renamed = await chats.rename(ids[3], P, A, 'Methods section')
  assert.equal(renamed.title, 'Methods section'); assert.equal(renamed.named, true)
  assert.deepEqual((await chats.titled(P, A, 'methods')).map(row => row._id), [ids[3]])
  assert.equal((await chats.titled(P, B, 'methods')).length, 0)
  assert.equal(await chats.current(P, A), null)
  await chats.setCurrent(P, A, ids[3])
  assert.equal(await chats.current(P, A), ids[3]); assert.equal(await chats.current(P, B), null)
  await chats.setCurrent(P, A, null)
  assert.equal(await chats.current(P, A), null)
  assert.equal(await chats.keepOnly(P, A, [ids[1], ids[2]]), 23)
  assert.deepEqual((await chats.page(P, A, {})).rows.map(row => row._id).sort(), [ids[1], ids[2]])
  assert.equal(await chats.count(P, B), 1)
})
