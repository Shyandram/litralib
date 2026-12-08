// SPDX-License-Identifier: AGPL-3.0-only
// The Agent panel's wording for turns and chats (docs/superpowers/specs/2026-11-11-agent-history-design.md, Addendum:
// chats). Pure and without imports, so it is unit-tested; the panel sets all of it as text.

// One line under a turn: where it is, or what it did.
export function statusLine(turn) {
  if (turn.status === 'queued') return turn.waiting === 'busy' ? 'Waiting for your other Agent request to finish' : 'Waiting'
  if (turn.status === 'starting') return 'Starting…'
  if (turn.status === 'running') return 'Working on it…'
  if (turn.status === 'applying') return 'Saving changes…'
  if (turn.status === 'undoing') return 'Undoing…'
  const changed = (turn.files ?? []).filter(file => file.state === 'applied').length
  const files = `Changed ${changed} file${changed === 1 ? '' : 's'}`
  if (turn.status === 'applied') return files
  // Beyond the Undo window: the change stays, its Undo is gone (UNDO_GONE says what to do instead).
  if (turn.status === 'done') return files + ' · Undo is no longer available here'
  if (turn.status === 'undone') return 'Undone'
  if (turn.status === 'proposed') return 'Suggested change, not applied yet'
  if (turn.status === 'discarded') return 'Discarded'
  if (turn.status === 'answered') return turn.files?.length ? 'No files changed' : ''
  return turn.error || 'Stopped'
}

// When a chat was last used: "Today 14:03", "Yesterday 09:10" or "4 Nov 2026" (timeZone: tests use UTC).
export function chatWhen(iso, now = new Date(), { timeZone } = {}) {
  if (!iso) return ''
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const day = date => new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
  if (day(at) === day(now)) return 'Today ' + clock
  if (day(at) === day(new Date(now.getTime() - 86_400_000))) return 'Yesterday ' + clock
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(at)
}
export const chatMeta = (chat, now, options) => [chatWhen(chat.lastAt, now, options), `${chat.count} request${chat.count === 1 ? '' : 's'}`].filter(Boolean).join(' · ')

const PSEUDO = { earlier: 'Earlier requests', comments: 'From comments' }
export function chatName(chat) {
  if (!chat) return 'New chat'
  return PSEUDO[chat.kind] ?? (chat.title || 'Untitled chat')
}
// A turn shown in the current chat that belongs elsewhere (a comment turn says so in its own line).
export function whereLine(where) {
  if (where?.kind === 'chat') return where.title ? `In another chat: ${where.title}` : 'In another chat'
  if (where?.kind === 'earlier') return 'In Earlier requests'
  return ''
}

export const DELETE_CHAT = 'Delete this chat? Its changes stay in your paper; Undo for them goes.'
export const DELETE_ALL = "Delete all your Agent requests in this paper? Their records go, and Undo for their changes goes too. Your paper's text is not changed. Waiting requests and suggestions you have not applied stay."
export const UNDO_GONE = 'To reverse this now, restore an earlier version in History.'
// What a pseudo-chat is, shown instead of the composer (they cannot be continued).
export const READ_ONLY = Object.freeze({
  earlier: 'Requests from before chats. They cannot be continued; start a new chat instead.',
  comments: 'Requests made with @Agent in comment threads. Reply in the thread to ask again.',
})
export const NEW_CHAT_COPY = 'A new chat. Earlier chats stay under Chats.'
// Chat memory (R4b): a turn that carried earlier requests of its chat says how many; a new chat says it will.
export const memoryLine = turns => (Number.isInteger(turns) && turns > 0 ? `Remembered ${turns} earlier request${turns === 1 ? '' : 's'}` : '')
export const MEMORY_COPY = 'The Agent remembers the earlier requests in this chat.'
// The History note (R4b): only its failure is worth a line.
export const historyLine = state => (state === 'failed' ? 'History could not be read for this request.' : '')
