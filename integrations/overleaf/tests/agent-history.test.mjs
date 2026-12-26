// The History note (Agent history, Task 8): .litralib/history.md, a bounded digest of the paper's recent versions
// (who, when, which files, Agent or not, labels) and of what changed in three windows (the last day, the week, the
// month), for questions about earlier versions. Names only, never an email.
import test from 'node:test'
import assert from 'node:assert/strict'
import { pickDiffs, renderDiff, historyNote, HISTORY_LIMITS, ORIGIN_MARK } from '../module/agent/history.mjs'

const now = Date.parse('2026-11-11T12:00:00Z'), H = 3_600_000, D = 24 * H
const version = (fromV, toV, ago, pathnames, extra = {}) => ({ fromV, toV, pathnames, meta: { users: ['u1'], start_ts: now - ago - 60_000, end_ts: now - ago, ...extra } })
const versions = [
  version(40, 41, 2 * H, ['main.tex']),
  version(30, 32, 3 * D, ['intro.tex'], { origin: { kind: 'litralib-agent' } }),
  version(28, 30, 3 * D + H, ['intro.tex', 'main.tex']),
  version(20, 22, 20 * D, ['refs.bib']),
  version(10, 12, 40 * D, ['old.tex']),
]

test('pickDiffs: one diff per file and window, from the first version to the last in it; nothing older than 30 days', () => {
  const picks = pickDiffs(versions, { now }, HISTORY_LIMITS)
  assert.deepEqual(picks, [
    { window: 0, pathname: 'main.tex', from: 40, to: 41 },
    { window: 1, pathname: 'intro.tex', from: 28, to: 32 },
    { window: 1, pathname: 'main.tex', from: 28, to: 32 },
    { window: 2, pathname: 'refs.bib', from: 20, to: 22 },
  ])
  const preferred = pickDiffs(versions, { now, prefer: ['main.tex'] }, HISTORY_LIMITS).filter(pick => pick.window === 1)
  assert.deepEqual(preferred.map(pick => pick.pathname), ['main.tex', 'intro.tex'], 'the file the request is about first')
  const many = Array.from({ length: 30 }, (_, index) => version(index * 2, index * 2 + 1, H * (index % 3 ? 1 : 30), Array.from({ length: 5 }, (__, k) => `f${index}-${k}.tex`)))
  const capped = pickDiffs(many, { now }, HISTORY_LIMITS)
  assert.ok(capped.length <= HISTORY_LIMITS.diffs, String(capped.length))
  for (const window of [0, 1, 2]) assert.ok(capped.filter(pick => pick.window === window).length <= HISTORY_LIMITS.files)
})

test('renderDiff: changed lines with one line around them, cut with a note', () => {
  const parts = [{ u: 'one\ntwo\n' }, { d: 'Helo' }, { i: 'Hello' }, { u: ' world.\nthree\nfour\nfive' }]
  assert.equal(renderDiff(parts, HISTORY_LIMITS), '  two\n- Helo world.\n+ Hello world.\n  three')
  const long = renderDiff([{ i: Array.from({ length: 400 }, (_, index) => 'added line ' + index).join('\n') }], HISTORY_LIMITS)
  assert.ok(long.length <= HISTORY_LIMITS.fileChars, String(long.length))
  assert.ok(long.endsWith('(more changes not shown)'))
  assert.equal(renderDiff({ binary: true }, HISTORY_LIMITS), '(not a text file)')
})

