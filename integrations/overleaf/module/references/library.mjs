// SPDX-License-Identifier: AGPL-3.0-only
// Private library reference reads for a signed-in account (POST /api/writing/library, shared sign-in secret, loopback).
// The account ID always comes from the native user's litralib binding, never from the browser.
import { ReferencePlanError } from './plan.mjs'
const FIELDS = ['type', 'title', 'authors', 'year', 'journal', 'booktitle', 'volume', 'number', 'pages', 'publisher', 'doi', 'arxiv', 'url']
const PAPER = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const unavailable = () => new ReferencePlanError(503, 'LitraLib is unavailable. Try again shortly.')

export function validPaper(value) {
  if (!value || typeof value !== 'object' || !PAPER.test(value.id) || !/^[a-f0-9]{64}$/.test(value.fingerprint)) return null
  const paper = { id: value.id.toLowerCase(), fingerprint: value.fingerprint }
  for (const field of FIELDS) { if (typeof value[field] !== 'string' || value[field].length > 2000) return null; paper[field] = value[field] }
  return paper
}

const SOURCES = /^(pdf|online:[a-z0-9-]{1,40})$/
export function validHighlight(value) {
  if (!value || typeof value !== 'object' || !PAPER.test(value.id) || typeof value.source !== 'string' || !SOURCES.test(value.source)
    || typeof value.fingerprint !== 'string' || !/^[a-f0-9]{16,128}$/i.test(value.fingerprint) || !Number.isInteger(value.page) || value.page < 1 || value.page > 10000
    || typeof value.quote !== 'string' || !value.quote.trim() || value.quote.length > 6000 || typeof value.comment !== 'string' || value.comment.length > 4000
    || typeof value.version !== 'string' || !/^[a-f0-9]{64}$/.test(value.version)) return null
  return { id: value.id.toLowerCase(), source: value.source, fingerprint: value.fingerprint.toLowerCase(), page: value.page, quote: value.quote, comment: value.comment, color: typeof value.color === 'string' ? value.color.slice(0, 20) : '', updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt.slice(0, 40) : '', version: value.version }
}

const TARGET = /^(?:question|answer|next|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i
const str = (value, max) => typeof value === 'string' ? value.slice(0, max) : ''
const SUMMARY = ['tldr', 'problem', 'method', 'contributions', 'results', 'limitations', 'takeaways']
export function validNotes(value) {
  if (!value || typeof value !== 'object') throw unavailable()
  const personal = (Array.isArray(value.personal) ? value.personal : []).filter(item => item && PAPER.test(item.id) && ['note', 'highlight'].includes(item.kind) && Number.isInteger(item.page) && typeof item.comment === 'string' && /^(?:pdf|online:[a-z0-9:._-]{1,60}|slides[a-z0-9:._-]{0,60})$/i.test(item.source))
    .slice(0, 300).map(item => ({ id: item.id.toLowerCase(), kind: item.kind, source: item.source, page: item.page, comment: str(item.comment, 4000), quote: str(item.quote, 2000), updatedAt: str(item.updatedAt, 40) }))
  const raw = value.summary || {}
  let summary = { status: ['restricted', 'missing'].includes(raw.status) ? raw.status : 'restricted' }
  if (['current', 'outdated'].includes(raw.status) && raw.fields && typeof raw.fields === 'object') {
    const fields = {}
    for (const field of SUMMARY) if (Array.isArray(raw.fields[field])) { const list = raw.fields[field].filter(item => typeof item === 'string').slice(0, 20).map(item => item.slice(0, 2000)); if (list.length) fields[field] = list }
    summary = { status: raw.status, createdAt: str(raw.createdAt, 40), fields }
  }
  return { title: str(value.title, 500), abstract: str(value.abstract, 8000), personal, summary }
}

export function validTarget(value) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || !TARGET.test(value.id) || typeof value.type !== 'string' || !/^[a-z-]{1,40}$/.test(value.type)
    || typeof value.label !== 'string' || value.label.length > 800 || typeof value.text !== 'string' || value.text.length > 4000 || typeof value.version !== 'string' || !/^[a-f0-9]{64}$/.test(value.version)) return null
  return { id: value.id.toLowerCase(), type: value.type, label: value.label, text: value.text, version: value.version }
}

// The map's storyline: sections of target ids in reading order, each with a short note (a passage's paper title).
export function validStoryline(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 12).filter(section => section && typeof section === 'object' && typeof section.id === 'string' && /^[a-z-]{1,40}$/.test(section.id) && typeof section.title === 'string' && Array.isArray(section.points)).map(section => ({
    id: section.id, title: section.title.slice(0, 120),
    points: section.points.slice(0, 300).filter(point => point && typeof point === 'object' && typeof point.id === 'string' && TARGET.test(point.id)).map(point => {
      // A passage kept from the owner's highlight: which paper, highlight and page (Argument's Quote here).
      const quote = point.quote && typeof point.quote === 'object' && PAPER.test(point.quote.paperId) && PAPER.test(point.quote.annotationId)
        ? { paperId: point.quote.paperId.toLowerCase(), annotationId: point.quote.annotationId.toLowerCase(), page: Number.isSafeInteger(point.quote.page) && point.quote.page > 0 ? point.quote.page : null } : null
      return { id: point.id.toLowerCase(), note: typeof point.note === 'string' ? point.note.slice(0, 800) : '', ...(quote ? { quote } : {}) }
    }),
  }))
}

