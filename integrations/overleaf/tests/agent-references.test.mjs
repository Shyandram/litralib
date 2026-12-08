// Which library papers go with a Writer Agent request: up to 6 citation keys linked to library papers, in this order:
// those cited in the selected passage, those the request names that are in the .bib, those of the passage's section.
import test from 'node:test'
import assert from 'node:assert/strict'
import { pickReferences, REFERENCE_LIMIT } from '../module/agent/references.mjs'
import { buildOutline } from '../module/agent/outline.mjs'

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const linked = keys => keys.map((key, n) => ({ key, paperId: id(n + 1) }))
const main = '\\section{Intro}\nAs shown \\cite{a,b}.\nMore \\cite{c}.\n\\section{Other}\n\\cite{e}'
const outline = buildOutline([{ path: 'main.tex', text: main }], 'main.tex')
const passage = { path: 'main.tex', startLine: 2, endLine: 2, text: 'As shown \\cite{a,b}.' }

test('passage citations first, then request keys in the .bib, then the section', () => {
  const links = linked(['a', 'b', 'c', 'd', 'e', 'x'])
  const picked = pickReferences({ passage, request: 'Compare with d please, and z.', outline, bibKeys: new Set(['a', 'b', 'c', 'd', 'e']), links })
  assert.deepEqual(picked.map(item => item.key), ['a', 'b', 'd', 'c'])
  assert.deepEqual(picked[0], { key: 'a', paperId: id(1) })
})

test('only linked keys; at most 6; no passage means request keys only; comments ignored', () => {
  const many = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']
  const text = `\\cite{${many.join(',')}}`
  const picked = pickReferences({ passage: { path: 'main.tex', startLine: 1, text }, request: '', outline, bibKeys: new Set(many), links: linked(many) })
  assert.equal(picked.length, REFERENCE_LIMIT)
  assert.deepEqual(pickReferences({ passage, request: '', outline, bibKeys: new Set(['a']), links: linked(['b']) }).map(item => item.key), ['b'], 'a is not linked')
  assert.deepEqual(pickReferences({ passage: null, request: 'Use a, and (b).', outline, bibKeys: new Set(['a', 'b', 'c']), links: linked(['a', 'b', 'c']) }).map(item => item.key), ['a', 'b'])
  assert.deepEqual(pickReferences({ passage: null, request: 'Use q.', outline, bibKeys: new Set(['a']), links: linked(['q']) }), [], 'q is linked but not in the .bib')
  assert.deepEqual(pickReferences({ passage: { path: 'x.tex', startLine: 1, text: 'Hi % \\cite{a}' }, request: '', outline, bibKeys: new Set(['a']), links: linked(['a']) }), [])
  assert.deepEqual(pickReferences({ passage, request: 'a', outline, bibKeys: new Set(['a']), links: [] }), [])
})
