// The manuscript outline the Writer Agent reads as .litralib/outline.md: it starts at the main document, follows
// \input, \include, \subfile and \import in order, lists sections (with line, words, labels and citation keys), figures,
// tables and bibliographies, names files not reached and inputs not found, skips % comments, and stays within 40,000
// characters by shortening the deepest details first.
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildOutline, sectionAt, renderOutline } from '../module/agent/outline.mjs'

const doc = (path, text) => ({ path, text })

test('follows inputs in order from the main document; lists unreached files and missing inputs', () => {
  const outline = buildOutline([
    doc('main.tex', '\\documentclass{article}\n\\begin{document}\n\\input{sec/intro}\n\\include{sec/method.tex}\n\\subfile{sec/appendix}\n\\import{parts/}{results}\n\\input{nope}\n\\end{document}'),
    doc('sec/intro.tex', '\\section{Introduction}\nHello.'),
    doc('sec/method.tex', '\\section{Method}\nHow.'),
    doc('sec/appendix.tex', '\\section{Appendix}'),
    doc('parts/results.tex', '\\section{Results}\n\\subimport{more/}{detail}'),
    doc('parts/more/detail.tex', '\\subsection{Detail}'),
    doc('old.tex', '\\section{Old}'),
  ], 'main.tex')
  assert.deepEqual(outline.files.map(file => file.path), ['main.tex', 'sec/intro.tex', 'sec/method.tex', 'sec/appendix.tex', 'parts/results.tex', 'parts/more/detail.tex'])
  assert.deepEqual(outline.unreached, ['old.tex'])
  assert.deepEqual(outline.missing, [{ name: 'nope', path: 'main.tex', line: 7 }])
})

test('resolves from the project root first, then the main document folder; a cycle ends', () => {
  const outline = buildOutline([
    doc('paper/main.tex', '\\input{a}\n\\input{paper/b}'),
    doc('paper/a.tex', '\\section{A}\n\\input{paper/b}'),
    doc('paper/b.tex', '\\section{B}\n\\input{paper/a}'),
  ], 'paper/main.tex')
  assert.deepEqual(outline.files.map(file => file.path), ['paper/main.tex', 'paper/a.tex', 'paper/b.tex'])
  assert.deepEqual(outline.missing, [])
})

test('sections: levels, stars, comments skipped, line ranges, words, labels and keys', () => {
  const main = [
    '\\part{One}',
    '\\chapter{First}',
    '\\section{Intro} \\label{sec:intro}',
    'Residual nets \\cite{he2016,ren2015} work well; see $x^2 + y$ and \\textbf{bold text}.',
    '% \\section{Old} \\cite{commented}',
    '\\[ a = b \\]',
    '\\begin{equation} e = mc^2 \\end{equation}',
    '\\subsection{Detail}',
    '這是 中文 \\citep[p.~3]{lee2020}',
    '\\section*{Thanks}',
    'Thanks all.',
  ].join('\n')
  const { files } = buildOutline([doc('main.tex', main)], 'main.tex')
  const sections = files[0].sections
  assert.deepEqual(sections.map(item => [item.level, item.title, item.starred, item.line, item.endLine]), [
    ['part', 'One', false, 1, 11], ['chapter', 'First', false, 2, 11], ['section', 'Intro', false, 3, 9], ['subsection', 'Detail', false, 8, 9], ['section', 'Thanks', true, 10, 11],
  ])
  const intro = sections[2]
  assert.deepEqual(intro.labels, ['sec:intro'])
  assert.deepEqual(intro.keys, ['he2016', 'ren2015', 'lee2020'])
  // "Residual nets work well; see and bold text." = 8 words, plus 4 CJK characters in the subsection (headings,
  // commands, citations and math are not counted).
  assert.equal(sections[3].words, 4)
  assert.equal(intro.words, 8 + 4)
  assert.equal(sections[4].words, 2)
  assert.ok(!sections.some(item => item.title === 'Old'))
})

test('figures and tables with caption (120 characters) and label; bibliographies', () => {
  const caption = 'A '.repeat(100)
  const { files } = buildOutline([doc('main.tex', [
    '\\begin{figure*}[t]', '\\includegraphics{x}', `\\caption{${caption}}`, '\\label{fig:x}', '\\end{figure*}',
    '\\begin{table}', '\\caption{Results on \\textbf{LOL}}\\label{tab:r}', '\\end{table}',
    '\\bibliography{refs,more}', '\\addbibresource{extra.bib}',
  ].join('\n'))], 'main.tex')
  const [figure, table] = files[0].figures
  assert.equal(figure.kind, 'figure'); assert.equal(figure.line, 1); assert.equal(figure.label, 'fig:x'); assert.ok(figure.caption.length <= 120)
  assert.deepEqual([table.kind, table.line, table.label, table.caption], ['table', 6, 'tab:r', 'Results on LOL'])
  assert.deepEqual(files[0].bibliographies, ['refs', 'more', 'extra.bib'])
})

test('sectionAt finds the deepest section around a line', () => {
  const outline = buildOutline([doc('main.tex', '\\section{A}\ntext\n\\subsection{B}\ntext\n\\section{C}')], 'main.tex')
  assert.equal(sectionAt(outline, 'main.tex', 2).title, 'A')
  assert.equal(sectionAt(outline, 'main.tex', 4).title, 'B')
  assert.equal(sectionAt(outline, 'main.tex', 5).title, 'C')
  assert.equal(sectionAt(outline, 'other.tex', 1), null)
})

test('renderOutline lists the linked entries and stays within the limit, saying what it shortened', () => {
  const outline = buildOutline([doc('main.tex', '\\section{Intro}\n\\cite{a,b,c,d,e,f,g}\n\\input{missing}'), doc('notes.tex', 'x')], 'main.tex')
  const text = renderOutline(outline, { mainPath: 'main.tex', linkedKeys: ['he2016deep'] })
  for (const part of ['main.tex', 'Intro', 'a, b, c, d, e, f, g', 'notes.tex', 'missing', 'Bibliography entries linked to the LitraLib library (leave unchanged)', 'he2016deep']) assert.ok(text.includes(part), part)
  assert.doesNotMatch(renderOutline(outline, { mainPath: 'main.tex' }), /linked to the LitraLib library/)

  const many = Array.from({ length: 400 }, (_, i) => `\\section{Section ${i}}\n\\cite{${Array.from({ length: 12 }, (_, k) => 'key' + i + 'x' + k).join(',')}}\n\\subsection{Sub ${i}}\n\\begin{figure}\\caption{${'Long caption '.repeat(10)}}\\end{figure}`).join('\n')
  const big = buildOutline([doc('main.tex', many)], 'main.tex')
  const full = renderOutline(big, { mainPath: 'main.tex', limit: 10_000_000 })
  assert.ok(full.length > 40_000, 'the test outline is large enough')
  const stage1 = renderOutline(big, { mainPath: 'main.tex', limit: full.length - 1 })
  assert.match(stage1, /citation keys cut to 5/i); assert.ok(stage1.includes('Sub 1'))
  const short = renderOutline(big, { mainPath: 'main.tex' })
  assert.ok(short.length <= 40_000, String(short.length))
  assert.match(short, /shortened/i)
  const tiny = renderOutline(big, { mainPath: 'main.tex', limit: 2000 })
  assert.ok(tiny.length <= 2000); assert.match(tiny, /cut/i)
})
