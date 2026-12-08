// The Argument panel's working-out: which section the cursor is in, which map the project argues from, and the
// map's storyline joined with the paper's own links.
import test from 'node:test'
import assert from 'node:assert/strict'
import { cursorSection, projectMap, argumentView } from '../module/maps/argument.mjs'

const A = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', B = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const doc = [
  '\\documentclass{article}', '\\begin{document}', 'Preamble words.',
  '\\section{Introduction}\\label{sec:intro}', '% litralib:map abcdefgh', '% Motivation: heat', '% litralib:map bcdefgh2', 'Cities heat up.',
  '% \\section{Hidden}',
  '\\subsection{Gap}', 'No markers here.',
  '\\section{Related work}', '% litralib:map cdefgh23', '',
].join('\n')

test('cursorSection: the nearest heading above the cursor and the markers before the next heading', () => {
  const intro = doc.indexOf('\\section{Introduction}'), gap = doc.indexOf('\\subsection{Gap}'), related = doc.indexOf('\\section{Related work}')
  assert.equal(cursorSection(doc, doc.indexOf('Preamble')), null, 'before the first heading there is no section')
  assert.deepEqual(cursorSection(doc, doc.indexOf('Cities')), { title: 'Introduction', index: 0, offset: intro, end: gap, linkIds: ['abcdefgh', 'bcdefgh2'] })
  assert.deepEqual(cursorSection(doc, intro), { title: 'Introduction', index: 0, offset: intro, end: gap, linkIds: ['abcdefgh', 'bcdefgh2'] }, 'on the heading itself')
  assert.deepEqual(cursorSection(doc, doc.indexOf('No markers')), { title: 'Gap', index: 1, offset: gap, end: related, linkIds: [] }, 'a commented heading is not a section')
  assert.deepEqual(cursorSection(doc, doc.length), { title: 'Related work', index: 2, offset: related, end: doc.length, linkIds: ['cdefgh23'] })
  assert.equal(cursorSection('', 0), null)
  assert.equal(cursorSection(doc, -5), null)
})

test('projectMap: the map most own links point to; first seen wins a tie; other people\'s links do not count', () => {
  const link = (mapId, mine = true) => ({ mine, mapId })
  assert.equal(projectMap([]), '')
  assert.equal(projectMap([{ mine: false }, { mine: false }]), '')
  assert.equal(projectMap([link(A), link(B), link(B)]), B)
  assert.equal(projectMap([link(B), link(A)]), B)
})

test('argumentView joins the storyline with the links of that map', () => {
  const map = {
    id: A,
    targets: [
      { id: 'question', type: 'question', label: 'Why?', text: '' },
      { id: 'n1', type: 'motivation', label: 'Heat', text: 'Cities heat up.' },
      { id: 'n2', type: 'evidence', label: 'Quote', text: 'q' },
      { id: 'n3', type: 'claim', label: 'Unused', text: '' },
    ],
    storyline: [
      { id: 'introduction', title: 'Introduction', points: [{ id: 'question', note: '' }, { id: 'n1', note: '' }, { id: 'ghost', note: '' }] },
      { id: 'related', title: 'Related work', points: [{ id: 'n2', note: 'Drought and cooling' }, { id: 'n3', note: '' }] },
    ],
  }
  const where = from => [{ documentId: 'd1', path: 'main.tex', from }]
  const links = [
    { linkId: 'abcdefgh', mine: true, mapId: A, targetId: 'n1', state: 'current', draft: 'present', heading: 'Introduction', where: where(10) },
    { linkId: 'bcdefgh2', mine: true, mapId: A, targetId: 'n1', state: 'current', draft: 'present', heading: 'Method', where: where(90) },
    { linkId: 'cdefgh23', mine: true, mapId: A, targetId: 'n2', state: 'outdated', draft: 'present', heading: 'Related work', where: where(50) },
    { linkId: 'defgh234', mine: true, mapId: A, targetId: 'n3', state: 'current', draft: 'missing', heading: '', where: [] },
    { linkId: 'efgh2345', mine: true, mapId: A, targetId: 'removed', state: 'gone', draft: 'present', heading: 'Old', where: where(70) },
    { linkId: 'fgh23456', mine: true, mapId: B, targetId: 'n1', state: 'current', draft: 'present', heading: 'Other map', where: where(5) },
    { linkId: 'gh234567', mine: false, draft: 'present', heading: 'Someone else', where: where(1) },
  ]
  const view = argumentView({ map, links })
  assert.deepEqual(view.sections.map(section => [section.id, section.title, section.points.map(point => point.id)]), [['introduction', 'Introduction', ['question', 'n1']], ['related', 'Related work', ['n2', 'n3']]], 'a storyline point the map no longer has is left out')
  const [question, heat] = view.sections[0].points, [quote, unused] = view.sections[1].points
  assert.deepEqual(question, { id: 'question', type: 'question', label: 'Why?', text: '', note: '', quote: null, state: '', written: [] })
  assert.deepEqual(heat.written, [{ linkId: 'abcdefgh', heading: 'Introduction', documentId: 'd1', from: 10 }, { linkId: 'bcdefgh2', heading: 'Method', documentId: 'd1', from: 90 }])
  assert.equal(heat.state, 'current')
  assert.equal(quote.note, 'Drought and cooling')
  assert.equal(quote.state, 'outdated')
  assert.deepEqual(unused.written, [], 'a link whose marker left the draft is not a place the point is written')
  assert.equal(view.total, 4)
  assert.equal(view.written, 2)
  assert.deepEqual(view.attention.map(link => link.linkId), ['cdefgh23', 'efgh2345'], 'changed or removed points whose marker is in the draft')
  assert.deepEqual(argumentView({ map: { id: A, targets: [] }, links }).sections, [], 'a map sent without a storyline gives no sections')
})

