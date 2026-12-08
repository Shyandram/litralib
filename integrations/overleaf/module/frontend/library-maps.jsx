// SPDX-License-Identifier: AGPL-3.0-only
// Research map sections: link a heading of the native project outline to a part of one of your research maps. The
// marker line goes under the heading as an ordinary edit (native OT, History, Ctrl+Z). Only you see what a section is
// linked to, whether the map changed since, and the then/now preview; prose is never rewritten.
// Argument: for the map the project argues from, the section under the cursor with its points, the map's storyline
// with where each point is written, and what is not written yet. Map text reaches only the map's owner.
import { useEffect, useRef, useState } from 'react'
import { Transaction } from '@codemirror/state'
import { isolateHistory } from '@codemirror/commands'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import getMeta from '@/utils/meta'
import { sourceBridge, sourceView, activeSourceView } from './source-registry'
import { frameAt } from '../quotes/frame.mjs'
import { headingInsertPoint } from '../maps/markers.mjs'
import { cursorSection, sameSection, projectMap, argumentView, typeName, storylinePlan } from '../maps/argument.mjs'
import { pendingMap, clearPendingMap, whenReady } from './map-handoff.mjs'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { setAgentFocus } from './agent-focus.mjs'
import { prepareRequest, DRAFT_REQUEST, SHOW_PANEL } from './agent-prepared.mjs'
import { showPhonePane } from './phone-pane.mjs'
import { agentAccess } from './agent-requests.mjs'
import { insertHighlightQuote } from './library-quotes.jsx'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const STATE = { current: 'Up to date', outdated: 'Map changed', gone: 'Removed from the map', unknown: 'Library unreachable' }
const DRAFT = { present: '', missing: 'Marker removed from the draft', duplicate: 'Marker appears twice' }


