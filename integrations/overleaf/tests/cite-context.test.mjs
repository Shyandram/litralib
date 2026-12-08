import test from 'node:test'
import assert from 'node:assert/strict'
import { citeQueryAt, firstAuthor } from '../module/references/cite-context.mjs'
test('finds the citation being typed inside \\cite variants, after the last comma', () => {
  assert.deepEqual(citeQueryAt('As shown \\cite{resid'), { query: 'resid' })
  assert.deepEqual(citeQueryAt('\\citep[see][p.~3]{he2016deep, deep resid'), { query: 'deep resid' })
  assert.deepEqual(citeQueryAt('\\parencite*{a,'), { query: '' })
  assert.deepEqual(citeQueryAt('\\nocite{x'), { query: 'x' })
  for (const outside of ['\\cite{a} then', '\\ref{fig', 'plain text', '\\cite{a\\b']) assert.equal(citeQueryAt(outside), null, outside)
  assert.equal(citeQueryAt('\\cite{' + 'x'.repeat(101)), null)
})
test('first author surname from either name order', () => {
  assert.equal(firstAuthor('Kaiming He and Xiangyu Zhang'), 'He')
  assert.equal(firstAuthor('Halvorsen, Ines and Lin, A.'), 'Halvorsen')
  assert.equal(firstAuthor(''), '')
})
