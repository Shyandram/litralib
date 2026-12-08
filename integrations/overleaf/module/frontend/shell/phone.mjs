// SPDX-License-Identifier: AGPL-3.0-only
// Writer on phones (docs/superpowers/specs/2026-11-11-writer-on-phones-design.md): the arithmetic behind the key bar,
// the keyboard-aware window, the PDF tap bar, pinch zoom, "this section" for the Agent and the Comments sheet. Pure and
// imported by nothing that needs a browser, so it is unit-tested.

// The key bar above the phone keyboard: the LaTeX keys the keyboard's first page lacks.
export const PHONE_KEYS = ['\\', '{', '}', '$', '_', '^', '&', '%', '~']
const PAIRS = { '{': '}', $: '$' }
// _ and ^ bring their braces: _{} / ^{} with the cursor inside, or around a selection.
const SCRIPTS = { _: '_{', '^': '^{' }

// What typing `key` does to the main selection [from, to) of `doc`, as a CodeMirror change and the new selection:
// { and $ insert a pair (cursor inside) or wrap a selection (which stays selected); } steps over a } right after the
// cursor; anything else replaces the selection. null for a key the bar does not have.
export function keyChange(key, { from, to, doc }) {
  if (!PHONE_KEYS.includes(key)) return null
  const text = String(doc ?? '')
  const script = SCRIPTS[key]
  if (script) return { changes: { from, to, insert: script + text.slice(from, to) + '}' }, selection: { anchor: from + 2, head: to + 2 } }
  const close = PAIRS[key]
  if (close && to > from) {
    return { changes: { from, to, insert: key + text.slice(from, to) + close }, selection: { anchor: from + 1, head: to + 1 } }
  }
  if (close) return { changes: { from, to, insert: key + close }, selection: { anchor: from + 1, head: from + 1 } }
  if (key === '}' && from === to && text[from] === '}') return { changes: null, selection: { anchor: from + 1, head: from + 1 } }
  return { changes: { from, to, insert: key }, selection: { anchor: from + 1, head: from + 1 } }
}

// Next slot on the key bar: just past the next }, ], ) or $ on the line of `pos` that no backslash escapes; with none,
// the end of the line (so at the end already, `pos` itself). Never moves to another line.
export function nextSlot(doc, pos) {
  const text = String(doc ?? '')
  let end = text.indexOf('\n', pos)
  if (end === -1) end = text.length
  for (let index = pos; index < end; index++) {
    if (!'}])$'.includes(text[index])) continue
    let slashes = 0
    for (let back = index - 1; back >= 0 && text[back] === '\\'; back--) slashes++
    if (slashes % 2 === 0) return index + 1
  }
  return end
}

// The on-screen keyboard from the visual viewport (iOS keeps the layout height and shrinks only the visual viewport).
// keyboard: the layout height hidden below the visual viewport (less than KEYBOARD_MIN is the URL bar, not a keyboard);
// top: the part scrolled away above it. The window then spans top .. layoutHeight - keyboard, which ends at the visible
// bottom (offsetTop + height). On Android with interactive-widget=resizes-content the layout shrinks as well, nothing
// is hidden and open stays false: typing is known from focus instead. A pinch-zoomed page (scale away from 1) shrinks
// the visual viewport as well, so nothing is measured then: no keyboard, nothing scrolled away.
export const KEYBOARD_MIN = 120
export const zoomed = scale => Math.abs((Number.isFinite(scale) ? scale : 1) - 1) > 0.01
export function phoneViewport({ layoutHeight, height, offsetTop, scale = 1 } = {}) {
  if (![layoutHeight, height, offsetTop].every(Number.isFinite) || zoomed(scale)) return { keyboard: 0, top: 0, open: false }
  const raw = layoutHeight - height - offsetTop
  const keyboard = raw >= KEYBOARD_MIN ? Math.round(raw) : 0
  return { keyboard, top: Math.max(0, Math.round(offsetTop)), open: keyboard > 0 }
}

// The phone window fitted to what is visible, from where its own box really is (boxTop .. boxBottom, the window's
// parent in layout-viewport coordinates) and not from the reported layout height: iOS browsers disagree on that height
// (some report the shrunk one while the keyboard is up, and a box sized in vh is taller than the screen while the
// browser's bars show). top: how far to move the window down; cut: how much of the box lies below the visible bottom.
export function windowFit({ boxTop, boxBottom, height, offsetTop, scale = 1 } = {}) {
  if (![boxTop, boxBottom, height, offsetTop].every(Number.isFinite) || zoomed(scale)) return { top: 0, cut: 0 }
  return { top: Math.max(0, Math.round(offsetTop - boxTop)), cut: Math.max(0, Math.round(boxBottom - (offsetTop + height))) }
}

