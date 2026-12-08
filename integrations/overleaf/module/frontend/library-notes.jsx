// SPDX-License-Identifier: AGPL-3.0-only
// Reading notes beside the draft for one linked paper, in three kinds kept apart: from the paper (abstract), your
// notes (private until you insert one) and the generated Pi summary (not reviewed). Insert puts the chosen item at
// the cursor as TeX comment lines with a provenance header, as an ordinary editor edit (OT, History, Ctrl+Z).
import { useEffect, useRef, useState } from 'react'
import { Transaction } from '@codemirror/state'
import { isolateHistory } from '@codemirror/commands'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import getMeta from '@/utils/meta'
import { activeSourceView } from './source-registry'
import { frameAt } from '../quotes/frame.mjs'
import { noteInsertion, SUMMARY_LABELS } from '../notes/format.mjs'

const where = item => item.source === 'pdf' ? `PDF page ${item.page}` : /^online:/.test(item.source) ? `Online copy, page ${item.page}` : /^slides/.test(item.source) ? `Slide ${item.page}` : `Page ${item.page}`

export function ReadingNotes({ projectId, link, write, onStatus }) {
  const manager = useEditorManagerContext()
  const [notes, setNotes] = useState(null), [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    fetch(`/project/${projectId}/litralib/notes`, {
      method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(30000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') }, body: JSON.stringify({ key: link.key }),
    }).then(async response => {
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || 'Reading notes are unavailable. Retry.')
      if (alive.current) setNotes(result)
    }).catch(error => { if (alive.current) { setNotes({ failed: true }); onStatus(error.message) } })
    return () => { alive.current = false }
  }, [projectId, link.key])

  async function insert(item, provenance) {
    if (busy) return
    setBusy(true); onStatus('')
    try {
      await manager.openDocs.awaitBufferedOps(AbortSignal.timeout(10000))
      const target = activeSourceView(projectId)
      if (!target?.tex) throw new Error('Open the .tex file where the note goes and place the cursor, then insert.')
      if (target.view.state.readOnly) throw new Error('This file is read-only for your account.')
      const body = noteInsertion(item, notes, link.key, provenance)
      const at = Math.min(target.view.state.selection.main.head, target.view.state.doc.length), text = frameAt(body, target.view.state.doc.toString(), at)
      target.view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, annotations: [Transaction.userEvent.of('input.writer-note'), isolateHistory.of('full')], scrollIntoView: true })
      target.view.focus()
      onStatus('Inserted as comment lines (not in the PDF). Ctrl+Z in the editor undoes it.')
    } catch (error) { onStatus(error.message) }
    finally { setBusy(false) }
  }

  if (!notes) return <p className="litralib-hint">Loading reading notes…</p>
  if (notes.failed) return null
  const button = (item, provenance, label = 'Insert as comment') => write ? <button type="button" disabled={busy} onClick={() => void insert(item, provenance)}>{label}</button> : null
  const fields = Object.keys(SUMMARY_LABELS).filter(field => notes.summary.fields?.[field]?.length)
  return <div className="litralib-plan litralib-notes" role="group" aria-label={'Reading notes for ' + link.key}>
    {write && <p className="litralib-hint">Inserted notes are comment lines at the cursor. Collaborators can read anything you insert.</p>}
    <section aria-label="From the paper">
      <h5>From the paper <span className="litralib-state">Original</span></h5>
      {notes.abstract ? <><p className="litralib-pre">{notes.abstract}</p>{button({ kind: 'abstract' }, notes.links.paper, 'Insert abstract as comment')}</> : <p className="litralib-hint">No abstract in the library.</p>}
    </section>
    <section aria-label="Your notes">
      <h5>Your notes <span className="litralib-state">Personal</span></h5>
      {notes.personal.length ? <ul className="litralib-quotes">{notes.personal.map(note => <li key={note.id}>
        {note.quote && <blockquote>{note.quote}</blockquote>}
        <p className="litralib-pre">{note.comment}</p>
        <p className="litralib-hint">{where(note)}{notes.links.notes[note.id] && <> · <a href={notes.links.notes[note.id]} target="_blank" rel="noopener noreferrer">Open in LitraLib ↗</a></>}</p>
        {button({ kind: 'note', note }, notes.links.notes[note.id] || notes.links.paper, 'Insert my note (visible to collaborators)')}
      </li>)}</ul> : <p className="litralib-hint">You have no notes or highlight comments on this paper. Add them in the LitraLib reader.</p>}
    </section>
    <section aria-label="Generated summary">
      <h5>Generated summary <span className="litralib-state">Pi, not reviewed</span>{notes.summary.status === 'outdated' && <> <span className="litralib-state litralib-state-changed">Outdated</span></>}</h5>
      {notes.summary.status === 'restricted' ? <p className="litralib-hint">Saved summaries are not available to your account.</p>
        : notes.summary.status === 'missing' || !fields.length ? <p className="litralib-hint">No saved Pi summary for this paper yet.</p>
        : <>{notes.summary.status === 'outdated' && <p className="litralib-hint">The paper changed after this summary was made.</p>}
          <ul className="litralib-quotes">{fields.map(field => <li key={field}>
            <strong>{SUMMARY_LABELS[field]}</strong>
            {notes.summary.fields[field].length === 1 ? <p className="litralib-pre">{notes.summary.fields[field][0]}</p> : <ul>{notes.summary.fields[field].map((value, index) => <li key={index} className="litralib-pre">{value}</li>)}</ul>}
            {button({ kind: 'summary', field }, notes.links.paper)}
          </li>)}</ul></>}
    </section>
  </div>
}
