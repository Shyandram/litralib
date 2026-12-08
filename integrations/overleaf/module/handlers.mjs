// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto'
import { LibraryError, libraryOrigin, paperId, paperBibtex, researchBrief } from './client.mjs'

export function createHandlers({ client, addDocument, userId, publicOrigin }) {
  const handler = fn => async (req, res, next) => {
    try { await fn(req, res) }
    catch (error) {
      if (error instanceof LibraryError) return res.status(error.status).json({ error: error.message })
      // Do not log the request or its private token header.
      res.status(502).json({ error: 'The writing project could not be updated. Check the project and retry.' })
    }
  }
  const visibleOrigin = c => libraryOrigin((typeof publicOrigin === 'function' ? publicOrigin() : publicOrigin) ?? c.origin)
  const token = req => req.headers['x-litralib-token']
  const pending = req => {
    const value = req.session?.litralibHandoff
    return value && value.expiresAt > Date.now() ? value : null
  }
  return {
    open: handler(async (req, res) => {
      const handoff = { expiresAt: Date.now() + 15 * 60 * 1000 }
      for (const kind of ['paper', 'map']) {
        if (req.query[kind] === undefined) continue
        if (!paperId(req.query[kind])) throw new LibraryError(400, 'Choose a valid library source.')
        handoff[kind] = req.query[kind]
      }
      req.session.litralibHandoff = handoff.paper || handoff.map ? handoff : null
      res.set('Cache-Control', 'no-store').redirect('/project')
    }),
    config: handler(async (req, res) => res.set('Cache-Control', 'no-store').json({ origin: visibleOrigin(client()), handoff: Boolean(pending(req)) })),
    query: handler(async (req, res) => {
      const c = client(), input = req.body || {}, key = token(req)
      let result
      switch (input.action) {
        case 'connect': result = await c.whoami(key); break
        case 'handoff': {
          const handoff = pending(req)
          result = {}
          if (handoff?.paper) result.paper = (await c.paper(key, handoff.paper)).paper
          if (handoff?.map) {
            const { map } = await c.map(key, handoff.map)
            result.preview = { id: map.id, revision: map.revision, question: map.question, text: researchBrief(map, visibleOrigin(c)) }
          }
          // Consume only this handoff after all permission checks succeed.
          if (req.session?.litralibHandoff === handoff) req.session.litralibHandoff = null
          break
        }
        case 'papers': result = await c.papers(key, input.search); break
        case 'maps': result = await c.maps(key); break
        case 'preview-map': {
          const { map } = await c.map(key, input.id)
          result = { id: map.id, revision: map.revision, question: map.question, text: researchBrief(map, visibleOrigin(c)) }
          break
        }
        default: throw new LibraryError(400, 'Choose a supported library action.')
      }
      res.set('Cache-Control', 'no-store').json(result)
    }),
    importDocument: handler(async (req, res) => {
      const c = client(), input = req.body || {}, key = token(req)
      let name, text
      if (input.action === 'references') {
        if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 30 || input.ids.some(id => !paperId(id)) || new Set(input.ids).size !== input.ids.length) throw new LibraryError(400, 'Choose between 1 and 30 distinct papers.')
        const papers = await Promise.all(input.ids.map(async id => (await c.paper(key, id)).paper))
        text = papers.map(paperBibtex).join('\n\n') + '\n'
        name = `litralib-references-${randomUUID().slice(0, 8)}.bib`
      } else if (input.action === 'research') {
        if (input.confirmShared !== true) throw new LibraryError(400, 'Confirm that these notes may be visible to this paper’s collaborators.')
        const { map } = await c.map(key, input.id)
        if (map.revision !== input.revision) throw new LibraryError(409, 'This research map changed. Preview it again before importing.')
        text = researchBrief(map, visibleOrigin(c))
        name = `litralib-research-${randomUUID().slice(0, 8)}.md`
      } else throw new LibraryError(400, 'Choose references or research notes.')
      // Native Overleaf operation: history, file tree and realtime notifications are preserved.
      const document = await addDocument(req.params.Project_id, null, name, text.split('\n'), 'editor', userId(req))
      res.set('Cache-Control', 'no-store').status(201).json({ name, documentId: String(document._id) })
    }),
  }
}
