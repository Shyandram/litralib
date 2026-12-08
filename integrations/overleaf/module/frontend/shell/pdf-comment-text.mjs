// SPDX-License-Identifier: AGPL-3.0-only
// Comments on the PDF (pdf-comments.jsx): where a passage selected in the PDF sits in its source, and the PDF-point
// arithmetic for SyncTeX. SyncTeX names only the source line of a point, so the selected words are looked for from
// that line on; markup between them in the source (\emph{, ~, line breaks) is allowed. Pure, so it is unit-tested.
const WORD_EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Between two words the source may hold spaces, punctuation, braces, ~ or commands like \emph (never letters alone).
const GAP = String.raw`(?:[^\p{L}\p{N}\\]|\\[A-Za-z@]+\*?)*?`
export const SEARCH_LINES = 8
export const MAX_WORDS = 40

export function selectionWords(selected) {
  return String(selected ?? '').normalize('NFKC').replace(/[­​]/g, '')
    // A word the PDF hyphenated at a line end ("estima- tion") is one word in the source.
    .replace(/(\p{L})- (\p{L})/gu, '$1$2')
    .split(/\s+/).map(word => word.replace(WORD_EDGE, '')).filter(Boolean)
}

export function lineStart(text, line) {
  let offset = 0
  for (let index = 1; index < line; index++) {
    const next = text.indexOf('\n', offset)
    if (next < 0) return null
    offset = next + 1
  }
  return offset
}

export function lineColumn(text, offset) {
  const before = String(text).slice(0, Math.max(0, offset))
  const line = before.split('\n').length
  return { line, column: offset - (before.lastIndexOf('\n') + 1) + 1 }
}

function find(region, words, from = 0) {
  if (!words.length) return null
  const pattern = new RegExp(words.map(escape).join(GAP), 'gu')
  pattern.lastIndex = from
  const match = pattern.exec(region)
  return match ? { from: match.index, to: match.index + match[0].length } : null
}

// The range [from, to) of the selected passage in `text`, searching from 1-based `line`. Falls back to that line's
// text (without its indentation) when the words cannot be found; null when the line does not exist or is blank.
export function locateSelection(text, line, selected) {
  text = String(text ?? '')
  if (!Number.isInteger(line) || line < 1) return null
  const start = lineStart(text, line)
  if (start === null) return null
  let end = start
  for (let count = 0; count < SEARCH_LINES && end < text.length; count++) {
    const next = text.indexOf('\n', end)
    end = next < 0 ? text.length : next + 1
  }
  const region = text.slice(start, end), words = selectionWords(selected)
  // Punctuation the selection starts or ends with (a full stop, a quote mark) stays when the source has it there too.
  const trimmed = String(selected ?? '').normalize('NFKC').trim()
  const lead = trimmed.match(/^[^\p{L}\p{N}\s]+/u)?.[0] ?? '', trail = trimmed.match(/[^\p{L}\p{N}\s]+$/u)?.[0] ?? ''
  const shift = range => {
    if (!range) return null
    let from = start + range.from, to = start + range.to
    if (lead && text.slice(from - lead.length, from) === lead) from -= lead.length
    if (trail && text.startsWith(trail, to)) to += trail.length
    return { from, to, exact: true }
  }
  if (words.length && words.length <= MAX_WORDS) {
    const whole = find(region, words)
    if (whole) return shift(whole)
  }
  if (words.length >= 2) {
    const head = find(region, words.slice(0, Math.min(3, words.length - 1)))
    if (head) {
      const tail = find(region, words.slice(-Math.min(3, words.length - 1)), head.to)
      if (tail) return shift({ from: head.from, to: tail.to })
    }
  }
  const lineEnd = text.indexOf('\n', start), own = text.slice(start, lineEnd < 0 ? text.length : lineEnd)
  const indent = own.length - own.trimStart().length, body = own.trim()
  if (!body) return null
  return { from: start + indent, to: start + indent + body.length, exact: false }
}

// A point on a page (CSS pixels from the page's top-left) in PDF points, as SyncTeX takes it (v measured downward).
export function toPdfPoint(x, y, scale) {
  if (!(scale > 0)) return null
  return { h: Math.max(0, x / scale), v: Math.max(0, y / scale) }
}

// Where to pin a comment: SyncTeX's first box for the source position (v is the box's baseline).
export function pinFromBoxes(boxes) {
  const box = (Array.isArray(boxes) ? boxes : []).find(item => Number.isFinite(item?.page) && Number.isFinite(item?.v) && Number.isFinite(item?.h))
  if (!box) return null
  const height = Number.isFinite(box.height) && box.height > 0 ? box.height : 10
  return { page: box.page, top: Math.max(0, box.v - height), height }
}

// Comments within a few points of each other on a page share one pin.
export function groupPins(pins, near = 6) {
  const sorted = [...pins].sort((a, b) => a.page - b.page || a.top - b.top)
  const groups = []
  for (const pin of sorted) {
    const last = groups[groups.length - 1]
    if (last && last.page === pin.page && pin.top - last.top <= near) last.items.push(pin)
    else groups.push({ page: pin.page, top: pin.top, items: [pin] })
  }
  return groups
}

// SyncTeX names a file as LaTeX saw it: "./main.tex", or "chapters/./intro.tex" under a root folder.
export const sourcePath = file => String(file || '').replace(/^\.\//, '').replace(/\/\.\//g, '/')

// The query for Overleaf's SyncTeX routes (sync/pdf, sync/code), naming the build it asks about when known.
export function syncQuery(params, { clsiServerId, editorId, build } = {}) {
  const query = new URLSearchParams(params)
  if (clsiServerId) query.set('clsiserverid', clsiServerId)
  if (editorId) query.set('editorId', editorId)
  if (build) query.set('buildId', build)
  return query.toString()
}