// Android (interactive-widget=resizes-content): the keyboard shrinks the layout itself, seen against the tallest layout
// height at this width (tallest). A rotation changes the width, so the baseline starts again from the height then; but
// while a text field has focus the keyboard may still be up and that height is the shrunk one. So a keyboard that was
// up stays up (pending) until a measurement shows it went: no text field focused, or the layout grew by a keyboard.
// previous: the last result (null at first); up: the keyboard shrinks the layout.
export function layoutKeyboard(previous, { width, height, textFocused = false }) {
  if (!previous || previous.width !== width) {
    const pending = Boolean(previous?.up && textFocused)
    return { width, tallest: height, pending, up: pending }
  }
  let { tallest, pending } = previous
  if (pending && (!textFocused || height - tallest >= KEYBOARD_MIN)) pending = false
  tallest = Math.max(tallest, height)
  return { width, tallest, pending, up: pending || tallest - height >= KEYBOARD_MIN }
}

// A pointer from down to up on the PDF: 'line' opens the tap bar for the tapped line, 'close' closes it, 'ignore'
// leaves everything alone (a mouse, a second finger, a swipe, a long press, a selection, a link or a comment pin).
export const TAP_SLOP = 10, TAP_MS = 500
export function tapIntent({ pointerType, start, end, pointers = 1, collapsed = true, target } = {}) {
  if (pointerType !== 'touch' && pointerType !== 'pen') return 'ignore'
  if (pointers > 1) return 'ignore'
  if (!start || !end || Math.hypot(end.x - start.x, end.y - start.y) > TAP_SLOP) return 'ignore'
  if (end.t - start.t > TAP_MS) return 'ignore'
  if (!collapsed) return 'ignore'
  if (target === 'link' || target === 'pin') return 'ignore'
  return target === 'text' ? 'line' : 'close'
}

// The pointers of one gesture on the PDF, from the first down to the last up or cancel: up(id) gives that pointer's
// start and the most pointers the gesture ever had, so a quick two-finger tap is not a tap at its last finger either.
export function pointerGesture() {
  const down = new Map()
  let most = 0
  const settle = () => { if (!down.size) most = 0 }
  return {
    down(id, start) { down.set(id, start); most = Math.max(most, down.size) },
    cancel(id) { down.delete(id); settle() },
    up(id) {
      const start = down.get(id), pointers = most
      down.delete(id); settle()
      return start ? { start, pointers } : null
    },
  }
}

// Two fingers moved from `previous` to `next` px apart: the Ctrl+wheel step that zooms the PDF by the same factor in
// Overleaf's use-mouse-wheel-zoom (factor 1 + |deltaY| / 20, at most 1.2 a step; negative deltaY zooms in). Steps
// under 4% wait for more movement.
export function pinchStep(previous, next) {
  const f = next / previous
  if (!Number.isFinite(f) || f <= 0 || Math.abs(f - 1) < 0.04) return null
  const mag = Math.min(f >= 1 ? f : 1 / f, 1.2)
  return { deltaY: (f >= 1 ? -1 : 1) * Math.round((mag - 1) * 2000) / 100 }
}

