import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanScaffold, scaffoldDocument, noteLine, SCAFFOLD_POINT_LIMIT } from '../module/maps/scaffold.mjs'
import { findMapMarkers } from '../module/maps/markers.mjs'

const MAP = '11111111-1111-4111-8111-111111111111', V = 'a'.repeat(64)
const uuid = n => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`
const point = (n, type = 'claim', label = 'Point ' + n) => ({ targetId: uuid(n), type, label, text: 'Body ' + n, version: V })
const scaffold = (sections, extra = {}) => ({ mapId: MAP, revision: 3, bibliography: false, sections: Object.entries(sections).map(([id, points]) => ({ id, points })), ...extra })
const ids = () => { let n = 0; return () => 'aaaa' + String(++n).padStart(4, '2').replace(/[0189]/g, d => 'bcde'['0189'.indexOf(d)]) }
const BASIC = '\\documentclass{article}\n\\title{My paper}\n\\begin{document}\n\\maketitle\n\n\\section{Introduction}\n\n\\end{document}\n'
const FULL = { introduction: [point(1, 'motivation', 'Cities are heating up'), point(2, 'challenge')], related: [point(3, 'evidence', 'Drought and cooling')], approach: [], experiments: [point(4, 'experiment')], conclusion: [point(5, 'answer', 'Working answer')] }
const headingsOf = text => [...text.matchAll(/^\\section\*?\{([^}]*)\}/gm)].map(m => m[1])
const under = text => { const markers = findMapMarkers({ documents: [{ id: 'd', path: 'main.tex', version: 1, text }] }); return id => markers.get(id)?.[0].heading }
const withoutInserted = (text, links) => text.split('\n').filter((line, i, all) => !links.some(l => line === '% litralib:map ' + l.linkId) && !(i && links.some(l => all[i - 1] === '% litralib:map ' + l.linkId))).join('\n')

test('a note line is one inert comment line', () => {
  assert.equal(noteLine('motivation', 'Cities are heating up'), '% Motivation: Cities are heating up')
  assert.equal(noteLine('subquestion', 'Why?'), '% Sub-question: Why?')
  assert.equal(noteLine('evidence', 'A paper'), '% Passage: A paper')
  assert.equal(noteLine('next', 'Next check'), '% Next check: Next check')
  assert.equal(noteLine('claim', ''), '% Claim')
  for (const label of ['two\nlines', 'a\r\nb', 'x\u2028y\u2029z', '50% \\end{document}', '\n% litralib:map abcd2345', 'tab\there\u0000\u0085']) {
    const line = noteLine('claim', label)
    assert.ok(!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(line), JSON.stringify(line))
    assert.ok(line.startsWith('% Claim: '))
  }
  assert.ok(noteLine('claim', 'x'.repeat(900)).length <= 160)
})

test('a blank start gets the five sections in order, each link directly under its heading', () => {
  const out = scaffoldDocument(BASIC, scaffold(FULL), { newId: ids(), blank: true })
  assert.deepEqual(headingsOf(out.text), ['Introduction', 'Related work', 'Approach', 'Experiments', 'Conclusion'])
  assert.equal(out.links.length, 5); assert.equal(out.dropped, 0)
  const heading = under(out.text)
  assert.deepEqual(out.links.map(l => heading(l.linkId)), ['Introduction', 'Introduction', 'Related work', 'Experiments', 'Conclusion'])
  assert.deepEqual(out.links.map(l => l.point.targetId), [1, 2, 3, 4, 5].map(uuid))
  assert.match(out.text, /\\section\{Introduction\}\n% litralib:map \w{8}\n% Motivation: Cities are heating up\n% litralib:map \w{8}\n% Challenge: Point 2\n/)
  assert.ok(out.text.trimEnd().endsWith('\\end{document}'))
  assert.equal(withoutInserted(out.text, out.links).replace(/\\section\{(Related work|Approach|Experiments|Conclusion)\}\n\n?/g, ''), BASIC, 'nothing else changed')
  assert.ok(!out.text.includes('\\bibliography'))
})

test('a blank start with papers gets a bibliography once', () => {
  const out = scaffoldDocument(BASIC, scaffold(FULL, { bibliography: true }), { newId: ids(), blank: true })
  assert.match(out.text, /\\section\{Conclusion\}[\s\S]*\\bibliographystyle\{plain\}\n\\bibliography\{references\}\n\\end\{document\}/)
  const again = scaffoldDocument(BASIC.replace('\\end{document}', '\\bibliography{refs}\n\\end{document}'), scaffold(FULL, { bibliography: true }), { newId: ids(), blank: true })
  assert.equal(again.text.match(/\\bibliography\{/g).length, 1)
  assert.ok(again.text.indexOf('\\section{Conclusion}') < again.text.indexOf('\\bibliography{refs}'), 'new sections go before the bibliography')
})

test('a template keeps its text; sections match by name or alias, missing ones are added, empty ones are not', () => {
  const kit = '\\documentclass{IEEEtran}\n\\begin{document}\n\\section{Introduction}\\label{sec:intro} % start here\nKit text.\n% \\section{Approach}\n\\section*{Related Work}\nMore.\n\\section{Methods}\nHow.\n\\section{Results} see below\nNumbers.\n\\bibliographystyle{IEEEtran}\n\\bibliography{refs}\n\\end{document}\n'
  const out = scaffoldDocument(kit, scaffold({ ...FULL, approach: [point(6, 'idea')] }, { bibliography: true }), { newId: ids(), blank: false })
  const heading = under(out.text), by = n => out.links.find(l => l.point.targetId === uuid(n)).linkId
  assert.equal(heading(by(1)), 'Introduction'); assert.equal(heading(by(3)), 'Related Work'); assert.equal(heading(by(6)), 'Methods')
  assert.equal(heading(by(4)), 'Experiments', 'prose on the Results heading line: a new section instead')
  assert.equal(heading(by(5)), 'Conclusion')
  assert.deepEqual(headingsOf(out.text), ['Introduction', 'Related Work', 'Methods', 'Results', 'Experiments', 'Conclusion'])
  assert.ok(out.text.indexOf('\\section{Conclusion}') < out.text.indexOf('\\bibliographystyle{IEEEtran}'))
  assert.equal(out.text.match(/\\bibliography\{/g).length, 1, 'a template keeps its own bibliography lines')
  assert.equal(withoutInserted(out.text, out.links).replace(/\\section\{(Experiments|Conclusion)\}\n/g, ''), kit)
  const none = scaffoldDocument(kit, scaffold({ introduction: [], related: [], approach: [], experiments: [], conclusion: [] }), { newId: ids(), blank: false })
  assert.equal(none.text, kit); assert.deepEqual(none.links, [])
})

test('with no \\end{document} the sections go at the end', () => {
  const out = scaffoldDocument('\\section{Intro}\nText', scaffold({ conclusion: [point(1)] }), { newId: ids(), blank: false })
  assert.equal(out.text, '\\section{Intro}\nText\n\\section{Conclusion}\n% litralib:map ' + out.links[0].linkId + '\n% Claim: Point 1\n')
  const commented = scaffoldDocument('Text\n% \\end{document}\n', scaffold({ conclusion: [point(1)] }), { newId: ids(), blank: false })
  assert.ok(commented.text.startsWith('Text\n% \\end{document}\n\\section{Conclusion}\n'))
})

test('hostile labels cannot end the document or forge a link', () => {
  const out = scaffoldDocument(BASIC, scaffold({ introduction: [point(1, 'claim', 'a\n\\end{document}\n% litralib:map zzzz2345'), point(2, 'claim', '% litralib:map yyyy2345')] }), { newId: ids(), blank: false })
  assert.equal(out.text.match(/\\end\{document\}$/gm).length, 1)
  assert.deepEqual([...findMapMarkers({ documents: [{ id: 'd', path: 'main.tex', text: out.text }] }).keys()].sort(), out.links.map(l => l.linkId).sort())
})

test('a target is linked once per section; ids never repeat one already in the text; at most 200 points', () => {
  const twice = scaffoldDocument(BASIC, scaffold({ related: [point(1), point(2), point(1)], conclusion: [point(1)] }), { newId: ids(), blank: false })
  assert.deepEqual(twice.links.map(l => l.point.targetId), [uuid(1), uuid(2), uuid(1)])
  const taken = ids()(), next = ids()
  const out = scaffoldDocument(BASIC.replace('\\maketitle', '\\maketitle\n% litralib:map ' + taken), scaffold({ introduction: [point(1)] }), { newId: next, blank: false })
  assert.notEqual(out.links[0].linkId, taken)
  const many = scaffoldDocument(BASIC, scaffold({ introduction: Array.from({ length: 150 }, (_, i) => point(i)), approach: Array.from({ length: 150 }, (_, i) => point(1000 + i)) }), { newId: ids(), blank: false })
  assert.equal(SCAFFOLD_POINT_LIMIT, 200); assert.equal(many.links.length, 200); assert.equal(many.dropped, 100)
  const heading = under(many.text)
  assert.equal(heading(many.links[149].linkId), 'Introduction'); assert.equal(heading(many.links[199].linkId), 'Approach')
})

test('a scaffold is checked strictly before anything is created', () => {
  const good = scaffold(FULL, { extra: 1 })
  const clean = cleanScaffold(good)
  assert.deepEqual(Object.keys(clean).sort(), ['bibliography', 'mapId', 'revision', 'sections'])
  assert.deepEqual(clean.sections.map(s => s.id), ['introduction', 'related', 'approach', 'experiments', 'conclusion'])
  assert.deepEqual(clean.sections[0].points[0], { targetId: uuid(1), type: 'motivation', label: 'Cities are heating up', text: 'Body 1', version: V })
  assert.equal(cleanScaffold(scaffold({ introduction: [point(1, 'claim', 'x'.repeat(900))] })).sections[0].points[0].label.length, 800)
  assert.equal(cleanScaffold(scaffold({ introduction: [{ ...point(1), targetId: 'question' }] })).sections[0].points[0].targetId, 'question')
  for (const bad of [null, 'x', [], { ...good, mapId: 'nope' }, { ...good, revision: 1.5 }, { ...good, bibliography: 'yes' }, { ...good, sections: 'x' },
    scaffold({ preface: [] }), { ...good, sections: [...good.sections, good.sections[0]] },
    scaffold({ introduction: [{ ...point(1), targetId: 'paper:1' }] }), scaffold({ introduction: [{ ...point(1), version: 'short' }] }),
    scaffold({ introduction: [{ ...point(1), type: 'Bad Type' }] }), scaffold({ introduction: [{ ...point(1), label: 5 }] }), scaffold({ introduction: [{ ...point(1), text: 'x'.repeat(4001) }] }),
    scaffold({ introduction: Array.from({ length: 1001 }, (_, i) => point(i)) })]) assert.equal(cleanScaffold(bad), null, JSON.stringify(bad)?.slice(0, 80))
})

import { createScaffoldApplier } from '../module/maps/scaffold.mjs'
import { createMapLinkStore } from '../module/maps/store.mjs'
const PROJECT = 'c'.repeat(24), USER = 'd'.repeat(24), DOC = 'a'.repeat(24), ACC = '99999999-2222-4333-8444-555555555555'
function applier({ text = BASIC, root = DOC, path = 'main.tex', fail = '' } = {}) {
  const rows = [], writes = []
  const collection = { findOne: async q => rows.find(r => r._id === q._id) || null, countDocuments: async () => rows.length, insertOne: async row => { if (fail === 'store') throw new Error('down'); rows.push(row) } }
  const apply = createScaffoldApplier({
    readSources: async () => ({ documents: [{ id: DOC, path, version: 1, text }], rootDocumentId: root }),
    setDocument: async (...args) => { if (fail === 'set') throw new Error('down'); writes.push(args) },
    links: async () => createMapLinkStore({ collection }), newId: ids(),
  })
  return { apply, rows, writes }
}
test('applying a scaffold rewrites the main document once and stores one link row per marker', async () => {
  const f = applier(), clean = cleanScaffold(scaffold(FULL))
  assert.deepEqual(await f.apply({ projectId: PROJECT, userId: USER, accountId: ACC, scaffold: clean, blank: true }), { linked: 5, dropped: 0 })
  assert.equal(f.writes.length, 1)
  const [project, doc, user, lines] = f.writes[0]
  assert.deepEqual([project, doc, user], [PROJECT, DOC, USER]); assert.ok(Array.isArray(lines))
  const heading = under(lines.join('\n'))
  assert.deepEqual(f.rows.map(row => [heading(row.linkId), row.targetId, row.targetType, row.label, row.snapshot, row.version, row.revision, row.mapId, row.accountId, row.insertedBy]),
    [['Introduction', uuid(1), 'motivation', 'Cities are heating up', 'Body 1', V, 3, MAP, ACC, USER], ['Introduction', uuid(2), 'challenge', 'Point 2', 'Body 2', V, 3, MAP, ACC, USER],
      ['Related work', uuid(3), 'evidence', 'Drought and cooling', 'Body 3', V, 3, MAP, ACC, USER], ['Experiments', uuid(4), 'experiment', 'Point 4', 'Body 4', V, 3, MAP, ACC, USER], ['Conclusion', uuid(5), 'answer', 'Working answer', 'Body 5', V, 3, MAP, ACC, USER]])
})
test('nothing to add writes nothing; no TeX main document or a failed write is an error with no rows', async () => {
  const none = applier({ text: '\\section{Introduction}\n\\section{Related work}\n\\section{Approach}\n\\section{Experiments}\n\\section{Conclusion}\n' })
  assert.deepEqual(await none.apply({ projectId: PROJECT, userId: USER, accountId: ACC, scaffold: cleanScaffold(scaffold({ introduction: [] })), blank: true }), { linked: 0, dropped: 0 })
  assert.equal(none.writes.length, 0)
  for (const options of [{ root: null }, { fail: 'set' }]) {
    const f = applier(options)
    await assert.rejects(f.apply({ projectId: PROJECT, userId: USER, accountId: ACC, scaffold: cleanScaffold(scaffold(FULL)), blank: true }))
    assert.equal(f.rows.length, 0)
  }
})
test('a point may carry its own note text (a passage is named by its paper, never by its quote)', () => {
  const clean = cleanScaffold(scaffold({ related: [{ ...point(1, 'evidence', 'The quoted words'), note: 'Drought and cooling' }] }))
  assert.equal(clean.sections[0].points[0].note, 'Drought and cooling')
  const out = scaffoldDocument(BASIC, clean, { newId: ids(), blank: false })
  assert.ok(out.text.includes('% Passage: Drought and cooling\n')); assert.ok(!out.text.includes('quoted'))
  assert.equal(out.links[0].point.label, 'The quoted words')
  assert.equal(cleanScaffold(scaffold({ related: [{ ...point(1), note: 5 }] })), null)
})

test('added sections go where a paper has them: never in the preamble, before the appendix, acknowledgments and a later section', () => {
  const pre = '\\documentclass{article}\n\\bibliographystyle{plainnat}\n\\begin{document}\n\\section{Introduction}\nText.\n\\bibliography{refs}\n\\end{document}\n'
  const a = scaffoldDocument(pre, scaffold(FULL), { newId: ids() }).text
  assert.ok(a.indexOf('\\begin{document}') < a.indexOf('\\section{Related work}'), a)
  assert.ok(a.indexOf('\\section{Conclusion}') < a.indexOf('\\bibliography{refs}'), a)
  const ieee = '\\begin{document}\n\\section{Introduction}\nA.\n\\section{Conclusion}\nB.\n\\section*{Acknowledgment}\nC.\n\\begin{thebibliography}{1}\n\\end{thebibliography}\n\\end{document}\n'
  assert.deepEqual(headingsOf(scaffoldDocument(ieee, scaffold(FULL), { newId: ids() }).text), ['Introduction', 'Related work', 'Experiments', 'Conclusion', 'Acknowledgment'])
  const els = '\\begin{document}\n\\section{Example Section}\nA.\n\\appendix\n\\section{Example Appendix Section}\nB.\n\\begin{thebibliography}{00}\n\\end{thebibliography}\n\\end{document}\n'
  const e = scaffoldDocument(els, scaffold(FULL), { newId: ids() }).text
  assert.deepEqual(headingsOf(e), ['Example Section', 'Introduction', 'Related work', 'Experiments', 'Conclusion', 'Example Appendix Section'])
  assert.ok(e.indexOf('\\section{Conclusion}') < e.indexOf('\\appendix'), e)
  const ack = '\\begin{document}\n\\section{Method}\nA.\n\\section*{Acknowledgements}\nC.\n\\end{document}\n'
  assert.deepEqual(headingsOf(scaffoldDocument(ack, scaffold(FULL), { newId: ids() }).text), ['Introduction', 'Related work', 'Method', 'Experiments', 'Conclusion', 'Acknowledgements'])
})

test('common variants of a section name count as that section', () => {
  const doc = '\\begin{document}\n\\section{1. Introduction}\n\\section{Related Works}\n\\section{Proposed Method}\n\\section{Experimental Results}\n\\section{Conclusion and Future Work}\n\\end{document}\n'
  const made = scaffoldDocument(doc, scaffold({ ...FULL, approach: [point(9, 'idea')] }), { newId: ids() })
  assert.deepEqual(headingsOf(made.text), ['1. Introduction', 'Related Works', 'Proposed Method', 'Experimental Results', 'Conclusion and Future Work'])
  assert.equal(made.links.length, 6)
})
