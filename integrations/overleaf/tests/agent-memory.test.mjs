// Chat memory (Agent history, Task 7): the earlier settled requests of the same chat go to the Agent as a bounded
// transcript (6 turns, 6,000 characters; request 800, answer 1,500; 10 files a turn), oldest first, with where each
// request pointed and what it changed; nothing else of the paper's text.
import test from 'node:test'
import assert from 'node:assert/strict'
import { conversationTranscript, MEMORY_LIMITS } from '../module/agent/memory.mjs'
import { changedLines } from '../module/agent/merge.mjs'

const at = iso => new Date(iso)

test('the changed lines of an edit, on the Agent\'s side', () => {
  assert.deepEqual(changedLines('a\nb\nc\nd', 'a\nB\nC\nd'), [2, 3])
  assert.deepEqual(changedLines('a\nb', 'a\nb\nc\nd'), [3, 4])
  assert.deepEqual(changedLines('a\nb\nc', 'a\nc'), [2, 2])
  assert.equal(changedLines('same', 'same'), null)
})

test('two earlier requests, printed oldest first, exactly', () => {
  const rows = [
    { status: 'undone', prompt: 'Add a notes file', answer: 'Added notes.md.', createdAt: at('2026-11-11T14:05:00Z'), focus: null, files: [{ path: 'notes.md', created: true, state: 'undone', added: 3, removed: 0, lines: [1, 3] }] },
    { status: 'applied', prompt: 'Tighten this', answer: 'Shortened two sentences.', createdAt: at('2026-11-11T14:03:00Z'), focus: { path: 'main.tex', startLine: 10, endLine: 14 }, files: [{ path: 'main.tex', state: 'applied', added: 3, removed: 1, lines: [12, 18] }, { path: 'refs.bib', state: 'skipped', reason: 'bib-added' }] },
  ]
  const { text, turns } = conversationTranscript(rows)
  assert.equal(turns, 2)
  assert.equal(text, [
    'Earlier request (2026-11-11 14:03 UTC, about main.tex lines 10–14):',
    'Tighten this',
    'Your answer:',
    'Shortened two sentences.',
    'Files: main.tex lines 12–18 changed (+3 −1).',
    '',
    'Earlier request (2026-11-11 14:05 UTC):',
    'Add a notes file',
    'Your answer:',
    'Added notes.md.',
    'Files: notes.md created. Undone since.',
  ].join('\n'))
})

test('places the author reverted with Keep / Revert are named as reverted, not as changes in place', () => {
  const row = { status: 'applied', prompt: 'Polish', answer: 'Polished.', createdAt: at('2026-11-11T14:03:00Z'), files: [
    { path: 'a.tex', state: 'applied', added: 2, removed: 2, lines: [3, 4], places: 2, decisions: { 0: 'reverted', 1: 'reverted' } },
    { path: 'b.tex', state: 'applied', added: 3, removed: 1, lines: [7, 9], places: 3, decisions: { 0: 'reverted', 2: 'kept' } },
    { path: 'c.tex', state: 'applied', added: 1, removed: 1, lines: [2, 2], places: 1, decisions: { 0: 'kept' } },
    // Keep all after one Revert: the rest was kept, the reverted place stays reverted.
    { path: 'd.tex', state: 'applied', added: 1, removed: 1, lines: [5, 5], places: 2, kept: true, decisions: { 0: 'reverted' } },
  ] }
  // A turn beyond the Undo window has lost its place count, not its decisions.
  const done = { status: 'done', prompt: 'Older', answer: 'Done.', createdAt: at('2026-11-11T14:01:00Z'), files: [{ path: 'e.tex', state: 'applied', added: 1, removed: 1, lines: [1, 1], decisions: { 0: 'reverted' } }] }
  const { text } = conversationTranscript([row, done])
  assert.ok(text.includes('Files: e.tex line 1 changed (+1 −1); the author reverted 1 place since.'), text)
  assert.ok(text.includes('Files: a.tex lines 3–4 changed, then reverted by the author; b.tex lines 7–9 changed (+3 −1); the author reverted 1 of 3 places since; c.tex line 2 changed (+1 −1); d.tex line 5 changed (+1 −1); the author reverted 1 of 2 places since.'), text)
})

