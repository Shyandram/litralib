// SPDX-License-Identifier: AGPL-3.0-only
// The Argument panel's working-out, kept free of the editor and the network: which section the cursor is in, which
// research map a project argues from, and that map's storyline joined with the paper's own section links.
import { headingsIn } from './markers.mjs'
const MARKER = /^% litralib:map ([a-z2-7]{8})[ \t]*$/gm

const BODY = /^[^%\n]*?\\begin\{document\}/m
// The nearest sectioning command at or above `offset` (comments are skipped) and the link markers between it and
// the next one. null before the first heading, and anywhere in the preamble. A heading whose title holds a macro
// parameter (#1) is part of a definition, not a section. `index` counts the headings before it.
export function cursorSection(text, offset) {
  if (typeof text !== 'string' || !Number.isSafeInteger(offset) || offset < 0) return null
  const body = BODY.exec(text), start = body ? body.index + body[0].length : 0
  if (offset < start) return null
  const headings = headingsIn(text).filter(heading => heading.offset >= start && !heading.title.includes('#'))
  const index = headings.findLastIndex(heading => heading.offset <= offset)
  if (index < 0) return null
  const { title, offset: from } = headings[index], end = headings[index + 1]?.offset ?? text.length
  return { title, index, offset: from, end, linkIds: [...text.slice(from, end).matchAll(MARKER)].map(match => match[1]) }
}

// Whether `now` is the heading `before` was: the same title in the same place among the file's headings.
export function sameSection(before, now) {
  return Boolean(before && now && before.title === now.title && before.index === now.index)
}

// The map most of the viewer's own links point to; the first seen wins a tie. Links to a map (or part) that is gone
// count only when there is nothing else. '' with no own links.
export function projectMap(links) {
  const own = (links || []).filter(link => link.mine && link.mapId), live = own.filter(link => link.state !== 'gone')
  const count = new Map()
  for (const link of live.length ? live : own) count.set(link.mapId, (count.get(link.mapId) || 0) + 1)
  let best = ''
  for (const [id, n] of count) if (!best || n > count.get(best)) best = id
  return best
}

const WORST = ['outdated', 'unknown', 'current']
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
// A passage the map keeps from one of the owner's highlights, which the panel can quote with its citation.
export function quoteRef(value) {
  if (!value || typeof value !== 'object' || !UUID.test(value.paperId) || !UUID.test(value.annotationId)) return null
  return { paperId: value.paperId.toLowerCase(), annotationId: value.annotationId.toLowerCase(), page: Number.isSafeInteger(value.page) && value.page > 0 ? value.page : null }
}
// map: the library's own-map answer ({ id, targets, storyline }); links: the paper's link list.
export function argumentView({ map, links }) {
  const own = (links || []).filter(link => link.mine && link.mapId === map?.id && link.draft !== 'missing' && link.where?.length)
  const targets = new Map((map?.targets || []).map(target => [target.id, target])), counted = new Set()
  const sections = (map?.storyline || []).map(section => ({
    id: section.id, title: section.title,
    points: (section.points || []).filter(point => targets.has(point.id)).map(point => {
      const target = targets.get(point.id), mine = own.filter(link => link.targetId === point.id)
      counted.add(point.id)
      return {
        id: target.id, type: target.type, label: target.label, text: target.text, note: point.note || '', quote: quoteRef(point.quote),
        state: WORST.find(state => mine.some(link => link.state === state)) || '',
        written: mine.map(link => ({ linkId: link.linkId, heading: link.heading, documentId: link.where[0].documentId, from: link.where[0].from })),
      }
    }),
  }))
  const points = new Map(sections.flatMap(section => section.points).map(point => [point.id, point]))
  return {
    sections, total: points.size, written: [...points.values()].filter(point => point.written.length).length,
    attention: own.filter(link => link.state === 'outdated' || link.state === 'gone'),
  }
}

const TYPE = { question: 'Question', answer: 'Answer', next: 'Next steps', subquestion: 'Sub-question', evidence: 'Finding' }
// What a kind of map point is called in the panel.
export function typeName(type) {
  if (typeof type !== 'string' || !type) return 'Point'
  return Object.hasOwn(TYPE, type) ? TYPE[type] : type[0].toUpperCase() + type.slice(1)
}

// "Link the storyline": which heading of the draft each storyline section goes under, by its usual names. Shallowest
// heading first, then the earliest; a heading takes one section; appendices and starred headings are skipped.
// storyline: [{ id, title, points }]; entries: outline entries ({ id, title, depth, appendix?, starred?, definition })
// of .tex files. -> Map(sectionId -> entry)
const SECTION_NAMES = {
  introduction: /\b(introduction|overview)\b/i,
  related: /\b(related|background|prior work|literature)\b/i,
  approach: /\b(method|methods|methodology|approach|proposed|framework)\b/i,
  experiments: /\b(experiments?|evaluation|results)\b/i,
  conclusion: /\b(conclusions?|discussion|summary)\b/i,
}
export function matchSections(storyline, entries) {
  const found = new Map(), used = new Set()
  const candidates = (entries || []).filter(entry => entry && !entry.appendix && !entry.starred && /\.(tex|ltx)$/i.test(entry.definition?.path || ''))
    .map((entry, index) => ({ entry, index })).sort((a, b) => a.entry.depth - b.entry.depth || a.index - b.index)
  for (const section of storyline || []) {
    const name = SECTION_NAMES[section.id]
    const hit = name && candidates.find(({ entry }) => !used.has(entry.id) && name.test(entry.title || ''))
    if (hit) { found.set(section.id, hit.entry); used.add(hit.entry.id) }
  }
  return found
}
// The links "Link the storyline" makes: each point of a matched section that has no link of yours to this map yet,
// in storyline order, at most `limit`. links: the paper's link list. -> [{ point: { id, label, type }, entry }]
export function storylinePlan({ map, links, entries, limit = 60 }) {
  const targets = new Map((map?.targets || []).map(target => [target.id, target]))
  const linked = new Set((links || []).filter(link => link.mine && link.mapId === map?.id && link.draft !== 'missing').map(link => link.targetId))
  const matched = matchSections(map?.storyline, entries), plan = [], seen = new Set()
  for (const section of map?.storyline || []) {
    const entry = matched.get(section.id)
    if (!entry) continue
    for (const point of section.points || []) {
      const target = targets.get(point.id)
      if (!target || linked.has(point.id) || seen.has(point.id) || plan.length >= limit) continue
      seen.add(point.id); plan.push({ point: { id: target.id, label: target.label, type: target.type }, entry })
    }
  }
  return plan
}
