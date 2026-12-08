// SPDX-License-Identifier: AGPL-3.0-only
// Starting a project from a research map's storyline: the library sends a scaffold (the five sections with their
// points); Writer adds, to the main document only, one inert link marker per point with a one-line note naming it.
// Nothing is removed or reordered, no prose is written, and a note carries the point's type and label only (for a
// saved passage the library sends its paper's title as `note`, so a quote never enters the manuscript).
import { MAP_MARKER_LINE, headingsIn, headingInsertPoint, inComment } from './markers.mjs'
export const SCAFFOLD_POINT_LIMIT = 200
// id, the heading Writer adds, and the names (at the start of an existing heading, after any numbering) that count as it.
const SECTIONS = [
  ['introduction', 'Introduction', /^introduction\b/],
  ['related', 'Related work', /^(?:related works?|background|literature review|prior work)\b/],
  ['approach', 'Approach', /^(?:approach|methods?|methodology|proposed (?:method|approach))\b/],
  ['experiments', 'Experiments', /^(?:experiments?|experimental (?:results|evaluation|setup)|results|evaluation)\b/],
  ['conclusion', 'Conclusion', /^(?:conclusions?|discussion)\b/],
]
const BACK_MATTER = /^(?:acknowledge?ments?|references|appendix|appendices)\b/
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const TARGET = /^(?:question|answer|next|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/
const TYPES = { subquestion: 'Sub-question', evidence: 'Passage', next: 'Next check' }

// '% Motivation: Cities are heating up': always one comment line, at most 160 characters.
export function noteLine(type, label) {
  const name = TYPES[type] || (type[0].toUpperCase() + type.slice(1)).replace(/-/g, ' ')
  const text = String(label).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  return (text ? `% ${name}: ${text}` : `% ${name}`).slice(0, 160).trimEnd()
}

// The scaffold as Writer will use it, or null when it is not exactly the expected shape.
export function cleanScaffold(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const { mapId, revision, bibliography, sections } = input
  if (typeof mapId !== 'string' || !UUID.test(mapId) || !Number.isSafeInteger(revision) || typeof bibliography !== 'boolean' || !Array.isArray(sections) || sections.length > SECTIONS.length) return null
  const byId = new Map()
  let count = 0
  for (const section of sections) {
    if (!section || typeof section !== 'object' || !SECTIONS.some(([id]) => id === section.id) || byId.has(section.id) || !Array.isArray(section.points)) return null
    if ((count += section.points.length) > 1000) return null
    const points = []
    for (const point of section.points) {
      if (!point || typeof point !== 'object') return null
      const { targetId, type, label, text, version, note } = point
      if (note !== undefined && typeof note !== 'string') return null
      if (typeof targetId !== 'string' || !TARGET.test(targetId) || typeof type !== 'string' || !/^[a-z-]{1,40}$/.test(type) || typeof label !== 'string' || typeof text !== 'string' || text.length > 4000 || typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) return null
      points.push({ targetId, type, label: label.slice(0, 800), text, version, ...(note === undefined ? {} : { note: note.slice(0, 800) }) })
    }
    byId.set(section.id, points)
  }
  return { mapId, revision, bibliography, sections: SECTIONS.filter(([id]) => byId.has(id)).map(([id]) => ({ id, points: byId.get(id) })) }
}

const live = (text, pattern, before = text.length, from = 0) => { for (const match of text.matchAll(pattern)) if (match.index >= from && match.index < before && !inComment(text, match.index)) return match.index; return -1 }
const lineStart = (text, at) => { const start = text.lastIndexOf('\n', at - 1) + 1; return /^[ \t]*$/.test(text.slice(start, at)) ? start : at }

// -> { text, links: [{ linkId, sectionId, point }], dropped }. `blank` (a start with no template or copy): empty
// sections are still added, and so are the bibliography lines when the scaffold asks and the text has none.
// A section the text lacks is added before the next storyline section the text does have; with none after it, before
// the appendix, acknowledgments or bibliography, else before \end{document}. Never before \begin{document}.
export function scaffoldDocument(source, scaffold, { newId, blank = false }) {
  const text = String(source), endAt = live(text, /\\end\s*\{document\}/g), body = endAt < 0 ? text.length : endAt
  const begin = Math.max(0, live(text, /\\begin\s*\{document\}/g, body))
  const headings = headingsIn(text).filter(heading => heading.offset >= begin && heading.offset < body).map(heading => ({ ...heading, name: heading.title.toLowerCase().replace(/^[\divx]+[.):]?\s+/, '').replace(/\s+/g, ' ').trim() }))
  const found = new Map() // section id -> its first heading
  for (const heading of headings) { const id = SECTIONS.find(([, , names]) => names.test(heading.name))?.[0]; if (id && !found.has(id) && headingInsertPoint(text, heading.offset) !== null) found.set(id, heading) }
  const used = new Set(), links = [], inserts = new Map()
  const insert = (at, added) => inserts.set(at, (inserts.get(at) ?? '') + added)
  let dropped = 0
  const freshId = () => { for (;;) { const id = newId(); if (!used.has(id) && !text.includes(MAP_MARKER_LINE(id))) { used.add(id); return id } } }
  const backMatter = [live(text, /\\appendix\b|\\begin\s*\{appendices\}|\\bibliographystyle\s*\{|\\bibliography\s*\{|\\printbibliography|\\begin\s*\{thebibliography\}/g, body, begin), headings.find(heading => BACK_MATTER.test(heading.name))?.offset ?? -1].filter(at => at >= 0)
  const last = backMatter.length ? lineStart(text, Math.min(...backMatter)) : endAt >= 0 ? lineStart(text, endAt) : text.length
  const atEnd = added => insert(last, (last === text.length && endAt < 0 && text && !text.endsWith('\n') && !inserts.has(last) ? '\n' : '') + added)
  scaffold.sections.forEach(({ id, points }) => {
    const [, title] = SECTIONS.find(([key]) => key === id), seen = new Set(), lines = []
    for (const point of points) {
      if (seen.has(point.targetId)) continue
      seen.add(point.targetId)
      if (links.length >= SCAFFOLD_POINT_LIMIT) { dropped++; continue }
      const linkId = freshId()
      links.push({ linkId, sectionId: id, point })
      lines.push(MAP_MARKER_LINE(linkId), noteLine(point.type, point.note ?? point.label))
    }
    const own = found.get(id)
    if (own) { if (lines.length) insert(headingInsertPoint(text, own.offset), '\n' + lines.join('\n')); return }
    if (!lines.length && !blank) return
    const added = `\\section{${title}}\n` + lines.map(line => line + '\n').join('') + (blank ? '\n' : '')
    const order = SECTIONS.map(([key]) => key), next = order.slice(order.indexOf(id) + 1).map(key => found.get(key)).find(Boolean)
    if (next) insert(lineStart(text, next.offset), added); else atEnd(added)
  })
  const hasBibliography = live(text, /\\(?:bibliography|addbibresource)\s*\{|\\printbibliography|\\begin\s*\{thebibliography\}/g) >= 0
  if (blank && scaffold.bibliography && !hasBibliography) atEnd('\\bibliographystyle{plain}\n\\bibliography{references}\n')
  let out = text
  for (const [at, added] of [...inserts].sort((a, b) => b[0] - a[0])) out = out.slice(0, at) + added + out.slice(at)
  return { text: out, links, dropped }
}

// deps: { readSources(projectId) -> { documents, rootDocumentId }, setDocument(projectId, docId, userId, lines), links(), newId }
// -> apply({ projectId, userId, accountId, scaffold, blank }) -> { linked, dropped }. The document is written first, so a
// stored link always has its marker; a link whose row could not be stored is an unlinked comment line.
export function createScaffoldApplier({ readSources, setDocument, links, newId }) {
  return async ({ projectId, userId, accountId, scaffold, blank }) => {
    const snapshot = await readSources(projectId)
    const main = snapshot.rootDocumentId && snapshot.documents.find(document => document.id === snapshot.rootDocumentId)
    if (!main) throw new Error('No TeX main document.')
    const made = scaffoldDocument(main.text, scaffold, { newId, blank })
    if (made.text !== String(main.text)) await setDocument(projectId, main.id, userId, made.text.split('\n'))
    const store = await links()
    for (const { linkId, point } of made.links) await store.record({ projectId, linkId, accountId, userId, mapId: scaffold.mapId, targetId: point.targetId, targetType: point.type, label: point.label, version: point.version, revision: scaffold.revision, snapshot: point.text })
    return { linked: made.links.length, dropped: made.dropped }
  }
}
