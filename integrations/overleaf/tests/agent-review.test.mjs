// Agent changes shown inline (docs/superpowers/specs/2026-11-11-agent-inline-review-design.md): the places of a turn's
// change to one file (runs of changed lines between the text before and after the apply), what Undo puts back once
// some places are decided, and where each undecided place is expected in the file now.
import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewPlaces, revertTarget, undecidedPlaces, foldRemoved, REVIEW_LIMITS, stepPlace, ALL_REVIEWED } from '../module/frontend/agent-review.mjs'

const before = ['\\section{Intro}', 'Helo world.', 'Same line.', 'Results are good.', 'Tail one.', 'Tail two.'].join('\n')
const after = ['\\section{Intro}', 'Hello world.', 'Same line.', 'Results are very good.', 'New line.', 'Tail one.', 'Tail two.'].join('\n')

test('places: one run of changed lines each, split by a single unchanged line', () => {
  const places = reviewPlaces(before, after)
  assert.deepEqual(places, [
    { index: 0, beforeLine: 1, afterLine: 1, removed: ['Helo world.'], added: ['Hello world.'] },
    { index: 1, beforeLine: 3, afterLine: 3, removed: ['Results are good.'], added: ['Results are very good.', 'New line.'] },
  ])
  assert.deepEqual(reviewPlaces(before, before), [])
})

test('places: a pure addition, a pure deletion, and changes at the end of the file', () => {
  assert.deepEqual(reviewPlaces('a\nb', 'a\nx\nb'), [{ index: 0, beforeLine: 1, afterLine: 1, removed: [], added: ['x'] }])
  assert.deepEqual(reviewPlaces('a\nx\nb', 'a\nb'), [{ index: 0, beforeLine: 1, afterLine: 1, removed: ['x'], added: [] }])
  assert.deepEqual(reviewPlaces('a\nb\nc', 'a\nb'), [{ index: 0, beforeLine: 2, afterLine: 2, removed: ['c'], added: [] }])
  assert.deepEqual(reviewPlaces('a\nb', 'a\nb\n'), [{ index: 0, beforeLine: 2, afterLine: 2, removed: [], added: [''] }])
})

test('places: a file too different to compare is one place', () => {
  const many = n => Array.from({ length: n }, (_, i) => 'line ' + i + ' ' + n).join('\n')
  const places = reviewPlaces(many(3000), many(3001), { budget: 1000 })
  assert.equal(places.length, 1)
  assert.equal(places[0].removed.length, 3000); assert.equal(places[0].added.length, 3001)
})

test('revert target: only the undecided places get their old lines back', () => {
  assert.equal(revertTarget(before, after, {}), before, 'nothing decided: the text before the turn')
  assert.equal(revertTarget(before, after, { decisions: { 0: 'kept' } }), after.replace('Results are very good.\nNew line.', 'Results are good.'))
  assert.equal(revertTarget(before, after, { decisions: { 1: 'reverted' } }), after.replace('Hello world.', 'Helo world.'))
  assert.equal(revertTarget(before, after, { decisions: { 0: 'reverted', 1: 'kept' } }), after, 'a reverted place stays as the base: the editor already put it back')
  assert.equal(revertTarget(before, after, { kept: true }), after, 'Keep all')
  assert.equal(revertTarget('a\nb\nc', 'a\nb', {}), 'a\nb\nc')
  assert.equal(revertTarget('a\nb', 'a\nb\n', {}), 'a\nb')
})

