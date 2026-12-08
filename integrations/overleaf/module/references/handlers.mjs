// SPDX-License-Identifier: AGPL-3.0-only
// Library reference link routes. Reads use the viewer's own library account; edits to .bib text happen in the
// browser editor from these plans, and link rows are written only after rechecking the current source and record.
import { ReferencePlanError, planAdd, checkLink, planUpdate, proposeKey, scanBibliography, referenceEntries, citedKeys } from './plan.mjs'
import { citationKeyValid } from './store.mjs'
const PAPER = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const DOC = /^[a-f0-9]{24}$/

// deps: { userId(req), accountFor(req) -> library account ID | null, library, store(), readBibliography(projectId), publicOrigin() }
export function createReferenceHandlers({ userId, accountFor, library, store, readBibliography, readSources, publicOrigin, addPaper }) {
  const handler = fn => async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    try { res.json(await fn(req)) }
    catch (error) {
      const status = Number.isSafeInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 502
      res.status(status).json({ error: status === 502 ? 'Library references are unavailable. Retry.' : error.message, ...(status !== 502 && Array.isArray(error.files) ? { files: error.files } : {}) })
    }
  }
  const account = async req => {
    const id = await accountFor(req)
    if (!id) throw new ReferencePlanError(403, 'Sign in to Writer with your library account to use library references.')
    return id
  }
  const paperUrl = id => { const origin = publicOrigin(); return origin ? origin.replace(/\/$/, '') + '/#paper=' + id : null }
  const body = req => (req.body && typeof req.body === 'object' ? req.body : {})
  const paperId = value => { if (typeof value !== 'string' || !PAPER.test(value)) throw new ReferencePlanError(400, 'Choose a library paper.'); return value.toLowerCase() }
  const key = value => { if (!citationKeyValid(value)) throw new ReferencePlanError(400, 'Choose a valid citation key.'); return value }
  const fresh = async (accountId, id) => {
    const paper = (await library.papers(accountId, [id])).get(id)
    if (!paper) throw new ReferencePlanError(404, 'This paper is not available to your library account.')
    return paper
  }
  return {
    // Links in this paper with their state for this viewer: current, changed (with preview), missing, unavailable…
    list: handler(async req => {
      const projectId = req.params.Project_id, links = await (await store()).list(projectId), snapshot = await readBibliography(projectId)
      const accountId = await accountFor(req)
      const papers = accountId && links.length ? await library.papers(accountId, links.map(link => link.paperId)) : new Map()
      // Citation counts are a convenience: if the manuscript cannot be read, the references still list.
      const cited = readSources ? await readSources(projectId).then(sources => citedKeys(sources.documents)).catch(() => null) : null
      return {
        signedIn: Boolean(accountId), limited: snapshot.limited,
        entries: referenceEntries(snapshot).map(entry => ({ ...entry, cited: cited ? cited.get(entry.key) || 0 : null })),
        files: snapshot.documents.filter(document => /\.bib$/i.test(document.path)).map(({ id, path }) => ({ id, path })),
        links: links.map(link => {
          const paper = papers.get(link.paperId) || null, plan = planUpdate({ link, paper, snapshot })
          return { ...plan, paperId: link.paperId, title: paper?.title || null, url: paper ? paperUrl(link.paperId) : null }
        }),
      }
    }),
    search: handler(async req => {
      const accountId = await account(req), search = body(req).search
      if (search !== undefined && (typeof search !== 'string' || search.length > 300)) throw new ReferencePlanError(400, 'Search with up to 300 characters.')
      return { papers: (await library.search(accountId, search || '')).map(paper => ({ ...paper, url: paperUrl(paper.id) })) }
    }),
    plan: handler(async req => {
      const input = body(req), accountId = await account(req), id = paperId(input.paperId)
      if (input.documentId !== undefined && (typeof input.documentId !== 'string' || !DOC.test(input.documentId))) throw new ReferencePlanError(400, 'Choose a bibliography file.')
      const projectId = req.params.Project_id
      const [paper, snapshot, links] = await Promise.all([fresh(accountId, id), readBibliography(projectId), store().then(s => s.list(projectId))])
      return planAdd({ paper, snapshot, links, documentId: input.documentId })
    }),
    // After the editor added an entry, or to link an existing one: the key must be in the current source.
    link: handler(async req => {
      const input = body(req), accountId = await account(req), id = paperId(input.paperId), k = key(input.key)
      if (typeof input.documentId !== 'string' || !DOC.test(input.documentId)) throw new ReferencePlanError(400, 'Choose a bibliography file.')
      const projectId = req.params.Project_id
      const [paper, snapshot] = await Promise.all([fresh(accountId, id), readBibliography(projectId)])
      const entry = checkLink({ paper, snapshot, key: k, documentId: input.documentId })
      await (await store()).link({ projectId, key: k, paperId: id, documentId: entry.documentId, userId: String(userId(req)), fingerprint: paper.fingerprint })
      return { key: k, paperId: id, documentId: entry.documentId, url: paperUrl(id) }
    }),
    // After the editor applied a library update: the entry must now agree with the record before the link is refreshed.
    updated: handler(async req => {
      const input = body(req), accountId = await account(req), k = key(input.key), projectId = req.params.Project_id
      const links = await (await store()).list(projectId), link = links.find(item => item.key === k)
      if (!link) throw new ReferencePlanError(404, 'This citation key is not linked.')
      const [paper, snapshot] = await Promise.all([fresh(accountId, link.paperId), readBibliography(projectId)])
      const state = planUpdate({ link, paper, snapshot })
      if (!['current', 'same'].includes(state.status)) throw new ReferencePlanError(409, 'The entry still differs from the library. Preview the update again.')
      await (await store()).refresh({ projectId, key: k, paperId: link.paperId, fingerprint: paper.fingerprint })
      return { key: k, status: 'current' }
    }),
    // \cite{ completion from the whole library: up to 8 papers for the typed text, each with the key it has in this
    // project (inProject) or the key adding it would give. Nothing is written until one is chosen (add).
    complete: handler(async req => {
      const accountId = await account(req), search = body(req).search
      if (typeof search !== 'string' || search.trim().length < 2 || search.length > 200) throw new ReferencePlanError(400, 'Type at least two characters.')
      const projectId = req.params.Project_id
      const [papers, snapshot, links] = await Promise.all([library.search(accountId, search.trim()), readBibliography(projectId), store().then(s => s.list(projectId))])
      const taken = new Set(scanBibliography(snapshot).map(entry => entry.key))
      return {
        papers: papers.slice(0, 8).map(paper => {
          const plan = planAdd({ paper, snapshot, links })
          const exact = plan.matches.find(match => match.reason === 'linked') || plan.matches.find(match => !match.linkedTo)
          const key = exact ? exact.key : proposeKey(paper, taken)
          if (!exact) taken.add(key) // two suggestions never share a new key
          return { id: paper.id, title: paper.title, authors: paper.authors, year: paper.year, key, inProject: Boolean(exact) }
        }),
      }
    }),
    // One step, on the server: append the entry to the paper's .bib (or link the exact existing one) without opening
    // that file in the author's editor. Used by \cite{ completion and LitraLib's "Write in Writer".
    add: handler(async req => {
      const input = body(req), accountId = await account(req), id = paperId(input.paperId)
      if (input.documentId !== undefined && (typeof input.documentId !== 'string' || !DOC.test(input.documentId))) throw new ReferencePlanError(400, 'Choose a bibliography file.')
      return { ...await addPaper({ accountId, projectId: req.params.Project_id, userId: String(userId(req)), paperId: id, documentId: input.documentId }), url: paperUrl(id) }
    }),
    unlink: handler(async req => {
      const k = key(body(req).key)
      return { key: k, removed: await (await store()).unlink(req.params.Project_id, k) }
    }),
  }
}