test('the library client keeps a well-formed storyline and drops anything else', async () => {
  const { createReferenceLibrary } = await import('../module/references/library.mjs')
  const target = { id: 'question', type: 'question', label: 'Why?', text: '', version: 'a'.repeat(64) }
  const answer = storyline => createReferenceLibrary({ origin: 'http://127.0.0.1:1', secret: 'f'.repeat(64), fetcher: async () => Response.json({ data: { map: { id: A, question: 'Why?', revision: 1, targets: [target], storyline } } }) }).map('admin', A)
  const good = await answer([{ id: 'introduction', title: 'Introduction', points: [{ id: 'question', note: '' }, { id: B, note: 'x'.repeat(900) }, { id: '<b>', note: '' }, null] }, { id: 'weird id', title: 'X', points: [] }, 'junk'])
  assert.deepEqual(good.storyline, [{ id: 'introduction', title: 'Introduction', points: [{ id: 'question', note: '' }, { id: B, note: 'x'.repeat(800) }] }])
  assert.deepEqual((await answer(undefined)).storyline, [], 'an older library sends none')
  assert.deepEqual((await answer('nope')).storyline, [])
})

test('typeName names every kind of map point, and capitalises one it does not know', async () => {
  const { typeName } = await import('../module/maps/argument.mjs')
  assert.deepEqual(['motivation', 'challenge', 'claim', 'idea', 'experiment', 'statement', 'evidence', 'subquestion', 'next'].map(typeName),
    ['Motivation', 'Challenge', 'Claim', 'Idea', 'Experiment', 'Statement', 'Finding', 'Sub-question', 'Next steps'])
  assert.equal(typeName('limitation'), 'Limitation')
  assert.equal(typeName(''), 'Point')
})

test('cursorSection ignores the preamble and headings inside macro definitions', async () => {
  const { cursorSection } = await import('../module/maps/argument.mjs')
  const one = '\\documentclass{article}\n\\newcommand{\\sect}[1]{\\section{#1}}\n\\begin{document}\n\\maketitle\n\\section{Intro}\ntext\n\\end{document}\n'
  assert.equal(cursorSection(one, one.indexOf('\\begin{document}') - 1), null, 'in the preamble, after a macro that mentions \\section')
  assert.equal(cursorSection(one, one.indexOf('\\maketitle')), null, 'front matter before the first heading')
  assert.equal(cursorSection(one, one.indexOf('text')).title, 'Intro')
  const many = '\\newcommand{\\sect}[1]{%\n  \\section{#1}\n}\n\\begin{document}\n\\section{A}\n'
  assert.equal(cursorSection(many, 40), null, 'a multi-line macro body is not a section')
  const chapter = '\\newcommand{\\sect}[1]{\\section{#1}}\nwords\n\\section{Real}\nmore\n'
  assert.equal(cursorSection(chapter, chapter.indexOf('words')), null, 'a file with no \\begin{document}: a heading whose title is a macro parameter is skipped')
  assert.equal(cursorSection(chapter, chapter.indexOf('more')).title, 'Real')
  const commented = '% \\begin{document}\n\\section{Kept}\nx\n'
  assert.equal(cursorSection(commented, commented.indexOf('x')).title, 'Kept', 'a commented-out \\begin{document} does not count')
})