test('undecided places: expected line and context come from the text as it should be now', () => {
  const places = undecidedPlaces(before, after, {})
  assert.deepEqual(places.map(place => [place.index, place.line, place.above, place.below]), [
    [0, 1, ['\\section{Intro}'], ['Same line.', 'Results are very good.']],
    [1, 3, ['Hello world.', 'Same line.'], ['Tail one.', 'Tail two.']],
  ])
  assert.deepEqual(places[1].removed, ['Results are good.']); assert.deepEqual(places[1].added, ['Results are very good.', 'New line.'])
  // Place 0 was reverted in the editor: the file now has its old line, so place 1's context says so.
  const later = undecidedPlaces(before, after, { decisions: { 0: 'reverted' } })
  assert.deepEqual(later.map(place => [place.index, place.line, place.above]), [[1, 3, ['Helo world.', 'Same line.']]])
  assert.deepEqual(undecidedPlaces(before, after, { kept: true }), [])
  assert.deepEqual(undecidedPlaces(before, after, { decisions: { 0: 'kept', 1: 'kept' } }), [])
  // A deletion at the end of the file: nothing below it.
  assert.deepEqual(undecidedPlaces('a\nb\nc', 'a\nb', {}).map(place => [place.line, place.above, place.below]), [[2, ['a', 'b'], []]])
})

test('limits: 200 places per file are marked; removed text over 40 lines is folded', () => {
  assert.deepEqual(REVIEW_LIMITS, { places: 200, foldLines: 40 })
  const lines = Array.from({ length: 57 }, (_, i) => 'old ' + i)
  assert.deepEqual(foldRemoved(lines), { lines: [], folded: 57 })
  assert.deepEqual(foldRemoved(lines.slice(0, 40)), { lines: lines.slice(0, 40), folded: 0 })
})

// The editor's side: finding a place again in the text as it is now, the words that differ, and Revert as an edit.
const { wordSpans, placeSpans, locatePlace, revertChange, superseded, placeLabel } = await import('../module/frontend/agent-review.mjs')
const apply = (text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to)

test('word spans: only the words that differ in similar lines; none for dissimilar lines', () => {
  assert.deepEqual(wordSpans('% FIXTURE_AGENT_TYPO', '% FIXTURE_AGENT_FIXED'), { removed: [[16, 20]], added: [[16, 21]] }, 'an underscore separates words')
  assert.deepEqual(wordSpans('Results are good.', 'Results are very good.'), { removed: [], added: [[12, 17]] })
  assert.equal(wordSpans('Results are good.', 'Completely different text here'), null)
  // Chinese text compares character by character.
  assert.deepEqual(wordSpans('我們提出新方法。', '我們提出一個新方法。'), { removed: [], added: [[4, 6]] })
  assert.deepEqual(wordSpans('same', 'same'), { removed: [], added: [] })
})

test('place spans: lines paired in order; an unpaired or dissimilar line is marked whole', () => {
  const spans = placeSpans({ removed: ['Results are good.'], added: ['Results are very good.', 'New line.'] })
  assert.deepEqual(spans, { removed: [[]], added: [[[12, 17]], null] })
  assert.deepEqual(placeSpans({ removed: ['abc'], added: [] }), { removed: [null], added: [] })
})

test('locate: the exact added lines with a matching side of context, found once', () => {
  const [, second] = undecidedPlaces(before, after, {})
  const now = 'typed above\n' + after
  const found = locatePlace(now, second)
  assert.equal(now.slice(found.from, found.to), 'Results are very good.\nNew line.')
  assert.equal(found.tail, false)
  // The added text changed: not found (treated as kept).
  assert.equal(locatePlace(now.replace('very good', 'great'), second), null)
  // The same lines elsewhere without either side of context are not taken for it.
  assert.equal(locatePlace('x\ny\nResults are very good.\nNew line.\nz', second), null)
  // One side is enough when the other was edited.
  const edited = now.replace('Tail one.', 'Tail ONE.')
  assert.equal(edited.slice(locatePlace(edited, second).from, locatePlace(edited, second).to), 'Results are very good.\nNew line.')
  // Two copies with context, and no current line from Writer: ambiguous, so not found (never the wrong copy).
  const twice = after + '\n' + after
  assert.equal(locatePlace(twice, second), null)
  // With the line Writer found it at in this very text, that copy.
  assert.equal(locatePlace(twice, { ...second, line: 3 + 7 }, { exact: true }).from, after.length + 1 + after.indexOf('Results are very good.'))
  assert.equal(locatePlace(twice, { ...second, line: 4 }, { exact: true }), null, 'not at that line: not found')
  assert.equal(locatePlace(now, { ...second, line: null }), null, 'Writer did not find it: not found')
})

