// SPDX-License-Identifier: AGPL-3.0-only
// Quotes from your own PDF highlights: choose a highlight of a linked paper and insert it at the editor cursor as an
// ordinary edit (native OT, History, Ctrl+Z). Your reading note goes in only when you tick it. "Quotes in this
// project" finds each quote again and links back to the highlight; only the person who inserted it sees its state.
import { useEffect, useRef, useState } from 'react'
import { Transaction } from '@codemirror/state'
import { isolateHistory } from '@codemirror/commands'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import getMeta from '@/utils/meta'
import { activeSourceView } from './source-registry'
import { frameAt } from '../quotes/frame.mjs'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const SOURCE = { current: 'Your highlight', gone: 'Highlight deleted', available: 'Paper available', unavailable: 'Not available to you', unknown: 'Library unreachable' }
const DRAFT = { present: '', missing: 'Quote removed from the draft', duplicate: 'Marker appears twice' }

async function call(projectId, method, path, body) {
  const response = await fetch(`/project/${projectId}/litralib/quotes${path}`, {
    method, credentials: 'same-origin', signal: AbortSignal.timeout(30000),
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(result.error || 'Quotes are unavailable. Retry.'), { status: response.status })
  return result
}

// Inserts one of the viewer's own highlights at the editor cursor as `quote~\cite{key}` with its marker, then records
// the marker once the edit reached the server. Shared by Sources (QuotePicker) and Argument (a point's evidence).
// manager: the editor manager context. Throws with a sentence for the status line; returns nothing.
export async function insertHighlightQuote({ projectId, manager, paperId, annotationId, key, includePage = false, includeNote = false }) {
  const flush = () => manager.openDocs.awaitBufferedOps(AbortSignal.timeout(10000))
  await flush()
  const target = activeSourceView(projectId)
  if (!target?.tex) throw new Error('Open the .tex file where the quote goes and place the cursor, then insert.')
  if (target.view.state.readOnly) throw new Error('This file is read-only for your account.')
  const plan = await call(projectId, 'POST', '/plan', { paperId, annotationId, key, includePage, includeNote })
  const now = activeSourceView(projectId)
  if (now?.view !== target.view || now.docId !== target.docId) throw new Error('The editor switched files. Place the cursor again and retry.')
  // Frame at the exact position, in the same step as the dispatch (the cursor may have moved during the request).
  const at = Math.min(target.view.state.selection.main.head, target.view.state.doc.length), insert = frameAt(plan.body, target.view.state.doc.toString(), at)
  target.view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, annotations: [Transaction.userEvent.of('input.writer-quote'), isolateHistory.of('full')], scrollIntoView: true })
  target.view.focus()
  await flush()
  for (let attempt = 0; ; attempt++) {
    try { await call(projectId, 'POST', '/record', { anchorId: plan.anchorId, paperId, annotationId, key, includePage }); break }
    catch (error) { if (error.status !== 409 || attempt >= 4) throw error; await flush(); await wait(400) }
  }
}

// Highlights of one linked paper, with the insert action.
export function QuotePicker({ projectId, link, onInserted, onStatus }) {
  const manager = useEditorManagerContext()
  const [highlights, setHighlights] = useState(null), [busy, setBusy] = useState(false)
  const [includePage, setIncludePage] = useState(false), [notes, setNotes] = useState({})
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    call(projectId, 'POST', '/highlights', { paperId: link.paperId }).then(result => { if (alive.current) setHighlights(result.highlights) }, error => { if (alive.current) { setHighlights([]); onStatus(error.message) } })
    return () => { alive.current = false }
  }, [projectId, link.paperId])
  async function insert(item) {
    if (busy) return
    setBusy(true); onStatus('')
    try {
      await insertHighlightQuote({ projectId, manager, paperId: link.paperId, annotationId: item.id, key: link.key, includePage, includeNote: Boolean(notes[item.id]) })
      onStatus(`Quoted page ${item.page} with \\cite{${link.key}}. Ctrl+Z in the editor undoes it.`)
      onInserted()
    } catch (error) { onStatus(error.message) }
    finally { setBusy(false) }
  }

  if (!highlights) return <p className="litralib-hint">Loading your highlights…</p>
  return <div className="litralib-plan" role="group" aria-label={'Your highlights in ' + link.key}>
    {!highlights.length ? <p className="litralib-hint">You have no highlights on this paper's PDF yet. Highlight passages in the LitraLib reader, then come back.</p> : <>
      <label className="litralib-check"><input type="checkbox" checked={includePage} onChange={event => setIncludePage(event.target.checked)} /> Add the PDF page to the citation</label>
      <ul className="litralib-quotes">{highlights.map(item => <li key={item.id}>
        <blockquote>{item.quote}</blockquote>
        <p className="litralib-hint">PDF page {item.page}{item.source !== 'pdf' ? ' · online copy' : ''}</p>
        {item.comment && <label className="litralib-check"><input type="checkbox" checked={Boolean(notes[item.id])} onChange={event => setNotes({ ...notes, [item.id]: event.target.checked })} /> Include my note in the draft (visible to collaborators): <em>{item.comment}</em></label>}
        <button type="button" disabled={busy} onClick={() => void insert(item)}>Insert at cursor</button>
      </li>)}</ul>
    </>}
  </div>
}

// Every quote in the project with where it is and, for its inserter, the highlight's state.
export function ProjectQuotes({ projectId, write, version }) {
  const manager = useEditorManagerContext()
  const [state, setState] = useState(null), [status, setStatus] = useState(''), [busy, setBusy] = useState(false)
  const alive = useRef(true)
  const load = () => call(projectId, 'GET', '').then(result => { if (alive.current) setState(result) }, error => { if (alive.current) setStatus(error.message) })
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false } }, [projectId, version])
  if (!state?.quotes.length) return status ? <p className="litralib-hint">{status}</p> : null
  const forget = async item => { setBusy(true); try { await call(projectId, 'POST', '/remove', { anchorId: item.anchorId }); await load() } catch (error) { setStatus(error.message) } finally { setBusy(false) } }
  return <>
    <h4>Quotes in this paper</h4>
    {status && <p className="litralib-hint">{status}</p>}
    <ul className="litralib-links litralib-quote-anchors">{state.quotes.map(item => <li key={item.anchorId}>
      <div><code>{item.key}</code> {item.page ? <span className="litralib-hint">PDF page {item.page}</span> : null} <span className={'litralib-state litralib-state-' + item.source}>{SOURCE[item.source] || item.source}</span>{DRAFT[item.draft] && <> <span className="litralib-state litralib-state-missing">{DRAFT[item.draft]}</span></>}</div>
      <div className="litralib-actions">
        {item.where[0] && <button type="button" disabled={busy} onClick={() => void manager.openDocWithId(item.where[0].documentId, { gotoOffset: item.where[0].from })}>Show in draft</button>}
        {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer">{item.mine ? 'Open highlight in LitraLib ↗' : 'Open page in LitraLib ↗'}</a>}
        {write && item.draft === 'missing' && <button type="button" className="litralib-link" disabled={busy} onClick={() => void forget(item)}>Forget</button>}
      </div>
    </li>)}</ul>
  </>
}
