// SPDX-License-Identifier: AGPL-3.0-only
// Moving a section from the Outline (writer-feel Release 7). The Outline panel (shell/sidebar-dock.jsx) asks with a
// window event "litralib:move-section" { fromLine, beforeLine } (a drop: before that heading, null = the end) or
// { fromLine, direction: -1 | 1 } (Move up / Move down past the neighbouring section of the same level). This file's
// editor applies the move as ONE transaction (one Undo; the normal document path sends it to everyone) and answers with
// "litralib:move-section-result" { message, moved, line, title }. A read-only editor never moves anything; a section
// that holds an open Agent review place is refused (keep or revert those first). The request names the heading's title:
// if the Outline is a moment behind the text (it follows after a short pause), the move is refused rather than applied
// to whatever heading is on that line now. Comment threads wholly inside the section travel with it: like Overleaf's
// cut and paste, each thread's op is submitted again at its new place once the document has taken the move.
import { isolateHistory } from '@codemirror/commands'
import { ViewPlugin, type EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import { moveSection, sectionsIn } from './move-section.mjs'
import { reviewRanges } from './agent-review-extension'

const MESSAGES: Record<string, string> = {
  BLOCKED: 'This section has Agent changes waiting. Keep or revert them first, then move it.',
  UNBALANCED: 'This section shares lines with an environment (\\begin…\\end) that would break. Move it in the text instead.',
  INTO_ITSELF: 'A section cannot move into itself.',
  NOT_A_SECTION: 'That heading cannot be moved here.',
}

function answer(message: string, moved = false, extra: Record<string, unknown> = {}) {
  window.dispatchEvent(new CustomEvent('litralib:move-section-result', { detail: { message, moved, ...extra } }))
}

// The Outline's title (formatted by Overleaf) against the heading's plain title: letters and digits only.
const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
function sameHeading(outlineTitle: string | undefined, title: string) {
  if (outlineTitle == null) return true
  const a = letters(outlineTitle), b = letters(title)
  return !a || !b || a === b || a.includes(b) || b.includes(a)
}

type Comment = { id: string; op: { c: string; p: number } }
type Container = {
  ranges?: { comments: Comment[] }
  submitOp: (op: unknown) => void
  on: (name: string, listener: () => void) => void
  off: (name: string) => void
  isHistoryOT?: () => boolean
}
const EVENT = 'ranges:dirty.litralib-move-section'
// Comment threads wholly inside [from, to): resubmitted at block + offset once the move is in the range tracker.
function carryComments(container: Container | undefined, from: number, to: number) {
  if (!container?.ranges || container.isHistoryOT?.()) return null
  // Copied now: the range tracker rewrites these objects in place as the move goes in (the deleted text detaches them).
  const comments = container.ranges.comments
    .filter(comment => comment.op.c.length && from <= comment.op.p && comment.op.p + comment.op.c.length <= to)
    .map(comment => ({ id: comment.id, text: comment.op.c, offset: comment.op.p - from }))
  if (!comments.length) return null
  return (start: number) => {
    let done = false
    const submit = () => {
      if (done) return
      done = true; container.off(EVENT)
      window.setTimeout(() => {
        // A collaborator's edit in the meantime can make one no longer match: that thread stays detached, as on paste.
        for (const comment of comments) try { container.submitOp({ c: comment.text, p: start + comment.offset, t: comment.id }) } catch {}
      })
    }
    container.on(EVENT, submit)
    window.setTimeout(() => { if (!done) { done = true; container.off(EVENT) } }, 5000)
  }
}

// beforeLine for Move up / Move down: past the neighbouring section of the same level, never across a boundary.
function neighbour(text: string, fromLine: number, direction: number): { beforeLine: number | null } | { message: string } {
  const sections = sectionsIn(text)
  const source = sections.find(section => section.line === fromLine)
  if (!source) return { message: MESSAGES.NOT_A_SECTION }
  if (direction < 0) {
    const previous = sections.find(section => section.level === source.level && section.end === source.offset)
    return previous ? { beforeLine: previous.line } : { message: `"${source.title}" is already first here.` }
  }
  const next = sections.find(section => section.level === source.level && section.offset === source.end)
  if (!next) return { message: `"${source.title}" is already last here.` }
  const after = sections.find(section => section.level === source.level && section.offset === next.end)
  return { beforeLine: after ? after.line : null }
}

function move(view: EditorView, container: Container | undefined, detail: { fromLine?: number; beforeLine?: number | null; direction?: number; title?: string }) {
  if (view.state.readOnly || typeof detail?.fromLine !== 'number') return
  const text = view.state.doc.toString()
  const heading = sectionsIn(text).find(section => section.line === detail.fromLine)
  if (heading && !sameHeading(detail.title, heading.title)) { answer('The Outline is catching up with the text. Try again.'); return }
  let beforeLine = detail.beforeLine ?? null
  if (detail.direction) {
    const found = neighbour(text, detail.fromLine, detail.direction)
    if ('message' in found) { answer(found.message); return }
    beforeLine = found.beforeLine
  }
  const result = moveSection(text, detail.fromLine, beforeLine, { blocked: reviewRanges(view.state) })
  if ('error' in result && result.error) {
    answer(result.error === 'NO_CHANGE' ? 'The section is already there.' : MESSAGES[result.error] || 'That section cannot be moved.')
    return
  }
  const title = heading?.title || 'Section'
  const source = heading!
  const carry = carryComments(container, source.offset, source.end)
  // Listen before the move goes in: the document fires ranges:dirty while it takes the change.
  carry?.(result.at)
  view.dispatch({
    changes: result.changes,
    annotations: isolateHistory.of('full'),
    userEvent: 'move.section',
    selection: { anchor: result.at },
    scrollIntoView: true,
  })
  answer(`Moved "${title}". Ctrl+Z in the text puts it back.`, true, { line: view.state.doc.lineAt(result.at).number, title: detail.title ?? title })
}

export function moveSections(options: Record<string, any> = {}): Extension {
  const container = options.currentDoc?.currentDoc as Container | undefined
  return ViewPlugin.define(view => {
    const listener = (event: Event) => move(view, container, (event as CustomEvent).detail)
    window.addEventListener('litralib:move-section', listener)
    return { destroy: () => window.removeEventListener('litralib:move-section', listener) }
  })
}