test('locate: a pure deletion needs every side of context it has; at the end of the file it is the tail', () => {
  const [gone] = undecidedPlaces('a\nx\nb', 'a\nb', {})
  assert.deepEqual(locatePlace('a\nb', gone), { from: 2, to: 2, tail: false })
  assert.equal(locatePlace('a\nq\nb', gone), null)
  const [end] = undecidedPlaces('a\nb\nc', 'a\nb', {})
  assert.deepEqual(locatePlace('a\nb', end), { from: 3, to: 3, tail: true })
  assert.equal(locatePlace('a\nb\nmore', end), null)
})

test('revert change: puts back exactly what was there, for each kind of place', () => {
  for (const [old, written] of [[before, after], ['a\nb', 'a\nx\nb'], ['a\nx\nb', 'a\nb'], ['a\nb\nc', 'a\nb'], ['a\nb', 'a\nb\n'], ['a\nb', 'x\na\nb'], ['x', '']]) {
    let text = written
    // Last place first, so earlier positions stay valid.
    for (const place of undecidedPlaces(old, written, {}).reverse()) {
      const found = locatePlace(text, place)
      assert.ok(found, JSON.stringify([old, written]))
      text = apply(text, revertChange(text, { ...found, removed: place.removed, hasAdded: place.added.length > 0 }))
    }
    assert.equal(text, old, JSON.stringify([old, written]))
  }
})

test('superseded: an older turn\'s place that a newer turn\'s place overlaps', () => {
  const marks = [
    { key: 'old-0', at: 1, from: 10, to: 20 }, { key: 'old-1', at: 1, from: 40, to: 50 }, { key: 'old-2', at: 1, from: 60, to: 60 },
    { key: 'new-0', at: 2, from: 15, to: 30 }, { key: 'new-1', at: 2, from: 51, to: 55 }, { key: 'new-2', at: 2, from: 60, to: 60 },
  ]
  assert.deepEqual([...superseded(marks)].sort(), ['old-0', 'old-2'])
})

test('label: what the Agent removed and added, in words', () => {
  assert.equal(placeLabel({ removed: ['Helo world.'], added: ['Hello world.'] }), 'Agent removed “Helo world.”, added “Hello world.”')
  assert.equal(placeLabel({ removed: [], added: ['x'] }), 'Agent added “x”')
  assert.equal(placeLabel({ removed: ['y', 'z'], added: [] }), 'Agent removed “y z”')
  assert.ok(placeLabel({ removed: ['w'.repeat(500)], added: [] }).length < 120)
})

// One insertion as CodeMirror maps it: a position at the insertion point stays before it with assoc -1, after with 1.
const { followMarks } = await import('../module/frontend/agent-review.mjs')
const inserting = (at, text, remote = false) => ({
  remote, touches: (from, to) => from <= at && at <= to,
  mapPos: (pos, assoc) => (pos < at || (pos === at && assoc < 0) ? pos : pos + text.length),
  apply: value => value.slice(0, at) + text + value.slice(at),
})

test('follow: text typed at either edge of a place stays out of it, so Revert leaves it', () => {
  // The Agent added "B" between "A" and "C"; the author presses Enter at the end of "B" and types a paragraph.
  const written = 'A\nB\nC', mark = { key: 'k', from: 2, to: 3, tail: false }
  for (const [at, typed, expected] of [[3, '\nTyped.', 'A\nTyped.\nC'], [2, 'Typed.\n', 'A\nTyped.\nC']]) {
    const edit = inserting(at, typed), now = edit.apply(written)
    const [followed] = followMarks([mark], edit).marks
    assert.equal(now.slice(followed.from, followed.to), 'B', JSON.stringify(typed))
    assert.equal(apply(now, revertChange(now, { ...followed, removed: [], hasAdded: true })), expected, JSON.stringify(typed))
  }
  // A changed line: Enter at its end and a new line; Revert puts the old line back and keeps the new one.
  const changed = { key: 'k', from: 2, to: 9, tail: false }, edit = inserting(9, '\nMine.'), now = edit.apply('A\nchanged\nC')
  const [followed] = followMarks([changed], edit).marks
  assert.equal(apply(now, revertChange(now, { ...followed, removed: ['old'], hasAdded: true })), 'A\nold\nMine.\nC')
  // Typing inside a place still belongs to it.
  const inside = inserting(5, 'X'), [grown] = followMarks([changed], inside).marks
  assert.deepEqual([grown.from, grown.to], [2, 10])
})

