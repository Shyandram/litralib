// SPDX-License-Identifier: AGPL-3.0-only
// Library references for people signed in with their library account: find a paper, link an existing .bib entry or
// add one, and pull later library changes into linked entries. Source edits are ordinary editor changes (native OT,
// History, Ctrl+Z); the server only plans and records links after rechecking the current source.
import { useEffect, useRef, useState } from 'react'
import { Transaction } from '@codemirror/state'
import { isolateHistory } from '@codemirror/commands'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import getMeta from '@/utils/meta'
import { sourceView } from './source-registry'
import { QuotePicker, ProjectQuotes } from './library-quotes'
import MapSections from './library-maps'
import { ReadingNotes } from './library-notes'
import { librarySession, LIBRARY_RETRY } from './library-session.mjs'

const STATUS = { current: 'Up to date', same: 'Matches the library', changed: 'Library changed', missing: 'Entry not found', duplicate: 'Key used twice', conflict: 'Different paper', unavailable: 'Not available to you' }
const digest = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

export default function LibraryReferences({ projectId, write, onSignedIn, maps = true }) {
  const manager = useEditorManagerContext()
  const [state, setState] = useState(null), [papers, setPapers] = useState([]), [search, setSearch] = useState('')
  const [plan, setPlan] = useState(null), [preview, setPreview] = useState(null), [busy, setBusy] = useState(false), [status, setStatus] = useState('')
  const [quoting, setQuoting] = useState(null), [quotesVersion, setQuotesVersion] = useState(0), [reading, setReading] = useState(null)
  const [filter, setFilter] = useState(''), [finding, setFinding] = useState(null)
  const generation = useRef(0), running = useRef(false)

  async function call(method, path, body) {
    const response = await fetch(`/project/${projectId}/litralib/references${path}`, {
      method, credentials: 'same-origin', signal: AbortSignal.timeout(30000),
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw Object.assign(new Error(result.error || 'Library references are unavailable. Retry.'), { status: response.status })
    return result
  }
  async function run(operation) {
    if (running.current) return
    running.current = true; setBusy(true); setStatus('')
    const version = generation.current
    try { await operation(() => version === generation.current) }
    catch (error) { setStatus(error.message) }
    finally { running.current = false; setBusy(false) }
  }
  const refresh = current => call('GET', '').then(result => { if (current()) { setState(result); librarySession(projectId).set(result.signedIn); onSignedIn?.(result.signedIn) } })
  const flush = () => manager.openDocs.awaitBufferedOps(AbortSignal.timeout(10000))
  useEffect(() => {
    generation.current++; setState(null); setPapers([]); setPlan(null); setPreview(null)
    // A failed first read still answers the other places (they would wait forever otherwise); the error shows here.
    void run(current => refresh(current).catch(error => { if (current()) librarySession(projectId).fail(); throw error }))
    const retry = () => void run(current => refresh(current))
    window.addEventListener(LIBRARY_RETRY, retry)
    return () => { generation.current++; window.removeEventListener(LIBRARY_RETRY, retry) }
  }, [projectId])

  // Open the .bib file in the editor and return its view once it is ready.
  async function openView(documentId) {
    await manager.openDocWithId(documentId)
    for (const deadline = performance.now() + 4000; performance.now() < deadline; await wait(50)) {
      const view = sourceView(projectId, documentId)
      if (view) {
        if (view.state.readOnly) throw new Error('This file is read-only for your account.')
        return view
      }
    }
    throw new Error('The bibliography file is still opening. Try again.')
  }
  function dispatch(view, from, to, insert) {
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length - (insert.endsWith('\n') ? 1 : 0) }, annotations: [Transaction.userEvent.of('input.writer-reference'), isolateHistory.of('full')], scrollIntoView: true })
    view.focus()
  }
  // The server reads the source after our change has reached it; retry briefly while it catches up.
  async function record(path, body) {
    for (let attempt = 0; ; attempt++) {
      try { return await call('POST', path, body) }
      catch (error) { if (error.status !== 409 || attempt >= 4) throw error; await flush(); await wait(400) }
    }
  }

  const find = event => {
    event.preventDefault()
    void run(async current => {
      const result = await call('POST', '/search', { search })
      if (current()) { setPapers(result.papers); setPlan(null); setStatus(result.papers.length ? '' : 'No matching papers in your library.') }
    })
  }
  const choose = (paper, documentId) => run(async current => {
    await flush()
    const result = await call('POST', '/plan', { paperId: paper.id, ...(documentId ? { documentId } : {}) })
    if (current()) setPlan({ ...result, paper })
  })
  const link = (paper, match) => run(async current => {
    await call('POST', '/link', { paperId: paper.id, key: match.key, documentId: match.documentId })
    if (!current()) return
    setPlan(null); setStatus(`Linked ${match.key} to “${paper.title}”. Cite it with \\cite{${match.key}}.`); await refresh(current)
  })
  const add = (paper, target) => run(async current => {
    await flush()
    const view = await openView(target.documentId)
    if (!current()) return
    if (view.state.doc.length !== target.at || await digest(view.state.doc.toString()) !== target.hash) {
      setPlan(null); throw new Error('The bibliography file changed. Choose the paper again to preview the current file.')
    }
    dispatch(view, target.at, target.at, target.insert)
    await flush()
    await record('/link', { paperId: paper.id, key: target.key, documentId: target.documentId })
    if (!current()) return
    setPlan(null); setStatus(`Added ${target.key} to ${target.path}. Cite it with \\cite{${target.key}}. Ctrl+Z in the editor undoes the addition.`); await refresh(current)
  })
  const update = item => run(async current => {
    await flush()
    const view = await openView(item.documentId)
    if (!current()) return
    const text = view.state.doc.toString()
    let from = text.slice(item.from, item.from + item.before.length) === item.before ? item.from : -1
    if (from < 0) { const first = text.indexOf(item.before); if (first >= 0 && text.indexOf(item.before, first + 1) < 0) from = first }
    if (from < 0) { setPreview(null); throw new Error(`Entry ${item.key} changed since the preview. Review it again.`) }
    dispatch(view, from, from + item.before.length, item.after)
    await flush()
    await record('/updated', { key: item.key })
    if (!current()) return
    setPreview(null); setStatus(`Updated ${item.key} from the library. Ctrl+Z in the editor undoes it.`); await refresh(current)
  })
  const accept = item => run(async current => { await call('POST', '/updated', { key: item.key }); if (current()) await refresh(current) })
  const unlink = item => run(async current => { await call('POST', '/unlink', { key: item.key }); if (current()) { setStatus(`${item.key} is no longer linked. The entry stays in the bibliography.`); await refresh(current) } })
  const show = item => run(async () => { await manager.openDocWithId(item.documentId, { gotoOffset: item.from }) })
  const copyCite = key => void navigator.clipboard.writeText(`\\cite{${key}}`).then(() => setStatus(`Copied \\cite{${key}}. Paste it into the source editor.`)).catch(() => setStatus('Clipboard access failed. Try again from an HTTPS page.'))
  // An entry that is not linked yet: search the library by its title, then link the chosen paper to this key.
  const findFor = row => run(async current => {
    setFinding({ key: row.key, papers: null })
    const result = await call('POST', '/search', { search: (row.title || row.key).slice(0, 300) })
    if (current()) setFinding({ key: row.key, papers: result.papers.slice(0, 5) })
  })
  const linkTo = (paper, row) => run(async current => {
    await flush()
    await call('POST', '/link', { paperId: paper.id, key: row.key, documentId: row.documentId })
    if (!current()) return
    setFinding(null); setStatus(`Linked ${row.key} to “${paper.title}”.`); await refresh(current)
  })

  if (!state) return <section className="litralib-references" aria-label="Library references"><p role="status" className="litralib-status">{status || 'Loading the paper’s references…'}</p></section>
  // The paper's references: every .bib entry (file order), with its library link if it has one. Links whose entry
  // is gone stay listed so they can be found and unlinked.
  const links = new Map(state.links.map(item => [item.key, item]))
  const rows = (state.entries || []).map(entry => ({ ...entry, link: links.get(entry.key) || null }))
  for (const item of state.links) if (!rows.some(row => row.key === item.key)) rows.push({ key: item.key, title: item.title || '', authors: '', year: '', cited: null, documentId: null, link: item })
  const query = filter.trim().toLowerCase()
  const shown = query ? rows.filter(row => [row.key, row.title, row.authors, row.year].join(' ').toLowerCase().includes(query)) : rows
  const uncited = rows.filter(row => row.cited === 0).length
  return <section className="litralib-references" aria-label="Library references">
    <div className="litralib-refs-head"><h3>References in this paper</h3><span className="litralib-count">{rows.length}</span></div>
    <p className="litralib-hint">{rows.length ? `From the paper’s .bib files${uncited ? ` · ${uncited} not cited yet` : ''}.` : state.files.length ? 'The bibliography is empty. Add papers from your library below.' : 'This paper has no .bib file yet. Add a paper from your library below, or create references.bib in the file tree.'}</p>
    <p role="status" className="litralib-status">{status}</p>
    {rows.length > 5 && <input className="litralib-filter" type="search" aria-label="Filter references" placeholder="Filter by title, author, year or key" value={filter} onChange={e => setFilter(e.target.value)} />}
    <ul className="litralib-links litralib-refs">{shown.map(row => { const item = row.link; return <li key={(row.documentId || '') + ':' + (row.from ?? row.key)}>
      <strong className="litralib-ref-title">{row.title || row.key}</strong>
      {(row.authors || row.year || row.venue) && <p className="litralib-ref-byline">{[shortAuthors(row.authors), row.year, row.venue].filter(Boolean).join(' · ')}</p>}
      <div className="litralib-ref-meta"><code>{row.key}</code>
        {row.cited === 0 && <span className="litralib-state litralib-state-uncited">Not cited</span>}
        {row.cited > 0 && <span className="litralib-cited">Cited {row.cited}×</span>}
        {item ? <span className={'litralib-state litralib-state-' + item.status}>{STATUS[item.status] || item.status}</span> : state.signedIn && <span className="litralib-state litralib-state-unlinked">Not in your library</span>}
      </div>
      {item?.message && <p className="litralib-hint">{item.message}</p>}
      <div className="litralib-actions">
        {row.documentId && <button type="button" disabled={busy} onClick={() => void show(row)}>Show entry</button>}
        <button type="button" onClick={() => copyCite(row.key)}>Copy \cite</button>
        {item?.url && <a href={item.url} target="_blank" rel="noopener noreferrer">Open in LitraLib ↗</a>}
        {item?.status === 'changed' && write && <button type="button" disabled={busy} onClick={() => setPreview(preview?.key === item.key ? null : item)} aria-expanded={preview?.key === item.key}>Review changes</button>}
        {item?.status === 'same' && write && <button type="button" disabled={busy} onClick={() => void accept(item)}>Mark up to date</button>}
        {write && item?.url && <button type="button" disabled={busy} aria-expanded={quoting === item.key} onClick={() => setQuoting(quoting === item.key ? null : item.key)}>Quote a highlight</button>}
        {item?.url && <button type="button" disabled={busy} aria-expanded={reading === item.key} onClick={() => setReading(reading === item.key ? null : item.key)}>Reading notes</button>}
        {!item && state.signedIn && write && row.documentId && <button type="button" disabled={busy} aria-expanded={finding?.key === row.key} onClick={() => finding?.key === row.key ? setFinding(null) : void findFor(row)}>Find in library</button>}
        {item && write && <button type="button" className="litralib-link" disabled={busy} onClick={() => void unlink(item)}>Unlink</button>}
      </div>
      {finding?.key === row.key && <div className="litralib-plan" role="group" aria-label={'Library matches for ' + row.key}>
        {!finding.papers ? <p className="litralib-hint">Searching your library…</p> : finding.papers.length ? <ul className="litralib-results">{finding.papers.map(paper => <li key={paper.id}>
          <strong>{paper.title}</strong><p>{[paper.authors, paper.year].filter(Boolean).join(' · ')}</p>
          <div className="litralib-actions"><button type="button" disabled={busy} onClick={() => void linkTo(paper, row)}>Link to {row.key}</button>{paper.url && <a href={paper.url} target="_blank" rel="noopener noreferrer">Open in LitraLib ↗</a>}</div>
        </li>)}</ul> : <p className="litralib-hint">No paper with this title in your library.</p>}
        <button type="button" className="litralib-link" onClick={() => setFinding(null)}>Cancel</button>
      </div>}
      {item && preview?.key === item.key && <div className="litralib-plan" role="group" aria-label={'Library changes for ' + item.key}>
        <table><thead><tr><th>Field</th><th>In the paper</th><th>In the library</th></tr></thead><tbody>{item.changes.map(change => <tr key={change.field}><td>{change.field}</td><td>{change.before || '—'}</td><td>{change.after || '(removed)'}</td></tr>)}</tbody></table>
        <p className="litralib-hint">The citation key and fields the library does not have stay as they are.</p>
        <button type="button" disabled={busy} onClick={() => void update(item)}>Apply to {item.path}</button>
      </div>}
      {item && reading === item.key && <ReadingNotes projectId={projectId} link={item} write={write} onStatus={setStatus} />}
      {item && quoting === item.key && <QuotePicker projectId={projectId} link={item} onStatus={setStatus} onInserted={() => setQuotesVersion(value => value + 1)} />}
    </li> })}</ul>
    {query && !shown.length && <p className="litralib-hint">No reference matches “{filter}”.</p>}
    {state.signedIn && <section className="litralib-add" aria-label="Add from your library">
      <h4>Add from your library</h4>
      <form onSubmit={find}><label htmlFor="litralib-ref-search">Find a paper</label><input id="litralib-ref-search" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Title, author or DOI" /><button type="submit" disabled={busy}>Search</button></form>
      {plan ? <div className="litralib-plan" role="group" aria-label="Add reference">
        <h4>{plan.paper.title}</h4>
        {plan.matches.length ? <>
          <p>Already in this paper:</p>
          <ul>{plan.matches.map(match => <li key={match.documentId + match.key}><code>{match.key}</code> in {match.path} ({match.reason === 'linked' ? 'linked' : match.reason === 'doi' ? 'same DOI' : 'same arXiv ID'})
            {match.reason !== 'linked' && write && !match.linkedTo && <button type="button" disabled={busy} onClick={() => void link(plan.paper, match)}>Link this entry</button>}
            {match.linkedTo && <span> — linked to another paper</span>}</li>)}</ul>
        </> : null}
        {!plan.files.length ? <p>This paper has no .bib file yet. Create one (for example <code>references.bib</code>) in the file tree, then search again.</p>
          : plan.add ? <>
            <p>{plan.matches.length ? 'Or add a separate new entry' : 'New entry'} to <strong>{plan.add.path}</strong>{plan.files.length > 1 && <> (<button type="button" className="litralib-link" disabled={busy} onClick={() => setPlan({ ...plan, add: null })}>choose another file</button>)</>}:</p>
            <pre className="litralib-entry">{plan.add.entry}</pre>
            {write && <button type="button" disabled={busy} onClick={() => void add(plan.paper, plan.add)}>{plan.matches.length ? 'Add anyway' : 'Add to ' + plan.add.path}</button>}
          </> : <><p>Choose the bibliography file:</p><div className="litralib-actions">{plan.files.map(file => <button key={file.id} type="button" disabled={busy} onClick={() => void choose(plan.paper, file.id)}>{file.path}</button>)}</div></>}
        <button type="button" className="litralib-link" onClick={() => setPlan(null)}>Cancel</button>
      </div> : <ul className="litralib-results">{papers.map(paper => <li key={paper.id}>
        <strong>{paper.title}</strong><p>{[paper.authors, paper.year, paper.journal || paper.booktitle].filter(Boolean).join(' · ')}</p>
        <div className="litralib-actions"><button type="button" disabled={busy} onClick={() => void choose(paper)}>{write ? 'Use in this paper' : 'Check in this paper'}</button>{paper.url && <a href={paper.url} target="_blank" rel="noopener noreferrer">Open in LitraLib ↗</a>}</div>
      </li>)}</ul>}
    </section>}
    {state.signedIn && <ProjectQuotes projectId={projectId} write={write} version={quotesVersion} />}
    {maps && state.signedIn && <MapSections projectId={projectId} write={write} />}
    {state.limited.length ? <p className="litralib-hint">Some files could not be read: {state.limited.join(' ')}</p> : null}
  </section>
}

// "He, Kaiming and Zhang, Xiangyu and Ren, Shaoqing and Sun, Jian" -> "He, Zhang, Ren et al."
function shortAuthors(authors) {
  const names = String(authors || '').split(/\s+and\s+/i).map(name => name.trim()).filter(Boolean)
  const surname = name => name.includes(',') ? name.split(',')[0].trim() : name.split(/\s+/).at(-1)
  if (!names.length) return ''
  if (/^others$/i.test(names.at(-1))) names.pop()
  return names.slice(0, 3).map(surname).join(', ') + (names.length > 3 || /\band others$/i.test(authors) ? ' et al.' : '')
}