export function createReferenceLibrary({ origin, secret, fetcher = fetch, timeoutMs = 8000 }) {
  let url; try { url = new URL(origin) } catch { url = null }
  const ready = url && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.pathname === '/' && typeof secret === 'string' && /^[a-f0-9]{64}$/i.test(secret)
  async function request(body) {
    if (!ready) throw unavailable()
    let response
    try { response = await fetcher(url.origin + '/api/writing/library', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) }) }
    catch { throw unavailable() }
    if (response.status === 403) { await response.body?.cancel(); throw new ReferencePlanError(403, 'Your library account cannot use library references here.') }
    if (!response.ok || !response.body) { await response.body?.cancel(); throw unavailable() }
    const chunks = []; let bytes = 0
    try {
      for await (const chunk of response.body) { bytes += chunk.byteLength; if (bytes > 2 * 1024 * 1024) throw Error('too large'); chunks.push(chunk) }
      const envelope = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!envelope || !Object.hasOwn(envelope, 'data')) throw Error('shape')
      return envelope.data
    } catch { throw unavailable() }
  }
  return {
    ready: Boolean(ready),
    // This account's own PDF highlights on one paper (empty when the paper is not readable).
    async highlights(accountId, paperId) {
      const data = await request({ accountId, action: 'highlights', paperId })
      if (!Array.isArray(data?.highlights)) throw unavailable()
      return data.highlights.map(validHighlight).filter(Boolean)
    },
    // Reading notes on one paper: abstract (original), own notes (personal), Pi summary (generated) or null.
    async notes(accountId, paperId) {
      const data = await request({ accountId, action: 'notes', paperId })
      if (!data || !Object.hasOwn(data, 'notes')) throw unavailable()
      return data.notes === null ? null : validNotes(data.notes)
    },
    // This account's own research maps; one map with its linkable targets (null when not theirs or deleted).
    async maps(accountId) {
      const data = await request({ accountId, action: 'maps' })
      if (!Array.isArray(data?.maps)) throw unavailable()
      return data.maps.filter(item => item && PAPER.test(item.id) && typeof item.question === 'string' && Number.isSafeInteger(item.revision)).map(({ id, question, revision, updatedAt }) => ({ id: id.toLowerCase(), question: question.slice(0, 800), revision, updatedAt: String(updatedAt || '').slice(0, 40) }))
    },
    async map(accountId, mapId) {
      const data = await request({ accountId, action: 'map', mapId })
      if (!data || !Object.hasOwn(data, 'map')) throw unavailable()
      if (!data.map) return null
      const map = data.map
      if (!PAPER.test(map.id) || typeof map.question !== 'string' || !Number.isSafeInteger(map.revision) || !Array.isArray(map.targets)) throw unavailable()
      return { id: map.id.toLowerCase(), question: map.question.slice(0, 800), revision: map.revision, targets: map.targets.map(validTarget).filter(Boolean), storyline: validStoryline(map.storyline) }
    },
    // [{ mapId, targetId, version }] -> Map('mapId:targetId' -> { state: current | outdated | gone, label?, text?, version?, revision? }).
    async mapState(accountId, items) {
      const output = new Map()
      for (let at = 0; at < items.length; at += 200) {
        const batch = items.slice(at, at + 200), data = await request({ accountId, action: 'mapState', items: batch })
        if (!Array.isArray(data?.states)) throw unavailable()
        const answered = new Map(data.states.filter(item => item && typeof item.mapId === 'string' && typeof item.targetId === 'string').map(item => [item.mapId.toLowerCase() + ':' + item.targetId.toLowerCase(), item]))
        for (const item of batch) {
          const key = item.mapId + ':' + item.targetId, found = answered.get(key), target = found && found.state !== 'gone' ? validTarget({ ...found, id: item.targetId }) : null
          output.set(key, target && ['current', 'outdated'].includes(found.state) ? { state: found.state, label: target.label, text: target.text, version: target.version, revision: Number.isSafeInteger(found.revision) ? found.revision : null } : { state: 'gone' })
        }
      }
      return output
    },
    // [{ paperId, annotationId, version }] -> Map('paperId:annotationId' -> 'current' | 'gone'), own highlights only.
    async highlightState(accountId, items) {
      const output = new Map()
      for (let at = 0; at < items.length; at += 200) {
        const batch = items.slice(at, at + 200), data = await request({ accountId, action: 'highlightState', items: batch })
        if (!Array.isArray(data?.states)) throw unavailable()
        const answered = new Map(data.states.filter(item => item && typeof item.paperId === 'string' && typeof item.annotationId === 'string').map(item => [item.paperId.toLowerCase() + ':' + item.annotationId.toLowerCase(), item.state === 'current' ? 'current' : 'gone']))
        for (const item of batch) { const key = item.paperId + ':' + item.annotationId; output.set(key, answered.get(key) || 'gone') }
      }
      return output
    },
    async search(accountId, search) {
      const data = await request({ accountId, action: 'search', search: String(search || '').slice(0, 300), limit: 30 })
      if (!Array.isArray(data?.papers)) throw unavailable()
      return data.papers.map(validPaper).filter(Boolean)
    },
    // ids -> Map(id -> paper | null). Missing or malformed records count as unavailable to this account.
    async papers(accountId, ids) {
      const unique = [...new Set(ids.map(id => String(id).toLowerCase()))]
      const output = new Map()
      for (let at = 0; at < unique.length; at += 200) {
        const batch = unique.slice(at, at + 200), data = await request({ accountId, action: 'papers', ids: batch })
        if (!data?.papers || typeof data.papers !== 'object') throw unavailable()
        for (const id of batch) output.set(id, validPaper(data.papers[id]))
      }
      return output
    },
  }
}
