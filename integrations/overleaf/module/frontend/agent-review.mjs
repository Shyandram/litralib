// SPDX-License-Identifier: AGPL-3.0-only
// Agent changes shown inline (docs/superpowers/specs/2026-11-11-agent-inline-review-design.md). Pure, shared by Writer's
// server (agent/turns.mjs: counting places, Undo of the undecided ones, the places the editor asks for) and the editor
// (agent-review-extension.ts: finding a place again, word marks, Revert), so both number the places the same way.
// A place is one run of changed lines between the file as it was right before the Agent's write and as it was written
// (both kept on the turn for Undo); places are numbered in file order.
import { matchLines } from '../agent/merge.mjs'

export const REVIEW_LIMITS = { places: 200, foldLines: 40 }
// Previous / Next place in the editor: CodeMirror's key name and how the bar's titles say it. Function keys, which type
// no character on any layout (Option+[ and Option+] type brackets on German, Swiss, Nordic and French Mac layouts), and
// free in Writer's editor (Overleaf folds with F2, CodeMirror finds with F3 and steps through diagnostics with F8).
// Said once the last place of a file is decided (the bar then goes).
export const ALL_REVIEWED = 'All changes in this file reviewed.'
// The place to move to from position `from`: the next one after it (wrapping to the first) or, direction -1, the one
// before it (wrapping to the last); null without places.
export function stepPlace(marks, direction, from) {
  const sorted = [...(marks ?? [])].sort((a, b) => a.from - b.from)
  if (!sorted.length) return null
  return direction > 0 ? sorted.find(mark => mark.from > from) ?? sorted[0] : [...sorted].reverse().find(mark => mark.from < from) ?? sorted.at(-1)
}

export const REVIEW_KEYS = { next: { key: 'F7', label: 'F7' }, previous: { key: 'Shift-F7', label: 'Shift+F7' } }
const CONTEXT = 2

// [{ index, beforeLine, afterLine, removed, added }]: 0-based line numbers where the run starts in each text. A file
// too different to compare within the budget is one place (all of it removed, all of it added).
export function reviewPlaces(before, after, { budget = 10_000_000 } = {}) {
  if (before === after) return []
  const o = before.split('\n'), a = after.split('\n'), pairs = matchLines(o, a, budget)
  if (!pairs) return [{ index: 0, beforeLine: 0, afterLine: 0, removed: o, added: a }]
  const places = []
  let i = 0, j = 0
  for (const [x, y] of [...pairs, [o.length, a.length]]) {
    if (i < x || j < y) places.push({ index: places.length, beforeLine: i, afterLine: j, removed: o.slice(i, x), added: a.slice(j, y) })
    i = x + 1; j = y + 1
  }
  return places
}

// file: { decisions: { [index]: 'kept' | 'reverted' }, kept: true (Keep all) }
const undecided = (file, index) => !file?.kept && !file?.decisions?.[index]
const decision = (file, index) => (file?.kept ? 'kept' : file?.decisions?.[index] ?? null)

// The written text with some places' old lines put back: `restore(place)` says which.
function rebuild(after, places, restore) {
  const a = after.split('\n'), out = []
  let j = 0
  const at = []
  for (const place of places) {
    out.push(...a.slice(j, place.afterLine))
    at[place.index] = out.length
    out.push(...(restore(place) ? place.removed : place.added))
    j = place.afterLine + place.added.length
  }
  out.push(...a.slice(j))
  return { lines: out, at }
}

// What Undo (Revert all) aims for on a marked turn: every undecided place back as it was; kept places and places the
// author already reverted in the editor stay as written, so the reverse merge takes the file's current text there.
export function revertTarget(before, after, file = {}, places = reviewPlaces(before, after)) {
  return rebuild(after, places, place => undecided(file, place.index)).lines.join('\n')
}

// The undecided places with where each is expected in the file now (line) and up to two lines of context above and
// below, taken from the text as it should be after the decisions so far (reverted places hold their old lines).
// With `current` (the document's text as Writer has it now), line is where the place is in that text: its expected
// line mapped through the lines both texts share (so lines the author added or removed elsewhere are counted), or null
// when its added lines (for a removal: the two lines around it, still next to each other) are not there as they were.
export function undecidedPlaces(before, after, file = {}, places = reviewPlaces(before, after), current = undefined, { budget = 10_000_000 } = {}) {
  const open = places.filter(place => undecided(file, place.index))
  if (!open.length) return []
  const { lines, at } = rebuild(after, places, place => decision(file, place.index) === 'reverted')
  const now = typeof current === 'string' ? lineMap(lines, current.split('\n'), budget) : undefined
  return open.map(place => {
    const line = at[place.index], end = line + place.added.length
    return { index: place.index, line: now === undefined ? line : mapLine(now, line, place.added.length, lines.length), removed: place.removed, added: place.added, above: lines.slice(Math.max(0, line - CONTEXT), line), below: lines.slice(end, end + CONTEXT) }
  })
}
// expected line -> current line, for the lines both share (null: too different to compare).
function lineMap(lines, current, budget) {
  const pairs = matchLines(lines, current, budget)
  return pairs ? { to: new Map(pairs), length: current.length } : null
}
function mapLine(now, line, n, total) {
  if (!now) return null
  if (n) {
    const at = now.to.get(line)
    if (at === undefined) return null
    for (let i = 1; i < n; i++) if (now.to.get(line + i) !== at + i) return null
    return at
  }
  // A removal goes between the line before it and the line after it (the start or end of the file counts as one).
  const up = line === 0 ? -1 : now.to.get(line - 1), down = line === total ? now.length : now.to.get(line)
  return up !== undefined && down !== undefined && down === up + 1 ? down : null
}

