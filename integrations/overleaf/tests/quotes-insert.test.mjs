import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanQuote, quoteInsertion, findQuoteMarkers, usesCsquotes, newAnchorId, ANCHOR, frameAt } from '../module/quotes/insert.mjs'

test('PDF text is cleaned: ligatures, hyphenation breaks, whitespace', () => {
  assert.equal(cleanQuote('The ﬁrst  learn-\n ing step\u00ad is ﬂat.'), 'The first learning step is flat.')
  assert.equal(cleanQuote('state-of-the-art'), 'state-of-the-art', 'real hyphens stay')
  assert.equal(cleanQuote('“smart” quotes'), '“smart” quotes')
})

test('the insertion is escaped, never comments out the rest of a line and ends with a marker line', () => {
  const quote = 'Cost fell 50% & rose_again by $3 {fast} ~ ^ \\ #1'
  const at = quoteInsertion({ quote, key: 'he2016deep', anchorId: 'abcd2345', lineStart: false, csquotes: false })
  assert.ok(at.startsWith('\n'), 'mid-line insertion starts on its own line')
  assert.ok(at.endsWith('% litralib:quote abcd2345\n'))
  assert.equal(at, "\n``Cost fell 50\\% \\& rose\\_again by \\$3 \\{fast\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{} \\#1''~\\cite{he2016deep}\n% litralib:quote abcd2345\n")
  const lines = at.split('\n').filter(Boolean)
  assert.ok(!/(^|[^\\])%/.test(lines[0]), 'no unescaped % on the quote line, so the \\cite stays active')
  assert.equal(quoteInsertion({ quote: 'x', key: 'k', anchorId: 'abcd2345', lineStart: true, csquotes: true }), '\\enquote{x}~\\cite{k}\n% litralib:quote abcd2345\n')
  assert.equal(quoteInsertion({ quote: 'x', key: 'k', anchorId: 'abcd2345', lineStart: false, lineEnd: true }), "\n``x''~\\cite{k}\n% litralib:quote abcd2345", 'at a line end the existing line break follows')
  assert.equal(quoteInsertion({ quote: 'x', key: 'k', anchorId: 'abcd2345', lineStart: true, lineEnd: true }), "``x''~\\cite{k}\n% litralib:quote abcd2345", 'an empty line becomes the quote')
})

test('PDF page and note are opt-in and labelled; a note is comment lines only', () => {
  const at = quoteInsertion({ quote: 'x', key: 'k', anchorId: 'abcd2345', lineStart: true, csquotes: false, page: 7, includePage: true, note: 'my reading:\nsee 50% case', includeNote: true })
  assert.equal(at, "``x''~\\cite[PDF p.~7]{k}\n% Note: my reading:\n% see 50% case\n% litralib:quote abcd2345\n")
  assert.equal(quoteInsertion({ quote: 'x', key: 'k', anchorId: 'abcd2345', lineStart: true, csquotes: false, page: 7, note: 'private' }), "``x''~\\cite{k}\n% litralib:quote abcd2345\n", 'neither without asking')
})

test('bad input is refused', () => {
  for (const input of [{ quote: '', key: 'k', anchorId: 'abcd2345' }, { quote: 'x', key: 'a b', anchorId: 'abcd2345' }, { quote: 'x', key: 'k', anchorId: 'nope' }, { quote: 'x'.repeat(6001), key: 'k', anchorId: 'abcd2345' }])
    assert.throws(() => quoteInsertion({ lineStart: true, ...input }))
})

test('markers are found per document with offsets; csquotes detection ignores comments', () => {
  const snapshot = { documents: [
    { id: 'a'.repeat(24), path: 'main.tex', version: 3, text: 'Intro\n``x\'\'~\\cite{k}\n% litralib:quote abcd2345\nmore % litralib:quote zzzz2345 inline is not a marker\n' },
    { id: 'b'.repeat(24), path: 'sec.tex', version: 1, text: '% litralib:quote abcd2345\n% litralib:quote qrst2345\n' },
  ] }
  const markers = findQuoteMarkers(snapshot)
  assert.deepEqual(markers.get('abcd2345').map(item => item.path), ['main.tex', 'sec.tex'])
  assert.equal(markers.get('abcd2345')[0].from, snapshot.documents[0].text.indexOf('% litralib:quote abcd2345'))
  assert.equal(markers.has('zzzz2345'), false)
  assert.equal(markers.get('qrst2345').length, 1)
  assert.equal(usesCsquotes({ documents: [{ path: 'main.tex', text: '% \\usepackage{csquotes}\n\\usepackage[style=american]{babel,csquotes}' }] }), true)
  assert.equal(usesCsquotes({ documents: [{ path: 'main.tex', text: '% \\usepackage{csquotes}\n' }] }), false)
  assert.match(newAnchorId(), ANCHOR)
})

test('framing at the exact insert position keeps the marker on its own line wherever the cursor ended up', () => {
  const body = "``x''~\\cite{k}\n% litralib:quote abcd2345", text = 'First line here.\nSecond\n'
  const insert = (at) => text.slice(0, at) + frameAt(body, text, at) + text.slice(at)
  assert.equal(insert(6), "First \n``x''~\\cite{k}\n% litralib:quote abcd2345\nline here.\nSecond\n", 'mid-line: the rest of the line moves below the marker')
  assert.equal(insert(16), "First line here.\n``x''~\\cite{k}\n% litralib:quote abcd2345\nSecond\n", 'line end: no blank line')
  assert.equal(insert(17), "First line here.\n``x''~\\cite{k}\n% litralib:quote abcd2345\nSecond\n", 'line start')
  assert.equal(insert(0), "``x''~\\cite{k}\n% litralib:quote abcd2345\nFirst line here.\nSecond\n", 'document start')
  assert.equal(insert(text.length), text + "``x''~\\cite{k}\n% litralib:quote abcd2345", 'document end')
  for (let at = 0; at <= text.length; at++) for (const line of insert(at).split('\n')) if (line.includes('litralib:quote')) assert.match(line, /^% litralib:quote abcd2345$/, 'marker alone on its line at ' + at)
})
