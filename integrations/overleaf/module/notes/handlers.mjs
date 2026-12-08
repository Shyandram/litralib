// SPDX-License-Identifier: AGPL-3.0-only
// Reading notes beside the draft: for a paper linked to a citation key in this paper, the signed-in library account
// reads the abstract, its own notes and the Pi summary its role may read. Nothing is stored in Writer; inserting a
// note is an ordinary editor edit in the browser (module/notes/format.mjs).
import { QuoteError } from '../quotes/insert.mjs'

// deps: { accountFor(req), library, links(), publicOrigin() }
export function createNotesHandlers({ accountFor, library, links, publicOrigin }) {
  return {
    read: async (req, res) => {
      res.set('Cache-Control', 'private, no-store')
      try {
        const accountId = await accountFor(req)
        if (!accountId) throw new QuoteError(403, 'Sign in to Writer with your library account to read your notes.')
        const key = req.body && typeof req.body === 'object' ? req.body.key : undefined
        if (typeof key !== 'string' || !key || key.length > 200) throw new QuoteError(400, 'Choose a linked citation key.')
        const link = (await (await links()).list(req.params.Project_id)).find(item => item.key === key)
        if (!link) throw new QuoteError(409, 'Link this paper to a citation key first.')
        const notes = await library.notes(accountId, link.paperId)
        if (!notes) throw new QuoteError(404, 'This paper is not available to your account.')
        const origin = publicOrigin().replace(/\/$/, '')
        res.json({
          key, paperId: link.paperId, ...notes,
          links: origin ? { paper: `${origin}/#paper=${link.paperId}`, notes: Object.fromEntries(notes.personal.map(item => [item.id, `${origin}/#read=${link.paperId}&page=${item.page}&source=${item.source}&annotation=${item.id}`])) } : { paper: '', notes: {} },
        })
      } catch (error) {
        const status = Number.isSafeInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 502
        res.status(status).json({ error: status === 502 ? 'Reading notes are unavailable. Retry.' : error.message })
      }
    },
  }
}
