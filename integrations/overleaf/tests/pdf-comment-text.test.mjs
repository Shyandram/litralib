import test from 'node:test'
import assert from 'node:assert/strict'
import { locateSelection, selectionWords, lineColumn, lineStart, toPdfPoint, pinFromBoxes, groupPins, syncQuery } from '../module/frontend/shell/pdf-comment-text.mjs'

const source = [
  '\\section{Introduction}',
  '',
  'Your introduction goes here! Simply start writing your document and use the',
  'Recompile button to view the updated \\emph{PDF preview}. Examples~of commonly used',
  '    \\textbf{Indented} line here.',
].join('\n')

const slice = (range, text = source) => text.slice(range.from, range.to)

test('a passage on one line is found exactly', () => {
  const range = locateSelection(source, 3, 'introduction goes here!')
  assert.equal(slice(range), 'introduction goes here!')
  assert.equal(range.exact, true)
})

test('a passage across a source line break and markup is found', () => {
  assert.equal(slice(locateSelection(source, 3, 'use the Recompile button')), 'use the\nRecompile button')
  assert.equal(slice(locateSelection(source, 4, 'updated PDF preview. Examples of commonly')), 'updated \\emph{PDF preview}. Examples~of commonly')
})

test('a long or partly unmatched passage uses its first and last words', () => {
  const range = locateSelection(source, 3, 'Simply start writing [figure 3] your document and use the')
  assert.equal(slice(range), 'Simply start writing your document and use the')
})

test('unknown words fall back to the line without its indentation; blank or missing lines give null', () => {
  const range = locateSelection(source, 5, 'Σ completely different')
  assert.equal(slice(range), '\\textbf{Indented} line here.')
  assert.equal(range.exact, false)
  assert.equal(locateSelection(source, 2, 'anything'), null)
  assert.equal(locateSelection(source, 99, 'anything'), null)
  assert.equal(locateSelection(source, 0, 'anything'), null)
})

test('the search starts at the given line, not before it', () => {
  const text = 'same words\nother\nsame words'
  assert.equal(locateSelection(text, 3, 'same words').from, 17)
})

test('selection words drop edge punctuation, soft hyphens and PDF line-end hyphenation', () => {
  assert.deepEqual(selectionWords(' “Hello,  wor­ld!” estima- tion '), ['Hello', 'world', 'estimation'])
  assert.deepEqual(selectionWords(''), [])
})

test('line and column of an offset; start of a line', () => {
  assert.deepEqual(lineColumn(source, source.indexOf('Recompile')), { line: 4, column: 1 })
  assert.deepEqual(lineColumn(source, source.indexOf('goes')), { line: 3, column: 19 })
  assert.equal(lineStart(source, 3), source.indexOf('Your'))
  assert.equal(lineStart('a', 3), null)
})

test('PDF points from page pixels, and pins from SyncTeX boxes', () => {
  assert.deepEqual(toPdfPoint(74.5, 149, 0.745), { h: 100, v: 200 })
  assert.equal(toPdfPoint(1, 1, 0), null)
  assert.deepEqual(pinFromBoxes([{ page: 1, h: 85, v: 269.02, width: 441, height: 8.86 }]), { page: 1, top: 269.02 - 8.86, height: 8.86 })
  assert.equal(pinFromBoxes([]), null)
  assert.equal(pinFromBoxes(null), null)
})

test('nearby pins on a page share a group', () => {
  const groups = groupPins([{ page: 2, top: 10, id: 'c' }, { page: 1, top: 100, id: 'a' }, { page: 1, top: 104, id: 'b' }, { page: 1, top: 300, id: 'd' }])
  assert.deepEqual(groups.map(group => [group.page, group.items.map(item => item.id)]), [[1, ['a', 'b']], [1, ['d']], [2, ['c']]])
})

test('punctuation at the ends of the selection is kept when the source has it', () => {
  assert.equal(slice(locateSelection(source, 3, 'Your introduction goes here')), 'Your introduction goes here')
  // In "\\emph{PDF preview}." the full stop is not next to the words, so it is left out.
  assert.equal(slice(locateSelection(source, 4, 'PDF preview.')), 'PDF preview')
  const said = 'He said "stop here." Then'
  assert.equal(slice(locateSelection(said, 1, '"stop here."'), said), '"stop here."')
})

test('the SyncTeX query names the build it asks about when known', () => {
  assert.equal(syncQuery({ page: 2, h: '10.00', v: '20.00' }, { clsiServerId: 'c1', editorId: 'e1', build: 'b1' }), 'page=2&h=10.00&v=20.00&clsiserverid=c1&editorId=e1&buildId=b1')
  assert.equal(syncQuery({ page: 2, h: '10.00', v: '20.00' }, {}), 'page=2&h=10.00&v=20.00')
  assert.equal(syncQuery({ file: 'main.tex', line: 3, column: 1 }), 'file=main.tex&line=3&column=1')
})
