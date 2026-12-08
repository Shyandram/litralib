// The Agent panel's chats wording (Agent history, Task 4): each turn's status line, including a turn whose Undo is
// gone; when a chat was last used; a chat row's line; and what a done turn shows of the Agent's explanation.
import test from 'node:test'
import assert from 'node:assert/strict'
import { statusLine, chatWhen, chatMeta, chatName, whereLine, DELETE_CHAT, DELETE_ALL, UNDO_GONE, READ_ONLY } from '../module/frontend/agent-history-text.mjs'
import { turnExplanation } from '../module/frontend/agent-edits.mjs'

const turn = (status, extra = {}) => ({ status, files: [], waiting: null, error: '', ...extra })
const applied = n => Array.from({ length: n }, (_, index) => ({ path: index + '.tex', state: 'applied' }))

test('status lines, one per status', () => {
  assert.equal(statusLine(turn('queued')), 'Waiting')
  assert.equal(statusLine(turn('queued', { waiting: 'busy' })), 'Waiting for your other Agent request to finish')
  assert.equal(statusLine(turn('starting')), 'Starting…')
  assert.equal(statusLine(turn('running')), 'Working on it…')
  assert.equal(statusLine(turn('applying')), 'Saving changes…')
  assert.equal(statusLine(turn('undoing')), 'Undoing…')
  assert.equal(statusLine(turn('applied', { files: applied(1) })), 'Changed 1 file')
  assert.equal(statusLine(turn('applied', { files: applied(2) })), 'Changed 2 files')
  assert.equal(statusLine(turn('done', { files: applied(1) })), 'Changed 1 file · Undo is no longer available here')
  assert.equal(statusLine(turn('done', { files: applied(3) })), 'Changed 3 files · Undo is no longer available here')
  assert.equal(statusLine(turn('undone')), 'Undone')
  assert.equal(statusLine(turn('proposed')), 'Suggested change, not applied yet')
  assert.equal(statusLine(turn('discarded')), 'Discarded')
  assert.equal(statusLine(turn('answered')), '')
  assert.equal(statusLine(turn('answered', { files: [{ state: 'skipped' }] })), 'No files changed')
  assert.equal(statusLine(turn('failed', { error: 'It broke.' })), 'It broke.')
  assert.equal(statusLine(turn('cancelled')), 'Stopped')
})

test('when a chat was last used: today, yesterday, or the date', () => {
  const now = new Date('2026-11-11T15:00:00Z'), utc = { timeZone: 'UTC' }
  assert.equal(chatWhen('2026-11-11T14:03:00Z', now, utc), 'Today 14:03')
  assert.equal(chatWhen('2026-11-10T09:10:00Z', now, utc), 'Yesterday 09:10')
  assert.equal(chatWhen('2026-11-04T10:00:00Z', now, utc), '4 Nov 2026')
  assert.equal(chatWhen(null, now, utc), '')
})

test('a chat row: its name and its last request with the count', () => {
  const now = new Date('2026-11-11T15:00:00Z'), utc = { timeZone: 'UTC' }
  assert.equal(chatMeta({ lastAt: '2026-11-11T14:03:00Z', count: 1 }, now, utc), 'Today 14:03 · 1 request')
  assert.equal(chatMeta({ lastAt: '2026-11-04T10:00:00Z', count: 3 }, now, utc), '4 Nov 2026 · 3 requests')
  assert.equal(chatName({ kind: 'chat', title: 'Fix the intro' }), 'Fix the intro')
  assert.equal(chatName({ kind: 'earlier', title: 'x' }), 'Earlier requests')
  assert.equal(chatName({ kind: 'comments' }), 'From comments')
  assert.equal(chatName({ kind: 'chat', title: '' }), 'Untitled chat')
  assert.equal(chatName(null), 'New chat')
  assert.equal(whereLine({ kind: 'chat', title: 'Methods' }), 'In another chat: Methods')
  assert.equal(whereLine({ kind: 'chat', title: '' }), 'In another chat')
  assert.equal(whereLine({ kind: 'earlier' }), 'In Earlier requests')
  assert.equal(whereLine({ kind: 'comments' }), '')
  assert.equal(whereLine(undefined), '')
})

test('the confirmations and notes say what happens to the project', () => {
  assert.equal(DELETE_CHAT, 'Delete this chat? Its changes stay in your paper; Undo for them goes.')
  assert.equal(DELETE_ALL, "Delete all your Agent requests in this paper? Their records go, and Undo for their changes goes too. Your paper's text is not changed. Waiting requests and suggestions you have not applied stay.")
  assert.equal(UNDO_GONE, 'To reverse this now, restore an earlier version in History.')
  assert.deepEqual(Object.keys(READ_ONLY).sort(), ['comments', 'earlier'])
})

test('a done turn still shows the Agent\'s explanation of what it changed', () => {
  assert.deepEqual(turnExplanation(turn('done', { files: applied(1), answer: 'Fixed the typo: it was wrong.' })), { given: true, text: 'Fixed the typo: it was wrong.' })
  assert.deepEqual(turnExplanation(turn('done', { files: applied(1), answer: 'Done.' })), { given: false, text: '' })
})

test('what a turn says it remembered, and what a new chat says about memory', async () => {
  const { memoryLine, MEMORY_COPY } = await import('../module/frontend/agent-history-text.mjs')
  assert.equal(memoryLine(0), '')
  assert.equal(memoryLine(undefined), '')
  assert.equal(memoryLine(1), 'Remembered 1 earlier request')
  assert.equal(memoryLine(3), 'Remembered 3 earlier requests')
  assert.equal(MEMORY_COPY, 'The Agent remembers the earlier requests in this chat.')
})

test('a turn whose History could not be read says so; one that read it says nothing', async () => {
  const { historyLine } = await import('../module/frontend/agent-history-text.mjs')
  assert.equal(historyLine('failed'), 'History could not be read for this request.')
  assert.equal(historyLine('sent'), '')
  assert.equal(historyLine(null), '')
})

// The panel itself is JSX (checked in a browser by agent-history-native.mjs); here, that its inline delete
// confirmation is built to take focus, be announced, and cancel on Escape back to the button that opened it.
test('the inline delete confirmation takes focus, is announced, and Escape cancels it back to its button', async () => {
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../module/frontend/shell/agent-panel.jsx', import.meta.url), 'utf8')
  const start = source.indexOf('function Confirm(')
  assert.ok(start > 0, 'a Confirm component')
  const confirm = source.slice(start, source.indexOf('\n}\n', start))
  assert.match(confirm, /role="alertdialog"/)
  assert.match(confirm, /aria-describedby=\{/)
  assert.match(confirm, /tabIndex=\{-1\}/)
  assert.match(confirm, /\.focus\(\)/, 'it moves focus to itself')
  assert.match(confirm, /event\.key === 'Escape'[^\n]*onCancel\(\)/, 'Escape cancels')
  assert.match(source, /data-opener=\{chat\.id\}/); assert.match(source, /data-opener="all"/)
  assert.match(source, /querySelector\(`\[data-opener=/, 'focus goes back to the button that opened it')
})