// "This section" for the Agent: the section around `offset`. A heading starts a line (after optional spaces) with
// \part, \chapter, \section, \subsection or \subsubsection, an optional *, an optional [short title] and {; a line
// commented out with % never counts. The section runs to the next heading of the same or a higher level, \end{document}
// or the end of the text, at most SECTION_MAX characters (cut: true). Lines are 1-based; endLine is the line of to - 1.
export const SECTION_MAX = 20000
const LEVELS = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4 }
const HEADING = /^([ \t]*)\\(part|chapter|section|subsection|subsubsection)\*?(?:\[[^\]\n]*\])?\{/gm
const END = /^[ \t]*\\end\{document\}/gm
const lineOf = (text, offset) => text.slice(0, Math.max(0, offset)).split('\n').length

function braced(text, open) {
  let depth = 0
  for (let index = open; index < text.length; index++) {
    const char = text[index]
    if (char === '\\') { index++; continue }
    if (char === '{') depth++
    else if (char === '}' && --depth === 0) return text.slice(open + 1, index)
  }
  return text.slice(open + 1)
}

export function sectionAround(text, offset) {
  text = String(text ?? '')
  const headings = [...text.matchAll(HEADING)].map(match => ({ at: match.index + match[1].length, level: LEVELS[match[2]], brace: match.index + match[0].length - 1 }))
  const start = headings.filter(heading => heading.at <= offset).at(-1)
  if (!start) return null
  const next = headings.find(heading => heading.at > start.at && heading.level <= start.level)
  END.lastIndex = 0
  const end = [...text.matchAll(END)].map(match => match.index + match[0].indexOf('\\')).find(at => at > start.at)
  let to = Math.min(next?.at ?? text.length, end ?? text.length), cut = false
  if (to - start.at > SECTION_MAX) { to = start.at + SECTION_MAX; cut = true }
  const whole = braced(text, start.brace).replace(/\s+/g, ' ').trim()
  const title = whole.length > 80 ? whole.slice(0, 79) + '…' : whole
  return { from: start.at, to, title, line: lineOf(text, start.at), endLine: lineOf(text, Math.max(start.at, to - 1)), cut }
}

// The Comments sheet: every open thread (not resolved, with a message) that has a range in a document, the current
// document first, then by path and position. `ranges` is GET /project/:id/ranges.
const squash = text => String(text ?? '').replace(/\s+/g, ' ').trim()
export const authorName = user => [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.email || 'Someone'
export function sheetThreads(threads, ranges, { currentDocId = null, pathOf = () => '' } = {}) {
  const items = [], seen = new Set()
  for (const doc of Array.isArray(ranges) ? ranges : []) {
    for (const comment of doc?.ranges?.comments || []) {
      const threadId = comment?.op?.t, thread = threadId ? threads?.[threadId] : null
      if (!thread || thread.resolved || !thread.messages?.length || seen.has(threadId)) continue
      seen.add(threadId)
      const quote = squash(comment.op.c)
      items.push({
        threadId, docId: doc.id, path: pathOf(doc.id) || '', offset: comment.op.p ?? 0,
        authorId: thread.messages[0]?.user?.id ?? thread.messages[0]?.user_id ?? null,
        quote: quote.length > 160 ? quote.slice(0, 159) + '…' : quote,
        messages: thread.messages.map(message => ({ id: message.id, author: authorName(message.user), content: String(message.content ?? '') })),
        current: doc.id === currentDocId,
      })
    }
  }
  return items.sort((a, b) => Number(b.current) - Number(a.current) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || a.offset - b.offset)
}

// Resolve in the sheet, as in Overleaf's review panel (review-panel-message.tsx): anyone who may resolve all comments,
// or the thread's author (its first message's) who may resolve their own.
export const canResolve = (permissions, item, userId) =>
  Boolean(permissions?.resolveAllComments || (permissions?.resolveOwnComments && userId && item?.authorId === userId))

// Show in text from the sheet: the sheet closes, the Write pane shows (the sheet opens over Library, Files and Agent
// too, where opening the file alone shows nothing), then the editor goes to the commented text without the review panel.
// showPane is phone-pane.mjs showPhonePane.
export function showInText(item, { close, showPane, bridge }) {
  close()
  showPane('editor')
  bridge?.reveal({ docId: item.docId, offset: item.offset }, { panel: false })
}

// A request to open the Comments sheet (litralib:comments-sheet, Overleaf's review tab) as { compose, threads, key }.
// An open sheet is never remounted (that would drop what is typed in it): it gains the new comment box and the threads
// asked for, and stays the same object when nothing changes.
export function sheetRequest(current, detail, key) {
  const compose = Boolean(detail?.compose), threads = Array.isArray(detail?.threads) ? detail.threads : []
  if (!current) return { compose, threads, key }
  const added = threads.filter(id => !current.threads.includes(id))
  if (!added.length && (current.compose || !compose)) return current
  return { ...current, compose: current.compose || compose, threads: [...current.threads, ...added] }
}

// Closing the sheet by its backdrop or Escape: 'ask' first when a reply or a new comment has text (closing discards
// it), else 'close'. drafts: the text of every box in the sheet.
export const sheetDismiss = drafts => (Array.isArray(drafts) && drafts.some(text => String(text ?? '').trim() !== '') ? 'ask' : 'close')

// The Comments sheet is a modal dialog. A key pressed in it: 'dismiss' (Escape: close the sheet, sheetDismiss),
// 'choices' (Escape inside the @Agent choices: close only them), 'trap' (Tab: keep focus inside, trapFocus) or null.
// Phones: a tap in the Files pane that opens a place in the text (an Outline section, a file, a search result) shows
// Write, where that place now is (docs/superpowers/specs/2026-11-17-phone-jumps-design.md). A file row's menu or rename
// field, a folder and a section's fold arrow stay in Files. `target` is the tapped element (anything with closest()).
const FILE_ROW = 'li[role="treeitem"]:not([aria-expanded]) .entity'
export function landsInWrite(target) {
  if (!target || typeof target.closest !== 'function') return false
  if (target.closest('.outline-item-link') || target.closest('.matched-file-hit')) return true
  return Boolean(target.closest(FILE_ROW) && !target.closest('button, input'))
}

export function sheetKey({ key, inChoices = false }) {
  if (key === 'Escape') return inChoices ? 'choices' : 'dismiss'
  return key === 'Tab' ? 'trap' : null
}
// Tab in the sheet with `count` focusable elements, the focused one at `index` (-1: the sheet itself or outside it):
// the index to focus instead, -1 to stay on the sheet (nothing to focus), or null when the browser's own next element
// is inside the sheet already.
export function trapFocus(count, index, shift) {
  if (count <= 0) return -1
  if (index < 0) return shift ? count - 1 : 0
  if (shift && index === 0) return count - 1
  if (!shift && index === count - 1) return 0
  return null
}