test('a file undone on its own, or kept by an Undo, is named per file; only a turn undone in full says so', () => {
  // The author reverted the new file from the panel: main.tex is still in place.
  const partly = { status: 'applied', prompt: 'Add notes', answer: 'Added.', createdAt: at('2026-11-11T14:03:00Z'), files: [
    { path: 'main.tex', state: 'applied', added: 1, removed: 1, lines: [2, 2] },
    { path: 'notes.md', created: true, state: 'undone', added: 3, removed: 0, lines: [1, 3] },
  ] }
  // Undo left a file the author had edited since in place.
  const kept = { status: 'undone', prompt: 'Polish', answer: 'Polished.', createdAt: at('2026-11-11T14:05:00Z'), files: [
    { path: 'a.tex', state: 'undone', added: 2, removed: 2, lines: [3, 4] },
    { path: 'b.tex', state: 'kept', reason: 'edited', added: 1, removed: 1, lines: [7, 7] },
  ] }
  const { text } = conversationTranscript([kept, partly])
  assert.ok(text.includes('Files: main.tex line 2 changed (+1 −1); notes.md created, then undone.'), text)
  assert.ok(text.includes('Files: a.tex lines 3–4 changed (+2 −2), then undone; b.tex line 7 changed (+1 −1).'), text)
  assert.ok(!text.includes('Undone since'), text)
})

test('within 6 turns and 6,000 characters, the newest kept; long texts cut; nothing for no rows', () => {
  const rows = Array.from({ length: 7 }, (_, index) => ({ status: 'answered', prompt: 'Request ' + index + ' ' + 'p'.repeat(900), answer: 'A'.repeat(2000), createdAt: at(`2026-11-11T1${index}:00:00Z`), files: [] })).reverse()
  const { text, turns } = conversationTranscript(rows, MEMORY_LIMITS, { total: 9 })
  assert.ok(turns <= 6 && turns >= 1, String(turns))
  assert.ok(text.length <= MEMORY_LIMITS.total, String(text.length))
  assert.ok(text.includes('Request 6 '), 'the newest one is in it')
  assert.ok(!text.includes('p'.repeat(800)), 'a request is cut to 800 characters')
  assert.ok(!text.includes('A'.repeat(1501)), 'an answer is cut to 1,500 characters')
  assert.match(text, new RegExp(`\\(${9 - turns} earlier requests? not shown\\)$`))
  assert.deepEqual(conversationTranscript([]), { text: '', turns: 0 })
  const many = conversationTranscript([{ status: 'applied', prompt: 'x', answer: 'y', createdAt: at('2026-11-11T10:00:00Z'), files: Array.from({ length: 14 }, (_, index) => ({ path: `f${index}.tex`, state: 'applied', added: 1, removed: 1, lines: [1, 1] })) }])
  assert.match(many.text, /f9\.tex line 1 changed \(\+1 −1\); and 4 more files\./)
})

// --- The store and the turns (Task 7, test cases 3 to 7) ---
import { createAgentTurns } from '../module/agent/turns.mjs'
import { createAgentStore, createMemoryCollection } from '../module/agent/store.mjs'
import { createChatStore } from '../module/agent/chats.mjs'
import { EXPLAIN_REQUEST } from '../module/agent/payload.mjs'

const P = 'a'.repeat(24), A = 'b'.repeat(24), B = 'e'.repeat(24), ACCOUNT = '11111111-2222-4333-8444-555555555555'
const MAIN = 'c'.repeat(24), T = '7'.repeat(24), mainText = 'Line one.\nHelo world.\nLine three.'
const X = '11111111-1111-4111-8111-111111111111', Y = '22222222-2222-4222-8222-222222222222'
const ALL = ['input-v2', 'request-id', 'comment-modes', 'conversation', 'explain-changes']

test('transcriptRows: only the asker\'s settled panel turns of that chat, before the given time, newest first', async () => {
  const collection = createMemoryCollection(), store = createAgentStore({ collection })
  const base = Date.parse('2026-11-11T12:00:00Z')
  const row = (id, extra, minutes) => collection.insertOne({ _id: id, project: P, user: A, prompt: id, status: 'answered', files: [], createdAt: new Date(base + minutes * 60_000), ...extra })
  await row('x1', { chat: X }, 1); await row('x2', { chat: X, status: 'applied' }, 2); await row('x3', { chat: X, status: 'undone' }, 3); await row('x4', { chat: X, status: 'done' }, 4)
  await row('y1', { chat: Y }, 5); await row('cm', { comment: { threadId: T, mode: 'ask' } }, 6); await row('fail', { chat: X, status: 'failed' }, 7)
  await row('run', { chat: X, status: 'running' }, 8); await row('theirs', { chat: X, user: B }, 9); await row('later', { chat: X }, 20)
  const rows = await store.transcriptRows(P, A, { chat: X, before: new Date(base + 10 * 60_000) })
  assert.deepEqual(rows.map(item => item._id), ['x4', 'x3', 'x2', 'x1'])
  assert.equal(await store.countTranscript(P, A, { chat: X, before: new Date(base + 10 * 60_000) }), 4)
  assert.deepEqual((await store.transcriptRows(P, A, { chat: X, before: new Date(base + 10 * 60_000), limit: 2 })).map(item => item._id), ['x4', 'x3'])
})

