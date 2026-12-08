// SPDX-License-Identifier: AGPL-3.0-only
// Moving a section in the Outline: a section is its heading line through the line before the next heading of the same
// or a higher level (subsections, map markers and comments travel with it); \appendix, the bibliography and
// \end{document} are boundaries that never move; headings in comments or verbatim-like environments are not sections.
import test from 'node:test'
import assert from 'node:assert/strict'
import { sectionsIn, moveSection } from '../module/frontend/move-section.mjs'

const doc = [
  '\\documentclass{article}', //  1
  '\\begin{document}', //  2
  '\\section{Intro}', //  3
  'Intro text.', //  4
  '\\section{Method}', //  5
  '% litralib:map abcdefgh', //  6
  'Method text.', //  7
  '\\subsection{Data}', //  8
  'Data text.', //  9
  '\\section{Results}', // 10
  'Results text.', // 11
  '\\bibliography{refs}', // 12
  '\\end{document}', // 13
  '',
].join('\n')
const lines = (text) => text.split('\n')

test('sectionsIn lists headings with their level, line and extent', () => {
  const sections = sectionsIn(doc)
  assert.deepEqual(sections.map((s) => [s.line, s.level, s.title]), [[3, 2, 'Intro'], [5, 2, 'Method'], [8, 3, 'Data'], [10, 2, 'Results']])
  const method = sections[1]
  assert.equal(doc.slice(method.offset, method.end), lines(doc).slice(4, 9).join('\n') + '\n', 'Method runs through its subsection')
  const results = sections[3]
  assert.equal(doc.slice(results.offset, results.end), '\\section{Results}\nResults text.\n', 'the bibliography is a boundary')
})

test('a section moves with its subsections and map marker, as one change set', () => {
  const moved = moveSection(doc, 5, 3)
  assert.equal(moved.error, undefined)
  assert.deepEqual(lines(moved.text).slice(2, 10), ['\\section{Method}', '% litralib:map abcdefgh', 'Method text.', '\\subsection{Data}', 'Data text.', '\\section{Intro}', 'Intro text.', '\\section{Results}'])
  // Applying the change set to the original gives the same text (one editor transaction).
  let text = doc
  for (const change of [...moved.changes].sort((a, b) => b.from - a.from)) text = text.slice(0, change.from) + (change.insert ?? '') + text.slice(change.to ?? change.from)
  assert.equal(text, moved.text)
})

test('moving to the end stops before the bibliography and \\end{document}', () => {
  const moved = moveSection(doc, 3, null)
  assert.deepEqual(lines(moved.text).slice(2, 13), ['\\section{Method}', '% litralib:map abcdefgh', 'Method text.', '\\subsection{Data}', 'Data text.', '\\section{Results}', 'Results text.', '\\section{Intro}', 'Intro text.', '\\bibliography{refs}', '\\end{document}'])
})

test('\\appendix is a boundary: the section before it does not take it along, and "to the end" stays before it', () => {
  const text = ['\\section{A}', 'a', '\\section{B}', 'b', '\\appendix', '\\section{Proofs}', 'p', ''].join('\n')
  assert.equal(sectionsIn(text)[1].end, text.indexOf('\\appendix'))
  const moved = moveSection(text, 1, null)
  assert.deepEqual(lines(moved.text), ['\\section{B}', 'b', '\\section{A}', 'a', '\\appendix', '\\section{Proofs}', 'p', ''])
})

test('headings in comments and verbatim-like environments are not sections', () => {
  const text = ['\\section{Real}', '% \\section{Commented}', '\\begin{verbatim}', '\\section{Shown}', '\\end{verbatim}', '\\begin{lstlisting}', '\\subsection{Code}', '\\end{lstlisting}', '\\section{Next}', ''].join('\n')
  assert.deepEqual(sectionsIn(text).map((s) => s.title), ['Real', 'Next'])
  assert.equal(moveSection(text, 4, 1).error, 'NOT_A_SECTION')
})

test('a section holding an open Agent review place is not moved', () => {
  const place = doc.indexOf('Data text.')
  assert.equal(moveSection(doc, 5, 3, { blocked: [[place, place + 4]] }).error, 'BLOCKED')
  assert.equal(moveSection(doc, 3, null, { blocked: [[place, place + 4]] }).error, undefined, 'a place elsewhere does not block')
})

test('no-ops and impossible moves say so', () => {
  assert.equal(moveSection(doc, 5, 10).error, 'NO_CHANGE', 'already right before Results')
  assert.equal(moveSection(doc, 5, 8).error, 'INTO_ITSELF')
  assert.equal(moveSection(doc, 4, 3).error, 'NOT_A_SECTION')
  assert.equal(moveSection(doc, 10, null).error, 'NO_CHANGE', 'the last section is already at the end')
})

test('the last section moves up even without a trailing newline', () => {
  const text = '\\section{A}\na\n\\section{B}\nb'
  const moved = moveSection(text, 3, 1)
  assert.equal(moved.text, '\\section{B}\nb\n\\section{A}\na\n')
})

test('a subsection moves within its parent; "to the end" means the end of the parent', () => {
  const text = ['\\section{S}', '\\subsection{One}', '1', '\\subsection{Two}', '2', '\\section{T}', 't', ''].join('\n')
  const moved = moveSection(text, 2, null)
  assert.deepEqual(lines(moved.text), ['\\section{S}', '\\subsection{Two}', '2', '\\subsection{One}', '1', '\\section{T}', 't', ''])
})

test('a heading in a preamble macro is not a section; nothing moves above \\begin{document}', () => {
  const text = ['\\documentclass{article}', '\\newcommand{\\mysec}[1]{\\section*{#1}}', '\\begin{document}', '\\section{A}', 'a', '\\section{B}', 'b', '\\end{document}', ''].join('\n')
  assert.deepEqual(sectionsIn(text).map((s) => s.title), ['A', 'B'])
  const moved = moveSection(text, 6, 4)
  assert.deepEqual(lines(moved.text).slice(0, 4), ['\\documentclass{article}', '\\newcommand{\\mysec}[1]{\\section*{#1}}', '\\begin{document}', '\\section{B}'])
})

test('\\begin{appendices} is a boundary: it does not travel with the section before it', () => {
  const text = ['\\begin{document}', '\\section{Intro}', 'i', '\\section{Conclusion}', 'c', '\\begin{appendices}', '\\section{A}', 'a', '\\end{appendices}', '\\end{document}', ''].join('\n')
  const moved = moveSection(text, 4, 2)
  assert.deepEqual(lines(moved.text), ['\\begin{document}', '\\section{Conclusion}', 'c', '\\section{Intro}', 'i', '\\begin{appendices}', '\\section{A}', 'a', '\\end{appendices}', '\\end{document}', ''])
})

test('a block with an unbalanced environment is refused', () => {
  const text = ['\\begin{document}', '\\begin{abstract}', 'abs', '\\end{abstract}\\section{Intro}', 'i', '\\section{Method}', 'm', '\\end{document}', ''].join('\n')
  assert.deepEqual(moveSection(text, 4, null), { error: 'UNBALANCED' })
  assert.deepEqual(moveSection(text, 6, 4), { error: 'UNBALANCED' })
})

test('"\\begin{verbatim}" inside a % comment does not hide the headings after it', () => {
  const text = ['\\begin{document}', '\\section{A}', '% see \\begin{verbatim} below', '\\section{B}', 'b', '\\begin{verbatim}', '\\section{V}', '\\end{verbatim}', '\\section{C}', '\\end{document}', ''].join('\n')
  assert.deepEqual(sectionsIn(text).map((s) => s.title), ['A', 'B', 'C'])
})