// Sources' "add a library paper to the .bib" (the same step \cite{ completion uses): the key it is cited by.
async function addReference(projectId, paperId) {
  const response = await fetch(`/project/${projectId}/litralib/references/add`, {
    method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(30000),
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') },
    body: JSON.stringify({ paperId }),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || typeof result.key !== 'string') throw new Error(result.error || 'The paper could not be added to the bibliography. Add it from Sources.')
  return result
}

async function call(projectId, method, path, body) {
  const response = await fetch(`/project/${projectId}/litralib/maps${path}`, {
    method, credentials: 'same-origin', signal: AbortSignal.timeout(30000),
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(result.error || 'Research map links are unavailable. Retry.'), { status: response.status })
  return result
}

// `heading`: off where the panel's tab already says Argument (the Lattice shell's Argument place).
export default function MapSections({ projectId, write, heading = true }) {
  const { pathInFolder } = useFileTreePathContext()
  // Only people the Agent works for get "Draft from these points" (the Agent panel tells the others why it is off).
  const [canAsk, setCanAsk] = useState(false)
  useEffect(() => { let alive = true; void agentAccess(projectId).then(access => { if (alive) setCanAsk(Boolean(access?.allowed)) }); return () => { alive = false } }, [projectId])
  const manager = useEditorManagerContext()
  const [state, setState] = useState(null), [status, setStatus] = useState(''), [busy, setBusy] = useState(false)
  const [linking, setLinking] = useState(false), [maps, setMaps] = useState(null), [map, setMap] = useState(null), [outline, setOutline] = useState(null)
  const [mapId, setMapId] = useState(''), [targetId, setTargetId] = useState(''), [sectionId, setSectionId] = useState('')
  const [preview, setPreview] = useState(null)
  const [argId, setArgId] = useState(''), [argMap, setArgMap] = useState(null), [cursor, setCursor] = useState(null), [argFail, setArgFail] = useState(false)
  const alive = useRef(true), running = useRef(false)
  const flush = () => manager.openDocs.awaitBufferedOps(AbortSignal.timeout(10000))
  const load = () => call(projectId, 'GET', '').then(result => { if (alive.current) setState(result) }, error => { if (alive.current) setStatus(error.message) })
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false } }, [projectId])

  async function run(operation) {
    if (running.current) return
    running.current = true; setBusy(true); setStatus('')
    try { await operation() } catch (error) { if (alive.current) setStatus(error.message) }
    finally { running.current = false; if (alive.current) setBusy(false) }
  }
  const openLinking = () => run(async () => {
    if (linking) { setLinking(false); return }
    await flush()
    const [list, report] = await Promise.all([call(projectId, 'POST', '/list', {}), sourceBridge(projectId)?.session.outline()])
    if (!report) throw new Error('The whole-paper outline is not ready yet. Retry in a moment.')
    setMaps(list.maps); setOutline(report); setLinking(true); setMap(null); setMapId(''); setTargetId(''); setSectionId('')
  })
  // Opened from LitraLib's "Write from this map": start linking with that map chosen (authors only).
  useEffect(() => {
    const id = pendingMap()
    if (!id || !state) return
    clearPendingMap()
    if (!write) { setStatus('You can read this paper only, so you cannot link sections to the map.'); return }
    void run(async () => {
      const [list, report] = await Promise.all([call(projectId, 'POST', '/list', {}), whenReady(async () => { await flush(); return sourceBridge(projectId)?.session.outline() })])
      if (!alive.current) return
      if (!report) throw new Error('The whole-paper outline is not ready yet. Choose Link a section to the map in a moment.')
      if (!list.maps.some(item => item.id === id)) throw new Error('That research map is not available to your account.')
      setMaps(list.maps); setOutline(report); setLinking(true); setTargetId(''); setSectionId('')
      setMapId(id); setMap((await call(projectId, 'POST', '/map', { mapId: id })).map)
      setStatus('Choose a part of the map and the section of your draft it supports.')
    })
  }, [state])
  // The map this paper argues from: the one most of your links point to, unless you chose another.
  const ownMaps = [...new Set((state?.links || []).filter(item => item.mine && item.mapId).map(item => item.mapId))]
  const argument = ownMaps.includes(argId) ? argId : projectMap(state?.links)
  useEffect(() => {
    if (!argument) { setArgMap(null); setArgFail(false); return }
    let current = true
    // A failed refresh keeps the last good answer for the same map; the panel says the map could not be read.
    call(projectId, 'POST', '/map', { mapId: argument }).then(result => { if (current && alive.current) { setArgMap(result.map); setArgFail(!result.map) } },
      () => { if (current && alive.current) { setArgMap(old => old?.id === argument ? old : null); setArgFail(true) } })
    return () => { current = false }
  }, [argument, state])
  // With links to several maps, the chooser needs their names.
  useEffect(() => {
    if (ownMaps.length < 2 || maps) return
    call(projectId, 'POST', '/list', {}).then(result => { if (alive.current) setMaps(old => old || result.maps) }, () => {})
  }, [ownMaps.length, maps])
  // Follow the cursor: the section it is in, worked out from the live text of the open TeX file.
  useEffect(() => {
    if (!argument) { setCursor(null); return }
    let seen = null, at = -1, docId = ''
    const look = () => {
      const active = activeSourceView(projectId)
      if (!active || !active.tex) { if (seen !== null || docId !== 'none') { seen = null; docId = 'none'; setCursor(null) } return }
      const { doc, selection } = active.view.state
      if (doc === seen && selection.main.head === at && active.docId === docId) return
      seen = doc; at = selection.main.head; docId = active.docId
      const section = cursorSection(doc.toString(), at)
      setCursor(old => { const next = section && { ...section, documentId: active.docId }; return JSON.stringify(old) === JSON.stringify(next) ? old : next })
    }
    look()
    const timer = setInterval(look, 400)
    return () => clearInterval(timer)
  }, [argument, projectId])
  const chooseMap = id => run(async () => {
    setMapId(id); setTargetId(''); setMap(null)
    if (id) setMap((await call(projectId, 'POST', '/map', { mapId: id })).map)
  })
  async function openView(documentId, offset) {
    await manager.openDocWithId(documentId, { gotoOffset: offset })
    for (const deadline = performance.now() + 4000; performance.now() < deadline; await wait(50)) {
      const view = sourceView(projectId, documentId)
      if (view) { if (view.state.readOnly) throw new Error('This file is read-only for your account.'); return view }
    }
    throw new Error('The file did not open in the editor. Open it and retry.')
  }
  // Type the marker as an ordinary edit, then record the link once the change has reached the server.
  async function place(view, text, at, plan, map, target) {
    const insert = frameAt(plan.body, text, at)
    view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, annotations: [Transaction.userEvent.of('input.writer-map'), isolateHistory.of('full')], scrollIntoView: true })
    view.focus()
    await flush()
    for (let attempt = 0; ; attempt++) {
      try { await call(projectId, 'POST', '/record', { linkId: plan.linkId, mapId: map, targetId: target }); break }
      catch (error) { if (error.status !== 409 || attempt >= 4) throw error; await flush(); await wait(400) }
    }
  }
  // Coverage: link a point that is not written yet to the section the cursor is in.
  const linkHere = point => run(async () => {
    const active = activeSourceView(projectId)
    if (!active || !active.tex) throw new Error('Open a .tex file and put the cursor in the section first.')
    if (active.view.state.readOnly) throw new Error('This file is read-only for your account.')
    const section = cursorSection(active.view.state.doc.toString(), active.view.state.selection.main.head)
    if (!section) throw new Error('Put the cursor under a section heading first.')
    const plan = await call(projectId, 'POST', '/plan', { mapId: argument, targetId: point.id })
    await flush()
    // The editor may show another file by now, or the cursor may be under another heading: then nothing is typed.
    const still = activeSourceView(projectId)
    if (!still || still.view !== active.view || still.docId !== active.docId || !still.tex || still.view.state.readOnly) throw new Error('The open file changed. Put the cursor in the section again.')
    const text = active.view.state.doc.toString(), now = cursorSection(text, active.view.state.selection.main.head)
    if (!sameSection(section, now)) throw new Error('The section changed. Put the cursor in it again.')
    const at = headingInsertPoint(text, now.offset)
    if (at === null) throw new Error('Put this heading on its own line (only a \\label may follow it), then link it.')
    await place(active.view, text, at, plan, argument, point.id)
    setStatus(`Linked \u201c${section.title}\u201d to ${plan.label}. Ctrl+Z in the editor removes the link marker.`)
    await load()
  })
  // "Link the storyline": every point of the chosen map under the heading its storyline section matches, one marker
  // after another as ordinary edits (Ctrl+Z removes them one by one). Headings move down as markers go in above them.
  const linkStoryline = whole => run(async () => {
    const added = new Map() // documentId -> [{ offset (original), length }]
    let done = 0
    for (const { point, entry } of whole) {
      const { definition } = entry, original = definition.text
      const end = original.indexOf('\n', definition.offset), headingLine = original.slice(definition.offset, end < 0 ? undefined : end)
      const plan = await call(projectId, 'POST', '/plan', { mapId, targetId: point.id })
      await flush()
      const view = await openView(definition.id, definition.offset)
      const text = view.state.doc.toString()
      const offset = definition.offset + (added.get(definition.id) || []).filter(item => item.offset < definition.offset).reduce((sum, item) => sum + item.length, 0)
      if (!text.startsWith(headingLine, offset)) throw new Error(`The section “${entry.title}” changed while linking (${done} of ${whole.length} linked). Open the link panel again.`)
      const at = headingInsertPoint(text, offset)
      if (at === null) throw new Error(`Put the heading “${entry.title}” on its own line (only a \\label may follow it), then link again (${done} of ${whole.length} linked).`)
      await place(view, text, at, plan, mapId, point.id)
      const length = view.state.doc.length - text.length
      added.set(definition.id, [...(added.get(definition.id) || []), { offset: definition.offset, length }])
      done++
    }
    setLinking(false)
    setStatus(`Linked ${done} ${done === 1 ? 'point' : 'points'} of the storyline under their sections. Ctrl+Z in the editor removes the markers.`)
    await load()
  })
  const goTo = place => run(async () => { await manager.openDocWithId(place.documentId, { gotoOffset: place.from }) })
  const link = () => run(async () => {
    const section = outline.entries.find(entry => entry.id === sectionId), target = map?.targets.find(entry => entry.id === targetId)
    if (!section || !target) throw new Error('Choose a part of the map and a section.')
    const { definition } = section
    const plan = await call(projectId, 'POST', '/plan', { mapId, targetId })
    await flush()
    const view = await openView(definition.id, definition.offset)
    const text = view.state.doc.toString(), at = headingInsertPoint(text, definition.offset)
    if (at === null || text.slice(definition.offset, at) !== definition.text.slice(definition.offset, at)) {
      throw new Error(at === null && headingInsertPoint(definition.text, definition.offset) === null ? 'Put this heading on its own line (only a \\label may follow it), then link it.' : 'The section changed. Open the link panel again.')
    }
    await place(view, text, at, plan, mapId, targetId)
    setLinking(false)
    setStatus(`Linked “${section.title}” to ${plan.label}. Ctrl+Z in the editor removes the link marker.`)
    await load()
  })
  // A point's evidence passage (one of the owner's highlights) at the cursor, with its citation: the paper goes into
  // the .bib first when it is not there yet.
  const quoteHere = point => run(async () => {
    const reference = await addReference(projectId, point.quote.paperId)
    await insertHighlightQuote({ projectId, manager, paperId: point.quote.paperId, annotationId: point.quote.annotationId, key: reference.key })
    setStatus(`Quoted${point.quote.page ? ` page ${point.quote.page} of` : ''} ${point.note || 'the passage'} with \\cite{${reference.key}}.${reference.added ? ` Added ${reference.key} to ${reference.path}.` : ''} Ctrl+Z in the editor undoes the quote.`)
  })
  const review = item => run(async () => { await call(projectId, 'POST', '/review', { linkId: item.linkId }); setPreview(null); await load() })
  const forget = item => run(async () => { await call(projectId, 'POST', '/remove', { linkId: item.linkId }); await load() })
  const show = item => run(async () => { await manager.openDocWithId(item.where[0].documentId, { gotoOffset: item.where[0].from }) })

  if (!state) return status ? <p className="litralib-hint">{status}</p> : null
  const sections = outline?.entries.filter(entry => /\.(tex|ltx)$/i.test(entry.definition.path)) || []
  const view = argMap && argMap.id === argument ? argumentView({ map: argMap, links: state.links }) : null
  const here = cursor ? state.links.filter(item => cursor.linkIds.includes(item.linkId)) : []
  // "Draft from these points": the section becomes the Agent's passage and the request is filled in; the author
  // reads it and presses Send. The points themselves travel with every request of their owner (.litralib/points.md).
  const draftHere = async () => {
    const active = activeSourceView(projectId), path = active?.tex ? pathInFolder(active.docId) : null
    const text = path ? active.view.state.doc.toString() : '', now = path ? cursorSection(text, active.view.state.selection.main.head) : null
    if (!now || active.docId !== cursor?.documentId || !sameSection(cursor, now)) { setStatus('The section changed. Put the cursor in it again.'); return }
    if (now.end - now.offset > 20_000) { setStatus('This section is too long to send to the Agent whole. Select the part to draft, then ask the Agent about the selection.'); return }
    // Access may have changed since the panel opened: ask again (a failed read keeps the button from doing anything).
    const access = await agentAccess(projectId).catch(() => null)
    if (!access?.allowed || access.unavailable) { setCanAsk(false); setStatus('The Agent is not available to you right now.'); return }
    const to = now.end, doc = active.view.state.doc
    setAgentFocus(projectId, { source: 'editor', path, from: now.offset, to, text: text.slice(now.offset, to), line: doc.lineAt(now.offset).number, endLine: doc.lineAt(Math.max(now.offset, to - 1)).number })
    prepareRequest(projectId, DRAFT_REQUEST)
    if (!showPhonePane('agent')) window.dispatchEvent(new CustomEvent(SHOW_PANEL, { detail: { panel: 'agent' } }))
  }
  const points = new Map((view?.sections || []).flatMap(section => section.points).map(point => [point.id, point]))
  return <section className="litralib-map-sections" aria-label="Argument">
    {heading && <h4>Argument</h4>}
    <p role="status" className="litralib-status">{status}</p>
    {ownMaps.length > 1 && <div className="litralib-argument-choice"><label htmlFor="litralib-argument-map">Research map</label>
      <select id="litralib-argument-map" value={argument} onChange={event => setArgId(event.target.value)}>
        {ownMaps.map(id => <option key={id} value={id}>{maps?.find(item => item.id === id)?.question || (id === argMap?.id ? argMap.question : 'Another research map')}</option>)}
      </select></div>}
    {argument && argFail && <p className="litralib-hint litralib-argument-fail">{view ? 'This research map could not be read just now; what is shown may be out of date.' : 'This research map could not be read. It may have been deleted, or the library is not reachable.'}</p>}
    {view && <div className="litralib-argument">
      <p className="litralib-coverage">{view.total ? `${view.written} of ${view.total} points written` : 'This map has no points yet'}{view.attention.length ? `; ${view.attention.length} ${view.attention.length === 1 ? 'needs' : 'need'} a look` : ''}</p>
      <div className="litralib-here" role="group" aria-label="This section">
        <h5>This section</h5>
        {!cursor ? <p className="litralib-hint">Put the cursor under a section heading in a .tex file to see what it argues.</p> : <>
          <p className="litralib-here-title"><strong>{cursor.title || 'Untitled section'}</strong></p>
          {here.length ? <ul className="litralib-points">{here.map(item => { const point = item.mine && item.mapId === argument ? points.get(item.targetId) : null; return <li key={item.linkId}>
            {item.mine ? <><span className="litralib-point-type">{typeName(item.targetType)}</span> <strong>{point?.label || item.label}</strong>{' '}
              <span className={'litralib-state litralib-state-' + item.state}>{STATE[item.state] || item.state}</span>
              {point?.note ? <p className="litralib-hint">From: {point.note}</p> : null}
              {point?.text ? <p className="litralib-pre">{point.text}</p> : null}
              {write && point?.quote ? <div className="litralib-actions"><button type="button" disabled={busy} title="Insert this passage at the cursor with its citation" onClick={() => void quoteHere(point)}>Quote here</button></div> : null}</> : <span className="litralib-state">Research link</span>}
          </li> })}</ul> : <p className="litralib-hint">No map point is linked under this heading yet.</p>}
          {write && canAsk && here.some(item => item.mine) && <div className="litralib-actions"><button type="button" className="litralib-draft" disabled={busy} onClick={() => void draftHere()}>Draft from these points</button></div>}
        </>}
      </div>
      {view.attention.length ? <div role="group" aria-label="Needs a look"><h5>Needs a look</h5>
        <ul className="litralib-points">{view.attention.map(item => <li key={item.linkId}>
          <strong>{item.heading || 'Section'}</strong> {'\u2192'} {item.label}{' '}<span className={'litralib-state litralib-state-' + item.state}>{STATE[item.state] || item.state}</span>
          <div className="litralib-actions"><button type="button" disabled={busy} onClick={() => void show(item)}>Show section</button></div>
        </li>)}</ul></div> : null}
      <details className="litralib-storyline">
        <summary>Storyline: where each point is written</summary>
        {view.sections.map(section => <div key={section.id} role="group" aria-label={section.title}>
          <h5>{section.title}</h5>
          {section.points.length ? <ul className="litralib-points">{section.points.map(point => <li key={point.id} data-point={point.id}>
            <span className="litralib-point-type">{typeName(point.type)}</span> <strong>{point.label || '(empty)'}</strong>
            {point.note ? <p className="litralib-hint">From: {point.note}</p> : null}
            <div className="litralib-actions">
              {write && point.quote ? <button type="button" disabled={busy} title="Insert this passage at the cursor with its citation" onClick={() => void quoteHere(point)}>Quote here</button> : null}
              {point.written.length ? point.written.slice(0, 5).map(place => <button key={place.linkId} type="button" disabled={busy} onClick={() => void goTo(place)}>Written in {place.heading || 'the draft'}</button>)
                : <><span className="litralib-state litralib-state-unlinked">Not written yet</span>
                  {write && <button type="button" disabled={busy || !cursor} title={cursor ? '' : 'Put the cursor in a section first'} onClick={() => void linkHere(point)}>Link to this section</button>}</>}
            </div>
          </li>)}</ul> : <p className="litralib-hint">Nothing in the map for this section yet.</p>}
        </div>)}
      </details>
      <h5>Sections linked to research maps</h5>
    </div>}
    {!view && <h5>Sections linked to research maps</h5>}
    {write && state.signedIn && <button type="button" disabled={busy} aria-expanded={linking} onClick={() => void openLinking()}>{linking ? 'Close' : 'Link a section to a map'}</button>}
    {linking && <div className="litralib-plan" role="group" aria-label="Link a section to a research map">
      {!maps.length ? <p className="litralib-hint">You have no research maps yet. Create one in LitraLib, then come back.</p> : <>
        <label htmlFor="litralib-map-choice">Research map</label>
        <select id="litralib-map-choice" value={mapId} disabled={busy} onChange={event => void chooseMap(event.target.value)}>
          <option value="">Choose a map…</option>
          {maps.map(item => <option key={item.id} value={item.id}>{item.question}</option>)}
        </select>
        {map && (() => {
          const whole = storylinePlan({ map, links: state.links, entries: sections })
          const where = [...new Set(whole.map(item => item.entry.id))].map(id => { const entry = whole.find(item => item.entry.id === id).entry; return `${entry.title} (${whole.filter(item => item.entry.id === id).length})` })
          return <div className="litralib-storyline-link" role="group" aria-label="Link the whole storyline">
            <p className="litralib-hint">{whole.length ? `Link ${whole.length} ${whole.length === 1 ? 'point' : 'points'} of the storyline under the headings that match: ${where.join(', ')}.` : 'No point is left to link under a matching heading (Introduction, Related work, Method, Experiments, Conclusion).'}</p>
            {whole.length ? <button type="button" disabled={busy} onClick={() => void linkStoryline(whole)}>Link the storyline</button> : null}
            <p className="litralib-hint">Or link one part at a time:</p>
          </div>
        })()}
        {map && <><label htmlFor="litralib-map-target">Part of the map</label>
          <select id="litralib-map-target" value={targetId} disabled={busy} onChange={event => setTargetId(event.target.value)}>
            <option value="">Choose a part…</option>
            {map.targets.map(item => <option key={item.id} value={item.id}>{typeName(item.type) + ': ' + (item.label || '(empty)').slice(0, 120)}</option>)}
          </select></>}
        {targetId && <><label htmlFor="litralib-map-section">Section in this paper</label>
          {sections.length ? <select id="litralib-map-section" value={sectionId} disabled={busy} onChange={event => setSectionId(event.target.value)}>
            <option value="">Choose a section…</option>
            {sections.map(entry => <option key={entry.id} value={entry.id}>{' '.repeat(2 * entry.depth) + [entry.number, entry.title].filter(Boolean).join(' ')}</option>)}
          </select> : <p className="litralib-hint">No section headings were found from the main document.</p>}</>}
        <p className="litralib-hint">A marker comment goes on the line after the heading. Collaborators see that the section has a research link, never which map or what it says.</p>
        <button type="button" disabled={busy || !sectionId || !targetId} onClick={() => void link()}>Link section</button>
      </>}
      {outline?.limited.length ? <p className="litralib-hint">{outline.limited.join(' ')}</p> : null}
    </div>}
    {state.links.length ? <ul className="litralib-links litralib-map-links">{state.links.map(item => <li key={item.linkId}>
      <div><strong>{item.heading || 'Section'}</strong>{item.mine && <> → {typeName(item.targetType)}: {item.label}</>}{' '}
        {item.mine ? <span className={'litralib-state litralib-state-' + item.state}>{STATE[item.state] || item.state}</span> : <span className="litralib-state">Research link</span>}
        {DRAFT[item.draft] && <> <span className="litralib-state litralib-state-missing">{DRAFT[item.draft]}</span></>}
        {item.draft === 'present' && !item.heading && <> <span className="litralib-state litralib-state-missing">Not under a heading</span></>}</div>
      <div className="litralib-actions">
        {item.where[0] && <button type="button" disabled={busy} onClick={() => void show(item)}>Show section</button>}
        {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer">Open in LitraLib ↗</a>}
        {item.preview && <button type="button" disabled={busy} aria-expanded={preview === item.linkId} onClick={() => setPreview(preview === item.linkId ? null : item.linkId)}>Compare with the map</button>}
        {(item.mine || item.draft === 'missing') && write && <button type="button" className="litralib-link" disabled={busy} onClick={() => void forget(item)}>Forget</button>}
      </div>
      {item.preview && preview === item.linkId && <div className="litralib-plan" role="group" aria-label={'Map changes for ' + (item.heading || 'this section')}>
        <div className="litralib-compare">
          <div><h5>When you linked or last reviewed</h5><p><strong>{item.preview.then.label}</strong></p><p className="litralib-pre">{item.preview.then.text || '—'}</p></div>
          <div><h5>In the map now</h5><p><strong>{item.preview.now.label}</strong></p><p className="litralib-pre">{item.preview.now.text || '—'}</p></div>
        </div>
        <p className="litralib-hint">Nothing in the draft changes. Edit the section yourself if needed, then mark the change reviewed.</p>
        <button type="button" disabled={busy} onClick={() => void review(item)}>Mark reviewed</button>
      </div>}
    </li>)}</ul> : !linking && <p className="litralib-hint">No sections are linked to research maps yet.</p>}
  </section>
}
