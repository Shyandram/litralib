// SPDX-License-Identifier: AGPL-3.0-only
// Chat memory (docs/superpowers/specs/2026-11-11-agent-history-design.md, part 3 and the chats addendum): a panel
// request carries the person's earlier settled requests of the same chat, as a transcript the library fences as
// quoted material (its `conversation` field). Bounded: 6 turns and 6,000 characters in all, newest kept first and
// printed oldest first; each request cut to 800 characters, each answer to 1,500, at most 10 files a turn. Where the
// request pointed and what it changed are named (and what of it the author reverted since); file text never is.
export const MEMORY_LIMITS = Object.freeze({ turns: 6, request: 800, answer: 1500, files: 10, total: 6000 })
const CHANGED = ['applied', 'undone', 'kept']
const cut = (text, limit) => { const value = String(text ?? '').trim(); return value.length <= limit ? value : value.slice(0, limit - 1).trimEnd() + '…' }
const lines = ([first, last]) => (last && last !== first ? `lines ${first}–${last}` : `line ${first}`)
const when = date => new Date(date).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'

// A changed file, with what the author reverted since with Keep / Revert (a place kept or undecided stays in place).
// A turn beyond the Undo window has lost its place count but not its decisions.
// A file undone (by an Undo or on its own) says so, unless every file of the turn was (the turn then says it once).
function fileText(file, each) {
  const undone = each && file.state === 'undone' ? ', then undone' : ''
  if (file.created) return `${file.path} created${undone}`
  const where = `${file.path}${Array.isArray(file.lines) ? ' ' + lines(file.lines) : ''}`
  const reverted = Object.values(file.decisions ?? {}).filter(word => word === 'reverted').length
  const places = Number.isInteger(file.places) && file.places > 0 ? file.places : null
  if (reverted && places && reverted >= places) return `${where} changed, then reverted by the author`
  const changed = `${where} changed (+${file.added ?? 0} −${file.removed ?? 0})${undone}`
  if (!reverted) return changed
  return `${changed}; the author reverted ${places ? `${reverted} of ${places} places` : `${reverted} place${reverted === 1 ? '' : 's'}`} since`
}

function turnText(row, limits) {
  const focus = row.focus?.path && Number.isInteger(row.focus.startLine) ? `, about ${row.focus.path} ${lines([row.focus.startLine, row.focus.endLine])}` : ''
  const parts = [`Earlier request (${when(row.createdAt)}${focus}):`, cut(row.prompt, limits.request), 'Your answer:', cut(row.answer, limits.answer) || '(no answer)']
  const changed = (row.files ?? []).filter(file => CHANGED.includes(file.state))
  if (changed.length) {
    const all = changed.every(file => file.state === 'undone')
    const shown = changed.slice(0, limits.files).map(file => fileText(file, !all))
    const more = changed.length > limits.files ? `; and ${changed.length - limits.files} more files` : ''
    const undone = all ? ' Undone since.' : ''
    parts.push(`Files: ${shown.join('; ')}${more}.${undone}`)
  }
  return parts.join('\n')
}

// rows: the chat's earlier settled turns, newest first. total: how many there are in all (for the closing line).
export function conversationTranscript(rows, limits = MEMORY_LIMITS, { total = rows.length } = {}) {
  const kept = []
  let length = 0
  const tail = n => (n > 0 ? `\n\n(${n} earlier request${n === 1 ? '' : 's'} not shown)` : '')
  for (const row of rows.slice(0, limits.turns)) {
    const text = turnText(row, limits)
    const after = length + (kept.length ? 2 : 0) + text.length
    // Room is kept for the closing line in case later rows do not fit.
    if (after + tail(total - kept.length - 1).length > limits.total) break
    kept.push(text); length = after
  }
  if (!kept.length) return { text: '', turns: 0 }
  return { text: kept.reverse().join('\n\n') + tail(total - kept.length), turns: kept.length }
}