test('historyNote: a line per version with names and the Agent mark, labels, then the windows; never an email', () => {
  const names = new Map([['u1', 'Ana Li']])
  const labels = [{ id: 'l', comment: 'Sent to Bo', version: 41, user_id: 'u1', created_at: new Date(now - H).toISOString() }]
  const diffs = [
    { window: 0, pathname: 'main.tex', parts: [{ u: 'a\n' }, { i: 'b\n' }, { u: 'c' }] },
    { window: 1, pathname: 'intro.tex', parts: [{ d: 'x' }, { i: 'y' }] },
  ]
  const withEmail = [{ ...versions[0], meta: { ...versions[0].meta, users: [{ id: 'u9', email: 'ana@example.com', first_name: 'Ana' }, null] } }, ...versions.slice(1)]
  const note = historyNote({ versions: withEmail, labels, names, diffs, now }, HISTORY_LIMITS)
  assert.match(note, /^# Project history/)
  assert.match(note, /\n- 2026-11-08 12:00 UTC · Ana Li \(via Agent\) · intro\.tex\n/)
  assert.match(note, /\n- 2026-11-11 10:00 UTC · A collaborator, Overleaf · main\.tex · label "Sent to Bo"\n/)
  assert.doesNotMatch(note, /example\.com|@/)
  assert.doesNotMatch(note, /old\.tex/, 'older than 30 days')
  assert.match(note, /## Last 24 hours\n\n### main\.tex\n  a\n\+ b\n  c/)
  assert.match(note, /## 1–7 days ago\n\n### intro\.tex\n- x\n\+ y/)
  assert.equal(ORIGIN_MARK['litralib-agent-undo'], 'Agent change undone')
})

test('historyNote budgets: 80 versions, 1,500 characters a file, 9,000 a window, 40,000 in all', () => {
  const many = Array.from({ length: 200 }, (_, index) => version(index, index + 1, index * 60_000, ['main.tex']))
  const big = text => [{ i: Array.from({ length: 200 }, (_, index) => text + ' ' + index + ' ' + 'z'.repeat(20)).join('\n') }]
  const diffs = Array.from({ length: 30 }, (_, index) => ({ window: index % 3, pathname: `f${index}.tex`, parts: big('line') }))
  const note = historyNote({ versions: many, labels: [], names: new Map(), diffs, now }, HISTORY_LIMITS)
  assert.ok(note.length <= HISTORY_LIMITS.total, String(note.length))
  assert.ok((note.match(/^- 2026/gm) ?? []).length <= HISTORY_LIMITS.versions)
  for (const section of note.split(/^## /m).slice(1)) assert.ok(section.length <= HISTORY_LIMITS.windowChars + 40, String(section.length))
  for (const file of note.split(/^### /m).slice(1)) assert.ok(file.length <= HISTORY_LIMITS.fileChars + 80, String(file.length))
})

// --- The turns (Task 8, test cases 4 to 6) ---
import { createAgentTurns } from '../module/agent/turns.mjs'
import { createAgentStore, createMemoryCollection } from '../module/agent/store.mjs'
import { AGENT_LIMITS } from '../module/agent/payload.mjs'

const P = 'a'.repeat(24), U = 'b'.repeat(24), ACCOUNT = '11111111-2222-4333-8444-555555555555'
const MAIN = 'c'.repeat(24), INTRO = 'd'.repeat(24), T = '7'.repeat(24)
const mainText = '\\documentclass{article}\n\\begin{document}\n\\input{intro}\nHelo world.\n\\end{document}'
const R4 = ['input-v2', 'request-id', 'virtual-files', 'comment-modes', 'history-notes']
const HISTORY_LINE = 'For questions about earlier versions, read .litralib/history.md (read-only).'

function setup({ features = R4, readHistory } = {}) {
  const docs = new Map([[MAIN, { path: 'main.tex', text: mainText, version: 5 }], [INTRO, { path: 'intro.tex', text: 'Intro.', version: 2 }]])
  const started = [], asked = []
  const notes = {
    ranges: [{ id: MAIN, ranges: { comments: [{ id: T, op: { t: T, p: mainText.indexOf('Helo world.'), c: 'Helo world.' } }] } }],
    threads: { [T]: { messages: [{ user: { first_name: 'Ada' }, content: '@Agent is it?' }] } },
  }
  const library = {
    usage: async () => ({ allowed: true, features, writer: { permissions: {} } }),
    start: async (accountId, input) => { started.push(input); return { id: 'job-' + started.length, status: 'queued' } },
    status: async (_, id) => ({ id, status: 'running' }), cancel: async () => ({}),
  }
  const store = createAgentStore({ collection: createMemoryCollection() })
  const turns = createAgentTurns({
    store, library, clock: () => now, schedule: () => {},
    readSources: async () => ({ documents: [...docs].map(([id, doc]) => ({ id, ...doc })), rootDocumentId: MAIN, limited: [] }),
    readDocument: async (_, id) => (docs.has(id) ? { text: docs.get(id).text, version: docs.get(id).version } : null),
    writeDocument: async () => 'ok', createDocument: async () => null, deleteDocument: async () => {}, canWrite: async () => true,
    readComments: async () => notes, postAgentReply: async () => 'posted', personName: async () => 'Ada Writer',
    readHistory: async (projectId, options) => { asked.push([projectId, options]); return readHistory ? readHistory() : { versions: [version(40, 41, 2 * H, ['main.tex'], { origin: { kind: 'litralib-agent' } })], labels: [], names: new Map([['u1', 'Ana Li']]), diffs: [{ window: 0, pathname: 'main.tex', parts: [{ d: 'Helo' }, { i: 'Hello' }] }] } },
  })
  const ask = (prompt, extra = {}) => turns.enqueue({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt, ...extra })
  const stop = async () => { for (const turn of await turns.list({ projectId: P, userId: U })) await store.finish(turn.id, turn.status, 'cancelled') }
  return { turns, docs, started, asked, ask, stop }
}

test('a panel request gets .litralib/history.md and the line naming it; the request\'s files are preferred', async () => {
  const env = setup()
  await env.ask('Tighten intro.tex, please.', { focus: { path: 'main.tex', line: 4, text: 'Helo world.', source: 'editor' } })
  const input = env.started[0]
  assert.match(input.files['.litralib/history.md'], /^# Project history/)
  assert.match(input.files['.litralib/history.md'], /Ana Li \(via Agent\) · main\.tex/)
  assert.ok(input.context.includes(HISTORY_LINE), input.context)
  assert.deepEqual(env.asked, [[P, { prefer: ['main.tex', 'intro.tex'] }]])
  const [listed] = await env.turns.list({ projectId: P, userId: U })
  assert.equal(listed.history, 'sent')
})

test('History that cannot be read: the request still goes, without the note, and the turn says so', async () => {
  for (const readHistory of [async () => null, async () => { throw Error('project-history down') }]) {
    const env = setup({ readHistory })
    await env.ask('What changed yesterday?')
    assert.equal(env.started.length, 1)
    assert.equal(env.started[0].files['.litralib/history.md'], undefined)
    assert.ok(!env.started[0].context.includes(HISTORY_LINE))
    assert.equal((await env.turns.list({ projectId: P, userId: U }))[0].history, 'failed')
  }
})

test('a comment turn and an older library read no History; the note keeps room only when it goes', async () => {
  const env = setup()
  await env.ask('is it?', { comment: { threadId: T, mode: 'ask' } })
  assert.equal(env.asked.length, 0); assert.equal(env.started[0].files['.litralib/history.md'], undefined)
  assert.equal((await env.turns.list({ projectId: P, userId: U }))[0].history, null)
  const old = setup({ features: ['input-v2', 'request-id', 'virtual-files', 'comment-modes'] })
  await old.ask('What changed yesterday?')
  assert.equal(old.asked.length, 0); assert.equal(old.started[0].files['.litralib/history.md'], undefined)

  // 1,068,000 characters of sources: room enough beside the R3 notes (1,080,000), not beside History too (1,040,000).
  const big = (target, many = false) => {
    for (const [n, size] of [[1, 399_000], [2, 399_000], [3, 270_000]]) target.docs.set(String(n).repeat(24), { path: `big${n}.tex`, text: 'x'.repeat(size), version: 1 })
    return target
  }
  const huge = { versions: Array.from({ length: 80 }, (_, index) => version(index, index + 1, index * 60_000, ['main.tex'])), labels: [], names: new Map(), diffs: Array.from({ length: 24 }, (_, index) => ({ window: index % 3, pathname: `f${index}.tex`, parts: [{ i: 'y'.repeat(3000) }] })) }
  const panel = big(setup({ readHistory: async () => huge }))
  await panel.ask('Tighten this.')
  const files = panel.started[0].files
  assert.deepEqual(Object.keys(files).filter(path => path.startsWith('big')).sort(), ['big1.tex', 'big2.tex'])
  const total = Object.values(files).reduce((sum, text) => sum + text.length, 0)
  assert.ok(total <= AGENT_LIMITS.totalChars - 60_000, String(total))
  assert.ok(Object.keys(files).length <= AGENT_LIMITS.files)
  const comment = big(setup())
  await comment.ask('is it?', { comment: { threadId: T, mode: 'ask' } })
  assert.deepEqual(Object.keys(comment.started[0].files).filter(path => path.startsWith('big')).sort(), ['big1.tex', 'big2.tex', 'big3.tex'], 'what R3 sent')
})