test('follow: lines the Agent removed at the end of the file go back after the line before them, not after text typed later', () => {
  // The Agent removed "c" at the end of "a\nb"; the author then adds a line at the end, or types on the last line.
  const [end] = undecidedPlaces('a\nb\nc', 'a\nb', {}), found = locatePlace('a\nb', end)
  for (const [typed, expected] of [['\nd', 'a\nb\nc\nd'], ['xyz', 'a\nbxyz\nc'], ['\n\nd\ne', 'a\nb\nc\n\nd\ne']]) {
    const edit = inserting(3, typed), now = edit.apply('a\nb')
    const [followed] = followMarks([{ key: 'k', ...found }], edit).marks
    assert.equal(apply(now, revertChange(now, { ...followed, removed: end.removed, hasAdded: false })), expected, JSON.stringify(typed))
  }
})

// The editor's load: which places are marked, kept as gone, or wait for the Agent's write.
const { sortPlaces, placeKey } = await import('../module/frontend/agent-review.mjs')
const served = (old, written, extra = {}) => undecidedPlaces(old, written, {}).map(place => ({ turn: 't', file: 0, place: place.index, at: '2026-11-11T00:00:00Z', version: 6, ...place, ...extra }))

test('someone else\'s change in a place lets go of its marks here and records nothing', () => {
  // A collaborator types on the green line: its marks go, and no decision follows from it.
  const [place] = served('a\nold\nc', 'a\nnew\nc')
  const mark = { key: 't:0:0', turn: 't', file: 0, place: 0, from: 2, to: 5, tail: false }
  const followed = followMarks([mark], inserting(4, 'X', true))
  assert.deepEqual(followed.marks, [])
  assert.deepEqual(followed.released, ['t:0:0'])
  assert.equal(followed.dropped, undefined, 'nothing to record as kept')
  // On the next load the place is not found (their text is in it): it is left undecided, not kept.
  const later = sortPlaces([place], { text: 'a\nneXw\nc', version: 7, released: new Set(followed.released) })
  assert.deepEqual([later.marks, later.keep, [...later.pending]], [[], [], []])
  // Found again (they undid their typing): marked again.
  assert.equal(sortPlaces([place], { text: 'a\nnew\nc', version: 8, released: new Set(followed.released) }).marks.length, 1)
  // Not let go of here and not found once the write arrived: gone, kept as the spec says.
  assert.deepEqual(sortPlaces([place], { text: 'a\nneXw\nc', version: 7 }).keep.map(placeKey), ['t:0:0'])
  // A newer turn rewriting it: kept.
  const older = { ...place, turn: 'old', at: '2026-11-10T00:00:00Z' }
  assert.deepEqual(sortPlaces([place, older], { text: 'a\nnew\nc', version: 7 }).keep.map(placeKey), ['old:0:0'])
})

// Two identical figures; the Agent added \\centering to the second only. The author then adds lines above both.
const figure = ['\\begin{figure}[t]', '\\centering', '\\includegraphics{x}', '\\end{figure}']
const figures = { before: ['', ...figure, '', figure[0], figure[2], figure[3]].join('\n'), after: ['', ...figure, '', ...figure].join('\n') }

