// SPDX-License-Identifier: AGPL-3.0-only
// Quote anchor routes. The browser types the planned text into the editor (native OT/History/Ctrl+Z); the server
// records an anchor only after the marker is in the current source and the highlight is the viewer's own.
// Annotation state is shown only to the library account that inserted the quote; others see paper availability.
import { QuoteError, quoteInsertion, findQuoteMarkers, usesCsquotes, newAnchorId, ANCHOR } from './insert.mjs'
const PAPER = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

// deps: { userId(req), accountFor(req), library, quotes(), links(), readSources(projectId), publicOrigin() }
export function createQuoteHandlers({ userId, accountFor, library, quotes, links, readSources, publicOrigin }) {
  const handler = fn => async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    try { res.json(await fn(req)) }
    catch (error) {
      const status = Number.isSafeInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 502
      res.status(status).json({ error: status === 502 ? 'Quotes are unavailable. Retry.' : error.message })
    }
  }
  const body = req => (req.body && typeof req.body === 'object' ? req.body : {})
  const account = async req => { const id = await accountFor(req); if (!id) throw new QuoteError(403, 'Sign in to Writer with your library account to quote your highlights.'); return id }
  const uuid = (value, what) => { if (typeof value !== 'string' || !PAPER.test(value)) throw new QuoteError(400, `Choose a ${what}.`); return value.toLowerCase() }
  const anchor = value => { if (typeof value !== 'string' || !ANCHOR.test(value)) throw new QuoteError(400, 'Choose a quote.'); return value }
  // Owners get the page, source and highlight; others the page only when it is in the draft, else just the paper.
  const readerLink = (item, mine, focus) => {
    const origin = publicOrigin().replace(/\/$/, '')
    if (!origin) return null
    if (!mine && !item.pageInDraft) return `${origin}/#paper=${item.paperId}`
    return `${origin}/#read=${item.paperId}&page=${item.page}&source=${item.source}${focus ? '&annotation=' + item.annotationId : ''}`
  }
  const linkedKey = async (projectId, paperId, key) => {
    const link = (await (await links()).list(projectId)).find(item => item.key === key)
    if (!link || link.paperId !== paperId) throw new QuoteError(409, 'Link this paper to a citation key first.')
  }
  const ownHighlight = async (accountId, paperId, annotationId) => {
    const found = (await library.highlights(accountId, paperId)).find(item => item.id === annotationId)
    if (!found) throw new QuoteError(404, 'This highlight is not one of yours on this paper.')
    return found
  }

  return {
    // Quotes in this paper. Every viewer sees where each marker is; only its inserter sees the highlight's state.
    list: handler(async req => {
      const projectId = req.params.Project_id
      const [rows, snapshot, accountId] = await Promise.all([(await quotes()).list(projectId), readSources(projectId), accountFor(req)])
      const markers = findQuoteMarkers(snapshot), own = rows.filter(row => accountId && row.accountId === accountId)
      let states = new Map(), papers = new Map(), reachable = true
      try {
        if (own.length) states = await library.highlightState(accountId, own.map(({ paperId, annotationId, version }) => ({ paperId, annotationId, version })))
        const others = [...new Set(rows.filter(row => !own.includes(row)).map(row => row.paperId))]
        if (accountId && others.length) papers = await library.papers(accountId, others)
      } catch { reachable = false }
      return {
        signedIn: Boolean(accountId), csquotes: usesCsquotes(snapshot), limited: snapshot.limited || [],
        quotes: rows.map(row => {
          const mine = own.includes(row), where = markers.get(row.anchorId) || []
          const source = !reachable ? 'unknown' : mine ? states.get(row.paperId + ':' + row.annotationId) || 'gone' : papers.get(row.paperId) ? 'available' : 'unavailable'
          return {
            anchorId: row.anchorId, key: row.key, page: mine || row.pageInDraft ? row.page : null, mine,
            draft: where.length === 1 ? 'present' : where.length ? 'duplicate' : 'missing',
            where: where.slice(0, 5).map(({ documentId, path, from }) => ({ documentId, path, from })),
            source, url: ['current', 'available'].includes(source) ? readerLink(row, mine, mine && source === 'current') : null,
          }
        }),
      }
    }),
    // The viewer's own highlights on a paper, to choose one to quote. Their notes are shown only to them.
    highlights: handler(async req => {
      const accountId = await account(req), paperId = uuid(body(req).paperId, 'paper')
      return { highlights: (await library.highlights(accountId, paperId)).map(({ id, page, source, quote, comment, color, updatedAt }) => ({ id, page, source, quote, comment, color, updatedAt })) }
    }),
    // Text to insert at the cursor and a fresh marker. Nothing is stored until the editor change reaches the server.
    plan: handler(async req => {
      const input = body(req), accountId = await account(req), projectId = req.params.Project_id
      const paperId = uuid(input.paperId, 'paper'), annotationId = uuid(input.annotationId, 'highlight')
      if (typeof input.key !== 'string') throw new QuoteError(400, 'Choose a linked citation key.')
      const [highlight, snapshot] = await Promise.all([ownHighlight(accountId, paperId, annotationId), readSources(projectId), linkedKey(projectId, paperId, input.key)])
      const anchorId = newAnchorId()
      // Bare lines: the browser frames them with newlines at the exact position it inserts (frame.mjs).
      const lines = quoteInsertion({ quote: highlight.quote, key: input.key, anchorId, lineStart: true, lineEnd: true, csquotes: usesCsquotes(snapshot), page: highlight.page, includePage: input.includePage === true, note: highlight.comment, includeNote: input.includeNote === true })
      return { anchorId, body: lines }
    }),
    // After the editor inserted the planned text: the marker must be in the source exactly once.
    record: handler(async req => {
      const input = body(req), accountId = await account(req), projectId = req.params.Project_id
      const anchorId = anchor(input.anchorId), paperId = uuid(input.paperId, 'paper'), annotationId = uuid(input.annotationId, 'highlight')
      if (typeof input.key !== 'string') throw new QuoteError(400, 'Choose a linked citation key.')
      const [highlight, snapshot] = await Promise.all([ownHighlight(accountId, paperId, annotationId), readSources(projectId), linkedKey(projectId, paperId, input.key)])
      const where = findQuoteMarkers(snapshot).get(anchorId) || []
      if (where.length !== 1) throw new QuoteError(409, where.length ? 'This quote marker appears more than once.' : 'The quote is not in the saved source yet.')
      // The page is shown to others only when the author put it in the draft (the postnote right before the marker).
      const document = snapshot.documents.find(item => item.id === where[0].documentId), before = document.text.slice(Math.max(0, where[0].from - 4200), where[0].from)
      const pageInDraft = input.includePage === true && before.includes(`~\\cite[PDF p.~${highlight.page}]{${input.key}}`)
      await (await quotes()).record({ projectId, anchorId, paperId, annotationId, source: highlight.source, fingerprint: highlight.fingerprint, page: highlight.page, pageInDraft, version: highlight.version, accountId, key: input.key, userId: String(userId(req)) })
      return { anchorId, documentId: where[0].documentId }
    }),
    // Forget an anchor; the quote text stays in the draft.
    remove: handler(async req => {
      const anchorId = anchor(body(req).anchorId)
      return { anchorId, removed: await (await quotes()).remove(req.params.Project_id, anchorId) }
    }),
  }
}
