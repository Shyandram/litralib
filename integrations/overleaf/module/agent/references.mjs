// SPDX-License-Identifier: AGPL-3.0-only
// The library papers that go with a Writer Agent request (the library writes them as .litralib/papers/ notes): up to
// 6 citation keys that are linked to a library paper, in this order: keys cited in the selected passage, keys the
// request names that are in the .bib, then the keys of the passage's section. Without a passage only the request counts.
import { CITES, stripComment } from '../references/plan.mjs'
import { sectionAt } from './outline.mjs'

export const REFERENCE_LIMIT = 6
const keysIn = text => [...text.split('\n').map(stripComment).join('\n').matchAll(CITES)].flatMap(match => match[1].split(',').map(key => key.trim()).filter(key => key && key !== '*'))
const WORDS = /[^\s,;{}()"'`]+/g

export function pickReferences({ passage = null, request = '', outline = null, bibKeys = new Set(), links = [] }) {
  const paper = new Map()
  for (const link of links ?? []) if (link && typeof link.key === 'string' && typeof link.paperId === 'string' && !paper.has(link.key)) paper.set(link.key, link.paperId)
  const words = String(request).match(WORDS) ?? []
  const named = words.flatMap(word => [word, word.replace(/[.:!?]+$/, '')]).filter(word => bibKeys.has(word))
  const candidates = passage
    ? [...keysIn(passage.text ?? ''), ...named, ...(sectionAt(outline, passage.path, passage.startLine)?.keys ?? [])]
    : named
  const picked = []
  for (const key of candidates) {
    if (picked.length >= REFERENCE_LIMIT) break
    if (paper.has(key) && !picked.some(item => item.key === key)) picked.push({ key, paperId: paper.get(key) })
  }
  return picked
}