test('places now: Writer maps each place to the line it is at in the document now', () => {
  const typed = ['% one', '% two', '% three', '% four', '% five', '% six'].join('\n') + '\n' + figures.after
  const [place] = undecidedPlaces(figures.before, figures.after, {}, undefined, typed)
  assert.equal(place.line, 6 + 7, 'the second figure, below the six new lines')
  // Found exactly there, never at the first figure that now sits at the stale line.
  const found = locatePlace(typed, place, { exact: true })
  assert.equal(found.from, typed.lastIndexOf('\\centering'))
  // Without that line the copies tie (the stale line 7 is nearest the first figure's, now 8): not found.
  assert.equal(locatePlace(typed, { ...place, line: 7 }), null)
  // The added line edited since: Writer cannot map it (null), and the first figure is not taken for it.
  const edited = typed.slice(0, typed.lastIndexOf('\\centering')) + '\\centering % mine' + typed.slice(typed.lastIndexOf('\\centering') + '\\centering'.length)
  const [lost] = undecidedPlaces(figures.before, figures.after, {}, undefined, edited)
  assert.equal(lost.line, null)
  assert.equal(locatePlace(edited, lost), null)
  // A removal maps by the lines on both sides; lines typed between them: not mapped.
  const [gone] = undecidedPlaces('a\nx\nb', 'a\nb', {}, undefined, 'new\na\nb')
  assert.equal(gone.line, 2)
  assert.equal(undecidedPlaces('a\nx\nb', 'a\nb', {}, undefined, 'a\ntyped\nb')[0].line, null)
  const [tail] = undecidedPlaces('a\nb\nc', 'a\nb', {}, undefined, 'top\na\nb')
  assert.equal(tail.line, 3)
})

test('load: with the line Writer read at this editor\'s version and length, only that line counts', () => {
  const typed = '% one\n% two\n% three\n% four\n% five\n% six\n' + figures.after
  const [place] = served(figures.before, figures.after).map(item => ({ ...item, ...undecidedPlaces(figures.before, figures.after, {}, undefined, typed)[0] }))
  const exact = { ...place, lineVersion: 9, lineLength: typed.length }
  const [mark] = sortPlaces([exact], { text: typed, version: 9 }).marks
  assert.equal(mark.from, typed.lastIndexOf('\\centering'))
  // Another version here (typing not yet saved, or a newer edit): the copies tie and the place is not marked.
  assert.deepEqual(sortPlaces([exact], { text: typed, version: 10 }).marks, [])
})

test('Previous / Next keys never type a character and are free in Writer\'s editor', async () => {
  const { REVIEW_KEYS } = await import('../module/frontend/agent-review.mjs')
  // Option+[ and Option+] type brackets on German, Swiss, Nordic and French Mac layouts: function keys type nothing.
  // Taken already: F2 (Overleaf folding), F3 (CodeMirror find next), F8 (CodeMirror next diagnostic), Shift-F10 (menu).
  const taken = new Set(['F2', 'F3', 'Shift-F3', 'F8', 'Shift-F8', 'Shift-F10'])
  assert.deepEqual(REVIEW_KEYS, { next: { key: 'F7', label: 'F7' }, previous: { key: 'Shift-F7', label: 'Shift+F7' } })
  for (const { key } of Object.values(REVIEW_KEYS)) { assert.match(key, /^(Shift-)?F([1-9]|1[0-2])$/); assert.equal(taken.has(key), false, key) }
})

test('stepPlace: the next place after a position (wrapping), the previous before it; none without marks', () => {
  const marks = [{ key: 'c', from: 90 }, { key: 'a', from: 10 }, { key: 'b', from: 50 }]
  assert.equal(stepPlace(marks, 1, 10).key, 'b')
  assert.equal(stepPlace(marks, 1, 49).key, 'b')
  assert.equal(stepPlace(marks, 1, 90).key, 'a', 'wraps to the first')
  assert.equal(stepPlace(marks, -1, 50).key, 'a')
  assert.equal(stepPlace(marks, -1, 10).key, 'c', 'wraps to the last')
  assert.equal(stepPlace([], 1, 0), null)
  assert.match(ALL_REVIEWED, /reviewed/)
})