// Removed text longer than the limit is shown folded behind "Show N removed lines".
export function foldRemoved(lines, limit = REVIEW_LIMITS.foldLines) {
  return lines.length > limit ? { lines: [], folded: lines.length } : { lines, folded: 0 }
}

// Words for comparing two similar lines: runs of letters and digits, single CJK characters, runs of spaces, and each
// other character (so `\cite`, `_` and `{` stand apart).
const TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+|\s+|[^\p{L}\p{N}\s]/gu
const SIMILAR = 0.5
// The parts of two lines that differ, as [from, to) offsets in each, or null when the lines are not similar (less than
// half of their non-space text in common): then each is marked whole.
export function wordSpans(oldLine, newLine) {
  if (oldLine === newLine) return { removed: [], added: [] }
  const x = oldLine.match(TOKEN) ?? [], y = newLine.match(TOKEN) ?? []
  const pairs = matchLines(x, y, 1_000_000)
  if (!pairs) return null
  const solid = text => text.replace(/\s+/g, '').length
  const common = pairs.reduce((sum, [i]) => sum + solid(x[i]), 0), total = solid(oldLine) + solid(newLine)
  if (!total || (2 * common) / total < SIMILAR) return null
  const spans = (tokens, matched) => {
    const out = []
    let at = 0
    tokens.forEach((token, index) => {
      if (!matched.has(index)) { const last = out.at(-1); if (last && last[1] === at) last[1] += token.length; else out.push([at, at + token.length]) }
      at += token.length
    })
    return out
  }
  return { removed: spans(x, new Set(pairs.map(([i]) => i))), added: spans(y, new Set(pairs.map(([, j]) => j))) }
}

// Word marks for a place: its removed and added lines paired in order; null marks a line whole.
export function placeSpans(place) {
  const removed = place.removed.map(() => null), added = place.added.map(() => null)
  for (let i = 0; i < Math.min(removed.length, added.length); i++) {
    const spans = wordSpans(place.removed[i], place.added[i])
    if (spans) { removed[i] = spans.removed; added[i] = spans.added }
  }
  return { removed, added }
}

// Where an undecided place is in `text` now: its added lines exactly, with at least one side of its context matching
// (a side shorter than two lines is the start or end of the file). A place that only removed lines has no text of its
// own, so every side of context must match. exact: `text` is the one Writer mapped place.line in (undecidedPlaces with
// current), so only that line counts. Otherwise the best match counts only if it is the only one: copies that match
// as well (two identical figures) are ambiguous. null: not found (line null: Writer did not find it), treated as kept;
// a Revert is never made at an ambiguous place.
// { from, to } spans the added lines (without the last newline); for a removal from = to is where the old lines go
// back, and tail says that is after the file's last line.
export function locatePlace(text, place, { exact = false } = {}) {
  if (place.line === null) return null
  const lines = text.split('\n'), starts = []
  for (let k = 0, at = 0; k < lines.length; k++) { starts.push(at); at += lines[k].length + 1 }
  const n = place.added.length, above = place.above ?? [], below = place.below ?? []
  const run = (k, want) => want.every((line, index) => lines[k + index] === line)
  const aboveOk = k => k - above.length >= 0 && run(k - above.length, above) && (above.length >= CONTEXT || k === above.length)
  const belowOk = k => run(k + n, below) && (below.length >= CONTEXT || k + n + below.length === lines.length)
  let best = null
  for (let k = exact ? place.line : 0; exact ? k === place.line : k + n <= lines.length; k++) {
    if (k < 0 || k + n > lines.length || (n && !run(k, place.added))) continue
    const up = aboveOk(k), down = belowOk(k)
    if (n ? !(up || down) : !(up && down)) continue
    const score = (up ? 1 : 0) + (down ? 1 : 0)
    if (!best || score > best.score) best = { k, score, tied: false }
    else if (score === best.score) best.tied = true
  }
  if (best?.tied) return null
  if (!best) return null
  const { k } = best
  if (!n) return k === lines.length ? { from: text.length, to: text.length, tail: true } : { from: starts[k], to: starts[k], tail: false }
  return { from: starts[k], to: starts[k + n - 1] + lines[k + n - 1].length, tail: false }
}