test('sameSection tells two headings with the same title apart', async () => {
  const { cursorSection, sameSection } = await import('../module/maps/argument.mjs')
  const text = '\\section{A}\n\\paragraph{Setup}\none\n\\section{B}\n\\paragraph{Setup}\ntwo\n'
  const first = cursorSection(text, text.indexOf('one')), second = cursorSection(text, text.indexOf('two'))
  assert.equal(first.title, second.title)
  assert.equal(sameSection(first, second), false)
  const shifted = 'new line above\n' + text
  assert.equal(sameSection(first, cursorSection(shifted, shifted.indexOf('one'))), true, 'typing above the heading keeps it the same section')
  assert.equal(sameSection(first, null), false)
})

test('projectMap prefers a map that still exists over one whose links are all gone', async () => {
  const { projectMap } = await import('../module/maps/argument.mjs')
  const gone = id => ({ mine: true, mapId: 'a', linkId: id, state: 'gone' })
  assert.equal(projectMap([gone(1), gone(2), gone(3), { mine: true, mapId: 'b', state: 'current' }]), 'b')
  assert.equal(projectMap([gone(1), gone(2)]), 'a', 'with nothing else, the removed map is still the answer')
})

test('a kept highlight under a point carries a quote reference; anything else carries none', async () => {
  const { quoteRef } = await import('../module/maps/argument.mjs')
  const PAPER = '11111111-2222-4333-8444-555555555555', NOTE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
  const map = { id: 'm', targets: [{ id: 'f1', type: 'evidence', label: 'Kernels vary', text: '' }, { id: 'f2', type: 'evidence', label: 'Insight', text: '' }],
    storyline: [{ id: 'related', title: 'Related work', points: [{ id: 'f1', note: 'KernelGAN', quote: { paperId: PAPER.toUpperCase(), annotationId: NOTE, page: 3 } }, { id: 'f2', note: 'Other', quote: { paperId: 'x', annotationId: NOTE } }] }] }
  const [kept, other] = argumentView({ map, links: [] }).sections[0].points
  assert.deepEqual(kept.quote, { paperId: PAPER, annotationId: NOTE, page: 3 })
  assert.equal(other.quote, null)
  assert.equal(quoteRef({ paperId: PAPER, annotationId: NOTE, page: -1 }).page, null)
  assert.equal(quoteRef(null), null)
})

test('Link the storyline: each storyline section finds its usual heading once; points already linked are skipped', async () => {
  const { matchSections, storylinePlan } = await import('../module/maps/argument.mjs')
  const entry = (id, title, depth = 0, extra = {}) => ({ id, title, depth, definition: { id: 'd1', path: 'main.tex', offset: id.length }, ...extra })
  const entries = [entry('e1', 'Introduction'), entry('e2', 'Background and Related Work'), entry('e3', 'Proposed Method'), entry('e3b', 'Method details', 1), entry('e4', 'Experiments'), entry('e5', 'Results', 1), entry('e6', 'Appendix: Results', 0, { appendix: true }), { ...entry('e7', 'Conclusion'), definition: { id: 'd2', path: 'notes.md', offset: 1 } }]
  const storyline = [{ id: 'introduction', points: [{ id: 'q' }, { id: 'm' }] }, { id: 'related', points: [{ id: 'f' }] }, { id: 'approach', points: [{ id: 'i' }] }, { id: 'experiments', points: [{ id: 'x' }, { id: 'gone' }] }, { id: 'conclusion', points: [{ id: 'a' }] }]
  const matched = matchSections(storyline, entries)
  assert.deepEqual([...matched].map(([section, hit]) => [section, hit.id]), [['introduction', 'e1'], ['related', 'e2'], ['approach', 'e3'], ['experiments', 'e4']], 'shallowest first; appendix and non-TeX skipped; no Conclusion heading')
  const map = { id: 'M', storyline, targets: ['q', 'm', 'f', 'i', 'x', 'a'].map(id => ({ id, type: 'claim', label: 'L' + id })) }
  const links = [{ mine: true, mapId: 'M', targetId: 'm', draft: 'present' }, { mine: true, mapId: 'M', targetId: 'f', draft: 'missing' }, { mine: false, mapId: 'M', targetId: 'i' }]
  const plan = storylinePlan({ map, links, entries })
  assert.deepEqual(plan.map(item => [item.point.id, item.entry.id]), [['q', 'e1'], ['f', 'e2'], ['i', 'e3'], ['x', 'e4']])
  assert.equal(storylinePlan({ map, links, entries, limit: 2 }).length, 2)
})
