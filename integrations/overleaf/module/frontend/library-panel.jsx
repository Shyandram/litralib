// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import getMeta from '@/utils/meta'
import LibraryReferences from './library-references'
import { activeSourceView } from './source-registry'
import { showPlace } from './library-session.mjs'
import { openHighlights } from './source-reference-extension'
import './library-panel.scss'

// `place`: shown as the Sources place of the Lattice shell (Argument is then a place of its own).
export default function LibraryPanel({ place = false, before = null }) {
  const { projectId } = useProjectContext()
  const { write } = usePermissionsContext()
  const [origin, setOrigin] = useState('')
  const [handoff, setHandoff] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const token = useRef(''), generation = useRef(0), running = useRef(false)
  const [identity, setIdentity] = useState(null)
  const [papers, setPapers] = useState([]), [maps, setMaps] = useState([])
  const [search, setSearch] = useState(''), [selected, setSelected] = useState([])
  const [preview, setPreview] = useState(null), [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false), [status, setStatus] = useState('')
  const [view, setView] = useState('papers')
  const [referenceFile, setReferenceFile] = useState('')
  const [signedIn, setSignedIn] = useState(false)

  const clearConnection = () => {
    generation.current++
    token.current = ''
    setTokenInput(''); setIdentity(null); setPapers([]); setMaps([])
    setPreview(null); setConfirmed(false); setSelected([]); setReferenceFile('')
  }
  useEffect(() => {
    let disposed = false
    fetch('/litralib/config', { headers: { Accept: 'application/json' } })
      .then(async r => { if (!r.ok) throw new Error('Ask the administrator to configure the LitraLib connection.'); return r.json() })
      .then(data => { if (!disposed) { setOrigin(data.origin); setHandoff(Boolean(data.handoff)); if (place && data.handoff) showPlace('sources') } })
      .catch(e => { if (!disposed) setStatus(e.message) })
    return () => { disposed = true; token.current = ''; generation.current++ }
  }, [])
  useEffect(() => { clearConnection() }, [projectId])

  async function request(path, body, key = token.current) {
    const response = await fetch(path, {
      method: 'POST', credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken'), 'X-Litralib-Token': key },
      body: JSON.stringify(body), signal: AbortSignal.timeout(45000),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) clearConnection()
      throw new Error(result.error || 'The connection failed. Sign in again or retry.')
    }
    return result
  }
  async function run(operation) {
    if (running.current) return
    running.current = true; setBusy(true); setStatus('')
    const version = generation.current
    try { await operation(() => version === generation.current) }
    catch (e) { setStatus(e.message) }
    finally { running.current = false; setBusy(false) }
  }
  function connect(event) {
    event.preventDefault()
    const key = tokenInput.trim()
    void run(async current => {
      const result = await request('/litralib/query', { action: 'connect' }, key)
      if (!current()) return
      token.current = key; setTokenInput(''); setIdentity(result)
      setStatus(`Connected as ${result.identity.displayName || result.identity.username}.`)
      if (handoff) {
        const source = await request('/litralib/query', { action: 'handoff' }, key)
        if (!current()) return
        setHandoff(false)
        if (source.paper) { setPapers([source.paper]); setSelected([source.paper.id]); setView('papers') }
        if (source.preview) { setPreview(source.preview); setConfirmed(false); setView('maps') }
        setStatus('Your source is ready to review. Choose what to add to this paper.')
      }
    })
  }
  function findPapers(event) {
    event.preventDefault()
    void run(async current => {
      const result = await request('/litralib/query', { action: 'papers', search })
      if (current()) { setPapers(result.papers); setStatus(`${result.papers.length} of ${result.total} matches.`) }
    })
  }
  function openMaps() {
    setView('maps')
    void run(async current => {
      const result = await request('/litralib/query', { action: 'maps' })
      if (current()) { setMaps(result.maps); setStatus(result.maps.length ? '' : 'No saved research maps yet.') }
    })
  }
  const canReadMaps = identity?.token.scopes.includes('research:read')
  return <section className="litralib-panel" aria-label="LitraLib papers and research">
    {before}
    <header><h2>LitraLib</h2>{origin && <a href={origin} target="_blank" rel="noopener noreferrer">Open library ↗</a>}</header>
    <LibraryReferences projectId={projectId} write={write} onSignedIn={setSignedIn} maps={!place} />
    {place && <div className="litralib-actions litralib-place-row"><button type="button" onClick={() => {
      const active = activeSourceView(projectId)
      if (!active || !openHighlights(active.view)) setStatus('Open a .tex file in the editor to see its highlights.')
    }}>Highlights in this paper</button></div>}
    <TokenSection signedIn={signedIn}>
    <p role="status" className="litralib-status">{status}</p>
    {!identity ? <form onSubmit={connect}>
      <p>{handoff ? 'Connect your library to review the source you brought into this paper.' : 'Connect your library to this paper.'}</p>
      <label htmlFor="litralib-token">Personal access token</label>
      <input id="litralib-token" type="password" autoComplete="off" value={tokenInput} onChange={e => setTokenInput(e.target.value)} required />
      <p className="litralib-hint">Create a token in LitraLib → Settings → Agent access. Allow library access and, optionally, research maps. The token stays in this tab's memory until you disconnect or reload.</p>
      <button type="submit" disabled={busy || !origin}>Connect library</button>
    </form> : <>
      <div className="litralib-actions"><button type="button" disabled={busy} onClick={() => setView('papers')} aria-pressed={view === 'papers'}>Papers</button><button type="button" disabled={busy || !canReadMaps} onClick={openMaps} aria-pressed={view === 'maps'}>Research maps</button><button type="button" onClick={clearConnection}>Disconnect</button></div>
      {view === 'papers' ? <>
        <form onSubmit={findPapers}><label htmlFor="litralib-search">Find a paper</label><input id="litralib-search" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Title, author or DOI" /><button type="submit" disabled={busy}>Search library</button></form>
        <p className="litralib-hint">Select papers, add their references, then copy the citation into your document. Imports create a new file and preserve existing bibliography files.</p>
        <button type="button" disabled={busy || !write || !selected.length} onClick={() => void run(async current => {
          const result = await request(`/project/${projectId}/litralib/import`, { action: 'references', ids: selected })
          if (current()) { setReferenceFile(result.name); setStatus(`Added ${result.name} to this paper.`) }
        })}>Add {selected.length || ''} references to this paper</button>
        {referenceFile && <p className="litralib-hint">For BibTeX, include <code>{`\\bibliography{${referenceFile.replace(/\.bib$/, '')}}`}</code> and a bibliography style. For biblatex, use <code>{`\\addbibresource{${referenceFile}}`}</code>.</p>}
        <ul className="litralib-results">{papers.map(paper => <li key={paper.id}>
          <label><input type="checkbox" checked={selected.includes(paper.id)} onChange={e => setSelected(ids => e.target.checked ? [...ids, paper.id].slice(0, 30) : ids.filter(id => id !== paper.id))} /> <strong>{paper.title}</strong></label>
          <p>{[paper.authors, paper.year].filter(Boolean).join(' · ')}</p>
          <div className="litralib-actions"><button type="button" onClick={() => void navigator.clipboard.writeText(`\\cite{ll${paper.id.replaceAll('-', '').toLowerCase()}}`).then(() => setStatus('Citation copied. Paste it into the source editor.')).catch(() => setStatus('Clipboard access failed. Try again from an HTTPS page.'))}>Copy citation</button><a href={`${origin}/#paper=${paper.id}`} target="_blank" rel="noopener noreferrer">Read paper ↗</a></div>
        </li>)}</ul>
      </> : <>
        <p className="litralib-hint">Your saved maps are private here. Importing notes creates a file that this paper's collaborators can read.</p>
        <ul className="litralib-results">{maps.map(map => <li key={map.id}><button type="button" disabled={busy} onClick={() => void run(async current => {
          const result = await request('/litralib/query', { action: 'preview-map', id: map.id })
          if (current()) { setPreview(result); setConfirmed(false) }
        })}>{map.question}</button><a href={`${origin}/research.html?id=${map.id}`} target="_blank" rel="noopener noreferrer">Open map ↗</a></li>)}</ul>
        {preview && <section aria-label="Research import preview"><h3>{preview.question}</h3><pre>{preview.text}</pre><label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> Share this snapshot with this paper's collaborators</label><button type="button" disabled={busy || !write || !confirmed} onClick={() => void run(async current => {
          const result = await request(`/project/${projectId}/litralib/import`, { action: 'research', id: preview.id, revision: preview.revision, confirmShared: confirmed })
          if (current()) { setStatus(`Added ${result.name}. Future map edits do not change this snapshot.`); setConfirmed(false) }
        })}>Add research notes to this paper</button></section>}
      </>}
      {!write && <p>This paper is read-only for your account. You can browse sources and copy citations.</p>}
    </>}
    </TokenSection>
  </section>
}

// Signed-in users get references above; the token connection stays for research maps and older workflows.
function TokenSection({ signedIn, children }) {
  return signedIn ? <details><summary>Research maps and token access</summary>{children}</details> : <>{children}</>
}