// Revert one place as an edit of `text`: mark { from, to, tail } is where the place is now, `removed` its old lines and
// `hasAdded` whether the Agent wrote lines there. Old lines from the end of the file go back right after the line that
// was before them (text typed later on that line or after it stays after them).
export function revertChange(text, { from, to, tail = false, removed, hasAdded }) {
  if (hasAdded && removed.length) return { from, to, insert: removed.join('\n') }
  if (hasAdded) {
    if (to < text.length) return { from, to: to + 1, insert: '' }
    if (from > 0) return { from: from - 1, to, insert: '' }
    return { from, to, insert: '' }
  }
  if (!tail) return { from, to: from, insert: removed.join('\n') + '\n' }
  const end = text.indexOf('\n', from), at = end < 0 ? text.length : end
  return { from: at, to: at, insert: '\n' + removed.join('\n') }
}

// The marks through one edit of the text. change: { remote (someone else's edit), touches(from, to), mapPos(pos, assoc) }
// as CodeMirror's ChangeSet has them (assoc -1 stays before text inserted at pos, 1 goes after it). Text typed exactly
// at either edge of a place (Enter at the end of its last line and a new paragraph) stays out of it, so a Revert
// never removes it; text typed inside it belongs to it. Someone else's change touching a place (a collaborator, the
// person's other tab, a later Agent turn) lets go of its marks here without deciding anything (released keys): a
// Revert must not overwrite their text, and the place is found again, or not, on the next load.
export function followMarks(marks, { remote, touches, mapPos }) {
  const out = [], released = []
  for (const mark of marks) {
    if (remote && touches(mark.from, mark.to)) { released.push(mark.key); continue }
    const empty = mark.from === mark.to
    // Old lines go back at the place's own position: text typed there later stays after them.
    const from = mapPos(mark.from, empty ? -1 : 1), to = empty ? from : Math.max(from, mapPos(mark.to, -1))
    out.push(from === mark.from && to === mark.to ? mark : { ...mark, from, to })
  }
  return { marks: out, released }
}

// What the editor does with the undecided places it loaded (places as the server sends them): each one is marked where
// it is found in `text` (one already followed stays as it is); one not found once this editor has the Agent's write
// (`version` reached the place's, or on the first load when versions cannot be read) is kept, as gone; one not found
// before that waits (pending). Places in `decided` were decided here and are skipped; a place this editor let go of
// (`released`, followMarks) is marked again if found and otherwise left undecided.
export const placeKey = place => place.turn + ':' + place.file + ':' + place.place
export function sortPlaces(places, { text, version = null, first = false, decided = new Set(), followed = new Map(), released = new Set() }) {
  const marks = [], keep = [], pending = new Set()
  for (const place of places) {
    const key = placeKey(place)
    if (decided.has(key)) continue
    const known = followed.get(key)
    if (known) { marks.push(known); continue }
    // Writer read the document at this editor's version (and the text has its length): its line for the place holds.
    const exact = version !== null && place.lineVersion === version && place.lineLength === text.length
    const found = locatePlace(text, place, { exact })
    if (found) {
      marks.push({ key, turn: place.turn, file: place.file, place: place.place, at: Date.parse(place.at) || 0, from: found.from, to: found.to, tail: found.tail, removed: place.removed, added: place.added, label: placeLabel(place), spans: placeSpans(place) })
      continue
    }
    const arrived = version !== null && place.version !== null ? version >= place.version : first
    if (!arrived) pending.add(key)
    else if (!released.has(key)) keep.push(place)
  }
  // An older turn's place that a newer turn's place overlaps: kept.
  const stale = superseded(marks)
  for (const mark of marks) if (stale.has(mark.key)) keep.push(mark)
  return { marks: marks.filter(mark => !stale.has(mark.key)), keep, pending }
}

// A later turn on the same lines: an older turn's place that a newer turn's place overlaps is treated as kept.
// marks: [{ key, at (when its turn was asked), from, to }] -> Set of keys.
const overlap = (a, b) => {
  const emptyA = a.from === a.to, emptyB = b.from === b.to
  if (emptyA && emptyB) return a.from === b.from
  if (emptyA) return b.from < a.from && a.from < b.to
  if (emptyB) return a.from < b.from && b.from < a.to
  return Math.max(a.from, b.from) < Math.min(a.to, b.to)
}
export function superseded(marks) {
  const out = new Set()
  for (const older of marks) for (const newer of marks) if (newer.at > older.at && overlap(older, newer)) { out.add(older.key); break }
  return out
}

// The accessible name of a place: what was removed and added, each cut short.
const quote = lines => { const text = lines.join(' ').replace(/\s+/g, ' ').trim(); return '“' + (text.length > 40 ? text.slice(0, 39) + '…' : text) + '”' }
export function placeLabel({ removed, added }) {
  if (!removed.length) return 'Agent added ' + quote(added)
  if (!added.length) return 'Agent removed ' + quote(removed)
  return 'Agent removed ' + quote(removed) + ', added ' + quote(added)
}