function setup({ features = ALL } = {}) {
  const clock = { now: Date.parse('2026-11-11T12:00:00Z') }
  const docs = new Map([[MAIN, { path: 'main.tex', text: mainText, version: 3 }]]), started = []
  const store = createAgentStore({ collection: createMemoryCollection(), clock: () => clock.now })
  const reads = { transcript: 0 }
  const transcriptRows = store.transcriptRows
  store.transcriptRows = (...args) => { reads.transcript++; return transcriptRows(...args) }
  const chats = createChatStore({ collection: createMemoryCollection(), current: createMemoryCollection(), clock: () => clock.now })
  const notes = {
    ranges: [{ id: MAIN, ranges: { comments: [{ id: T, op: { t: T, p: mainText.indexOf('Helo world.'), c: 'Helo world.' } }] } }],
    threads: { [T]: { messages: [{ user: { first_name: 'Ada' }, content: '@Agent is it?' }] } },
  }
  const library = {
    usage: async () => ({ allowed: true, features }),
    start: async (accountId, input) => { started.push(input); return { id: 'job-' + started.length, status: 'queued' } },
    status: async (_, id) => ({ id, status: 'completed', result: { answer: 'Answer to ' + started[Number(String(id).slice(4)) - 1].request.split('\n')[0], files: {}, bases: {} } }),
    cancel: async () => ({}),
  }
  const turns = createAgentTurns({
    store, chats, library, clock: () => clock.now, schedule: () => {},
    readSources: async () => ({ documents: [...docs].map(([id, doc]) => ({ id, ...doc })), rootDocumentId: MAIN, limited: [] }),
    readDocument: async (_, id) => (docs.has(id) ? { text: docs.get(id).text, version: docs.get(id).version } : null),
    writeDocument: async () => 'ok', createDocument: async () => null, deleteDocument: async () => {}, canWrite: async () => true,
    readComments: async () => notes, postAgentReply: async () => 'posted', personName: async () => 'Ada Writer',
  })
  const enqueue = (prompt, extra = {}) => { clock.now += 60_000; return turns.enqueue({ projectId: P, projectName: 'Paper', userId: A, accountId: ACCOUNT, prompt, ...extra }) }
  const ask = async (prompt, extra) => { const turn = await enqueue(prompt, extra); await turns.advance(turn.id); return turn }
  return { turns, store, started, reads, enqueue, ask }
}

test('a follow-up in the same chat carries the earlier request and its answer, and says it remembered one', async () => {
  const { turns, started, ask } = setup()
  const first = await ask('Fix the marker', { chat: null })
  assert.equal(started[0].conversation, undefined, 'a new chat remembers nothing')
  assert.ok(!started[0].request.includes(EXPLAIN_REQUEST), 'the library asks for the explanation itself')
  const second = await ask('Make that shorter', { chat: first.chat })
  assert.match(started[1].conversation, /^Earlier request \(2026-11-11 12:01 UTC\):\nFix the marker\nYour answer:\nAnswer to Fix the marker$/)
  const [listed] = await turns.list({ projectId: P, userId: A })
  assert.equal(listed.id, second.id); assert.equal(listed.memory, 1)
  const fresh = await ask('Something else', { chat: null })
  assert.equal(started[2].conversation, undefined, 'a turn in a new chat has no conversation')
  assert.equal((await turns.list({ projectId: P, userId: A })).find(turn => turn.id === fresh.id).memory, 0)
})

test('a request queued behind another of the same chat remembers it once it starts', async () => {
  const { turns, started, enqueue } = setup()
  const first = await enqueue('Fix the marker', { chat: null })
  const second = await enqueue('Make that shorter', { chat: first.chat })
  assert.equal(started.length, 1, 'the second waits')
  await turns.advance(first.id)
  assert.equal(started.length, 2, 'it starts once the first is done')
  assert.match(started[1].conversation, /Answer to Fix the marker/)
  assert.equal((await turns.list({ projectId: P, userId: A })).find(turn => turn.id === second.id).memory, 1)
})

test('a comment Ask never carries a conversation or reads one; an older library gets neither the field nor its line', async () => {
  const env = setup()
  const first = await env.ask('Fix the marker', { chat: null })
  const reads = env.reads.transcript
  await env.ask('is it?', { comment: { threadId: T, mode: 'ask' }, chat: first.chat })
  assert.equal(env.started.at(-1).mode, 'ask'); assert.equal(env.started.at(-1).conversation, undefined)
  assert.equal(env.reads.transcript, reads, 'a comment turn reads no transcript')

  const old = setup({ features: ['input-v2', 'request-id'] })
  const turn = await old.ask('Fix the marker', { chat: null })
  await old.ask('Make that shorter', { chat: turn.chat })
  assert.equal(old.started[1].conversation, undefined)
  assert.ok(old.started[1].request.endsWith(EXPLAIN_REQUEST), 'Writer still asks for the explanation')
  assert.equal(old.reads.transcript, 0)
})
