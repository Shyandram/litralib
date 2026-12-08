// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { OLModal, OLModalHeader, OLModalTitle, OLModalBody, OLModalFooter } from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import getMeta from '@/utils/meta'
import { reviewResults } from './review-rows.mjs'
import './bibliography-review.scss'
const PAGE_SIZE = 30
const entryId = entry => `${entry.definition.id}:${entry.definition.offset}`
const healthLabels = { retracted: 'Retraction or withdrawal notice reported', expressionOfConcern: 'Expression of concern reported', corrected: 'Correction notice reported', replaced: 'Replacement or new-version notice reported', unknown: 'No recognized matching notice in this lookup', unavailable: 'Notice check unavailable' }
const providerName = name => ({arxiv:'arXiv',crossref:'Crossref'}[name] || name)
const limitName = name => ({'arxiv-title-search':'arXiv title search has not run','publisher-proceedings-refinement':'publisher and proceedings verification has not run','arxiv-not-configured':'arXiv access is not configured','arxiv-journal-reference-author-supplied':'arXiv journal text is author supplied','Semantic-Scholar':'Semantic Scholar has not been checked',DBLP:'DBLP has not been checked',OpenAlex:'OpenAlex has not been checked','inline-author-initials':'inline authors may be abbreviated','inline-prose-not-rewritten':'inline prose is not rewritten','search-first-five':'only the first five search results were checked','unsupported-search-record':'some search records could not be read'}[name] || 'additional metadata coverage is incomplete')
function noticeLink(value) { try { const url = new URL(value); return url.origin === 'https://doi.org' && !url.username && !url.password ? url.href : null } catch { return null } }
function Proposal({ result, label = 'Metadata preview', onReview }) {
  return <details className="writer-audit-preview" onToggle={event => { if (event.currentTarget.open) onReview?.() }}><summary>{label}</summary>
    {result.changes?.length > 0 && <ul>{result.changes.map((change, i) => <li key={i}><strong>{change.field}</strong>: <span>{change.before || '(empty)'}</span> → <span>{change.after || '(removed)'}</span></li>)}</ul>}
    <h4>Current entry</h4><pre>{result.before}</pre>
    {result.after && <><h4>Proposed entry · preview only</h4><pre>{result.after}</pre></>}
  </details>
}
function SavedResult({ row, keeping, canWrite, onKeep, onApply, onUndo, onRecover }) {
  const [reviewed, setReviewed] = useState({metadata:false,local:false})
  const inline = row.kind === 'inline' || row.result.readOnly === true
  const eligible = !inline && !row.informational && ['review','kept','undone','conflict'].includes(row.decision)
  const labels = {kept:'Kept current entry',applied:'Applied to bibliography',undone:'Change undone',pending:'Change awaiting confirmation',unknown:'Change status is uncertain',conflict:'Saved change was not applied'}
  const result = row.result, health = result.health, link = noticeLink(health?.link)
  return <section className="writer-audit-result" aria-label="Saved reference review">
    <p><strong>{labels[row.decision] || 'Saved review'}</strong> · {result.message}</p>
    {health && <p>{healthLabels[health.kind] || 'Unrecognized notice outcome'}{health.stale ? ' · stale result; refresh failed' : ''}{health.limited ? ' · incomplete notice coverage' : ''}{health.checkedAt ? ` · checked ${health.checkedAt.slice(0, 10)}` : ''}{link && <> · <a href={link} target="_blank" rel="noopener noreferrer">Read notice source</a></>}</p>}
    {result.sources?.length > 0 && <ul className="writer-audit-sources">{result.sources.map((source, i) => <li key={i}>{source.source} {source.purpose || 'metadata'}: {source.outcome.replaceAll('_', ' ')}</li>)}</ul>}
    {inline && <p>Inline comparison · edit the prose manually in source. This review cannot replace or undo inline text.</p>}
    {inline && result.reference && <details className="writer-audit-preview"><summary>Inline comparison</summary>{result.changes?.length > 0 && <ul>{result.changes.map((change, i) => <li key={i}><strong>{change.field}</strong>: {change.before || '(empty)'} → {change.after}</li>)}</ul>}<h4>Inline source as checked</h4><pre>{row.sourceText}</pre><h4>Matched record · reference only</h4><pre>{result.reference}</pre></details>}
    {!inline && result.after && <Proposal result={result} onReview={() => setReviewed(value => ({...value,metadata:true}))} />}
    {result.candidate && <details className="writer-audit-preview"><summary>Conflicting candidate · no replacement offered</summary><p>Identity differences: {result.candidate.reasons?.join(', ') || 'record unavailable'}{result.candidate.truncated ? ' · candidate preview was shortened' : ''}</p><pre>{result.candidate.bibtex}</pre></details>}
    {result.localRepair?.after && <Proposal result={result.localRepair} label="Separate local cleanup preview" onReview={() => setReviewed(value => ({...value,local:true}))} />}
    {result.coverage?.source?.length > 0 && <p>Source coverage is incomplete: {result.coverage.source.join(' ')}</p>}
    <p className="writer-audit-limits">{result.coverage?.providers?.length ? `Provider checks: ${result.coverage.providers.map(providerName).join(", ")}. ` : "No online provider check completed. "}{result.coverage?.limitations?.length > 0 && <>Limits: {[...new Set(result.coverage.limitations)].map(limitName).join("; ")}. </>}A match or an absent notice does not verify a publication.</p>
    {row.informational && <p>{row.formatted ? 'Entry formatting changed. This saved review is informational; check the current entry again before applying.' : 'Source differs from this saved change. Refresh and inspect History before changing it.'}</p>}
    {!inline && !canWrite && <p>Writer access is required to apply, undo or recover a change. You can still check and keep your own reviews.</p>}
    <div className="writer-audit-actions">
      {eligible && result.after && <OLButton variant="primary" disabled={keeping || !canWrite || !reviewed.metadata} onClick={() => onApply('metadata')}>Apply metadata changes</OLButton>}
      {eligible && result.localRepair?.after && <OLButton variant="secondary" disabled={keeping || !canWrite || !reviewed.local} onClick={() => onApply('local')}>Apply local cleanup</OLButton>}
      {!inline && row.decision === 'applied' && <OLButton variant="secondary" disabled={keeping || !canWrite || row.informational} onClick={onUndo}>Undo this change</OLButton>}
      {['pending','unknown'].includes(row.decision) && <OLButton variant="secondary" disabled={keeping || !canWrite} onClick={onRecover}>Check change status</OLButton>}
      <OLButton variant="secondary" disabled={keeping || row.informational || ['pending','unknown','applied','kept'].includes(row.decision)} onClick={onKeep}>Keep current entry</OLButton>
    </div>
    {eligible && (result.after || result.localRepair?.after) && <p>Open the corresponding preview before applying. Changes affect the shared bibliography and are recorded in native History.</p>}
  </section>
}
export default function BibliographyReviewDialog({ session, audit, onClose }) {
  const generation = useRef(0), live = useRef(true), entryNodes = useRef(new Map())
  const [queueTarget, setQueueTarget] = useState(null), [onlineExpanded, setOnlineExpanded] = useState(false)
  const [report, setReport] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(true)
  const [query, setQuery] = useState(''), [page, setPage] = useState(0), [opening, setOpening] = useState(null)
  const [selected, setSelected] = useState([]), [confirmed, setConfirmed] = useState(false), [checking, setChecking] = useState(false)
  const [keeping, setKeeping] = useState(null), [progress, setProgress] = useState(null), [status, setStatus] = useState(''), [failures, setFailures] = useState([])
  const [savedError, setSavedError] = useState(''), [savedLoading, setSavedLoading] = useState(false), [, setSavedVersion] = useState(0)
  const current = version => live.current && version === generation.current
  async function loadSaved(version) {
    if (!audit) return
    setSavedLoading(true); setSavedError('')
    try { await audit.load(); if (current(version)) setSavedVersion(value => value + 1) }
    catch (failure) { if (current(version) && failure.name !== 'AbortError') setSavedError(failure.message || 'Saved reviews are unavailable. Retry.') }
    finally { if (current(version)) setSavedLoading(false) }
  }
  async function refresh() {
    const version = ++generation.current
    audit?.cancel(); setChecking(false); setKeeping(null); setSelected([]); setProgress(null); setFailures([]); setStatus('')
    setLoading(true); setError(''); setReport(null); setOpening(null)
    void loadSaved(version)
    try { const result = await session.review(); if (current(version)) { setReport(result); setPage(0) } }
    catch (failure) { if (current(version)) setError(failure instanceof Error ? failure.message : 'The bibliography could not be checked. Retry shortly.') }
    finally { if (current(version)) setLoading(false) }
  }
  useEffect(() => {
    live.current = true; void refresh()
    return () => { live.current = false; generation.current++; audit?.cancel() }
  }, [session, audit])
  const close = () => { live.current = false; generation.current++; audit?.cancel(); onClose() }
  async function open(entry) {
    const version = generation.current
    setError(''); setOpening(entry)
    try {
      await session.navigate({ kind: 'citation', key: entry.key }, entry.definition, () => current(version), () => current(version))
      if (current(version)) close()
    } catch (failure) { if (current(version)) setError(failure instanceof Error ? failure.message : 'The source could not be opened. Refresh and try again.') }
    finally { if (current(version)) setOpening(null) }
  }
  async function checkSelected() {
    if (!audit || checking) return
    const version = generation.current, chosen = report.entries.filter(entry => selected.includes(entryId(entry)))
    setChecking(true); setSavedError(''); setStatus(''); setFailures([])
    try {
      const result = await audit.checkBatch(chosen, { confirmed, onProgress: value => { if (current(version)) { setProgress(value); setFailures(value.errors); setSavedVersion(value => value + 1) } } })
      if (current(version)) { setStatus(`${result.completed} checks finished. ${result.errors.length} could not be saved.`); setSelected([]) }
    } catch (failure) { if (current(version)) setStatus(failure.name === 'AbortError' ? 'Check canceled. Completed reviews remain saved; refresh to retrieve any completed response.' : failure.message) }
    finally { if (current(version)) setChecking(false) }
  }
  async function keep(row) {
    const version = generation.current
    setKeeping(row.id); setSavedError('')
    try { await audit.keep(row); if (current(version)) { setSavedVersion(value => value + 1); setStatus('Kept the current entry. No bibliography source was changed.') } }
    catch (failure) { if (current(version) && failure.name !== 'AbortError') setSavedError(failure.message) }
    finally { if (current(version)) setKeeping(null) }
  }
  async function change(action, row, variant) {
    const version = generation.current
    setKeeping(row.id); setSavedError(''); setStatus('')
    try {
      const saved = action === 'apply' ? await audit.apply(row, variant) : await audit[action](row)
      if (!current(version)) return
      setSavedVersion(value => value + 1)
      setStatus(saved.decision === 'applied' ? 'Change applied. The shared bibliography and History are updated.' : saved.decision === 'undone' ? 'Change undone. Your original entry is restored.' : ['pending','unknown'].includes(saved.decision) ? 'The outcome is not confirmed. Check change status before trying another change.' : 'The saved change was not applied. Refresh the bibliography before trying again.')
      try { const fresh = await session.review(); if (current(version)) setReport(fresh) }
      catch { if (current(version)) setSavedError('Change status is saved, but the source view could not refresh. Refresh the bibliography before another change.') }
    } catch (failure) {
      if (current(version)) {
        let reloaded = false
        try {
          await audit.load(); if (current(version)) setSavedVersion(value => value + 1)
          const fresh = await session.review(); if (current(version)) { setReport(fresh); reloaded = true }
        } catch {}
        if (current(version) && failure.name !== 'AbortError') setSavedError([400,401,403,409,413,422,429].includes(failure.status) ? failure.message : reloaded ? 'Could not confirm the change. Saved status has been reloaded; check it before another change.' : 'Could not confirm the change. Reload saved reviews and check its status before another change.')
      }
    } finally { if (current(version)) setKeeping(null) }
  }
  useEffect(() => { if (selected.length || checking) setOnlineExpanded(true) }, [selected.length, checking])
  useEffect(() => { if (queueTarget) entryNodes.current.get(queueTarget.id)?.focus() }, [queueTarget, page, report])
  // Review (the left column's place) shows what this check found, for the rest of the session.
  useEffect(() => { if (report) reviewResults(getMeta('ol-project_id')).set('bibliography', `${report.entries.length} ${report.entries.length === 1 ? 'entry' : 'entries'} checked locally, ${report.entries.filter(entry => entry.findings.length).length} with findings`) }, [report])
  const filter = query.trim().toLowerCase()
  const entries = (report?.entries || []).filter(entry => !filter || [entry.key, entry.definition.path, entry.definition.title, ...entry.findings.map(f => f.message)].some(value => value.toLowerCase().includes(filter)))
  const currentPage = Math.min(page, Math.max(0, Math.ceil(entries.length / PAGE_SIZE) - 1))
  const visible = entries.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE), busy = checking || Boolean(keeping)
  const visibleOnline = visible
  const showOnline = visibleOnline.length > 0 || selected.length > 0 || checking
  return <OLModal show onHide={close} size="lg" className="writer-bibliography-review" aria-labelledby="writer-bibliography-title">
    <OLModalHeader><OLModalTitle id="writer-bibliography-title">Check bibliography</OLModalTitle></OLModalHeader>
    <OLModalBody>
      <p>Local findings and optional online metadata review. Preview changes before applying them to the shared bibliography.</p>
      {loading && <p role="status">Reading current project bibliography…</p>}
      {error && <p role="alert">{error}</p>}
      {report && <>
        <p role="status">{report.entries.length} entries · {report.entries.filter(entry => entry.findings.length).length} with local findings</p>
        <details className="writer-bibliography-coverage">
          <summary>Coverage and limits{report.limited.length ? ' — incomplete source coverage' : ''}</summary>
          <p>Local checks cover literal .bib fields and duplicate keys, titles and DOIs. Repeated literal author identities are reported for manual review. Inline thebibliography lists are read from editable .tex sources as review-only entries; include order, root selection and macro expansion are not evaluated. Inline online comparisons remain advisory; automatic replacements cover .bib entries only. Local author/title cleanup remains a separate preview. File selection and bibliography styles may change the final build.</p>
          {report.limited.length > 0 && <ul>{report.limited.map((message, i) => <li key={i}>{message}</li>)}</ul>}
        </details>
        {report.limited.length > 0 && <p className="writer-bibliography-limit">Source coverage is incomplete. Other entries or findings may exist.</p>}
        {audit && (showOnline || savedLoading || progress || status || savedError) && <section className="writer-audit-controls" aria-label="Online reference review">
          {showOnline && <details className="writer-online-panel" open={onlineExpanded} onToggle={event => setOnlineExpanded(event.currentTarget.open)}><summary>Online checks · {selected.length} selected</summary><h3>Review selected references</h3>
          <p>Checks are saved privately to your Writer account and can be reopened later.</p>
          <label className="writer-audit-consent"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /> I agree to send selected arXiv IDs to arXiv and DOI or title/author metadata to Crossref, including metadata from an arXiv record when checking its published version. Full inline text, project paths and library tokens stay private.</label>
          <div className="writer-audit-actions">
            <OLButton variant="secondary" disabled={busy || !visibleOnline.length} onClick={() => setSelected(visibleOnline.slice(0, 20).map(entryId))}>Select first {Math.min(visibleOnline.length, 20)} shown</OLButton>
            <OLButton variant="secondary" disabled={busy || !selected.length} onClick={() => setSelected([])}>Clear selection</OLButton>
            <OLButton variant="primary" disabled={busy || savedLoading || !confirmed || !selected.length} onClick={() => void checkSelected()}>Check selected online ({selected.length}/20)</OLButton>
            {checking && <OLButton variant="secondary" onClick={() => audit.cancel()}>Cancel online check</OLButton>}
          </div>
          </details>}
          {savedLoading && <p role="status">Loading your saved reviews…</p>}
          {progress && <p role="status">{progress.completed} of {progress.total} checks finished</p>}
          {status && <p role="status">{status}</p>}
          {savedError && <p role="alert">{savedError} <button type="button" disabled={busy || savedLoading} onClick={() => void loadSaved(generation.current)}>Reload saved reviews</button></p>}
        </section>}
        {audit?.unresolved().length > 0 && <section aria-label="Unconfirmed bibliography changes">
          <h3>Unconfirmed changes</h3><p>Check status to reconcile an earlier operation. This does not repeat the edit.</p>
          {audit.unresolved().map(row => <p key={row.id}>{row.key} · {row.decision} <OLButton variant="secondary" disabled={busy || savedLoading || !audit.capabilities.apply} onClick={() => void change('recover', row)}>Check status for {row.key}</OLButton></p>)}
        </section>}
        <p className="writer-audit-limits">Keyboard: Alt+↑ / Alt+↓ moves between references; Tab reaches previews and actions.</p>
        <label htmlFor="writer-bibliography-filter">Filter bibliography entries</label>
        <input id="writer-bibliography-filter" type="search" maxLength={256} value={query} onChange={event => { setQuery(event.target.value); setPage(0) }} placeholder="Citation key, file or finding" />
        {!entries.length && <p>{report.entries.length ? 'No entries match this filter.' : 'No editable bibliography entries were indexed. Check the coverage notes and project files.'}</p>}
        <ol className="writer-bibliography-entries" aria-label="Bibliography entries" start={currentPage * PAGE_SIZE + 1}>
          {visible.map(entry => {
            const id = entryId(entry), row = audit?.reviewFor(entry), failure = failures.find(value => value.documentId === entry.definition.id && value.from === entry.definition.offset)
            return <li key={id} tabIndex={0} ref={node => { if (node) entryNodes.current.set(id, node); else entryNodes.current.delete(id) }} onKeyDown={event => {
              if (!event.altKey || !['ArrowUp','ArrowDown'].includes(event.key)) return
              event.preventDefault(); const index = entries.indexOf(entry), next = entries[index + (event.key === 'ArrowDown' ? 1 : -1)]
              if (next) { setPage(Math.floor(entries.indexOf(next) / PAGE_SIZE)); setQueueTarget({id:entryId(next)}) }
            }}>
              <h3>{entry.key}</h3><p>{entry.definition.title}</p>
              {audit && <label className="writer-audit-select"><input type="checkbox" aria-label={`Select ${entry.key} in ${entry.definition.path}, line ${entry.definition.line}`} checked={selected.includes(id)} disabled={busy || selected.length >= 20 && !selected.includes(id)} onChange={event => setSelected(value => event.target.checked ? [...value, id] : value.filter(item => item !== id))} /> Select for online review</label>}
              {entry.inline && <div className="writer-inline-reference"><p>Inline reference · manual edits only. Online comparisons never rewrite this prose.</p><p className="writer-audit-lookup">Metadata for online check: {entry.inline.arxiv ? `arXiv ${entry.inline.arxiv}${entry.inline.doi ? ` · DOI ${entry.inline.doi}` : ""}` : entry.inline.doi ? `DOI ${entry.inline.doi}` : `${entry.inline.title || "(title unavailable)"} · ${entry.inline.authors.join(", ")}${entry.inline.truncated ? ", et al." : ""}`}. Review these parsed values before selecting.</p><details className="writer-audit-preview"><summary>Inline reference as written</summary><pre>{entry.inline.text}</pre></details></div>}
              {entry.findings.length ? <ul>{entry.findings.map((finding, i) => <li key={i}>{finding.message}</li>)}</ul> : <p>No local issue found.</p>}
              {failure && <p role="alert">{failure.message}</p>}
              {row && <SavedResult key={row.id + ":" + row.revision} row={row} keeping={busy || savedLoading} canWrite={audit.capabilities.apply} onKeep={() => void keep(row)} onApply={variant => void change("apply", row, variant)} onUndo={() => void change("undo", row)} onRecover={() => void change("recover", row)} />}
              <OLButton variant="secondary" disabled={Boolean(opening) || busy} onClick={() => void open(entry)}>Open source: {entry.definition.path}, line {entry.definition.line}</OLButton>
            </li>
          })}
        </ol>
        <nav className="writer-bibliography-pages" aria-label="Bibliography pages">
          <OLButton variant="secondary" disabled={currentPage === 0 || Boolean(opening)} onClick={() => setPage(currentPage - 1)}>Previous entries</OLButton>
          <span>{entries.length ? `${currentPage * PAGE_SIZE + 1}–${Math.min((currentPage + 1) * PAGE_SIZE, entries.length)} of ${entries.length}` : '0 entries'}</span>
          <OLButton variant="secondary" disabled={(currentPage + 1) * PAGE_SIZE >= entries.length || Boolean(opening)} onClick={() => setPage(currentPage + 1)}>Next entries</OLButton>
        </nav>
      </>}
    </OLModalBody>
    <OLModalFooter>
      <OLButton variant="secondary" disabled={loading || Boolean(opening) || busy} onClick={() => void refresh()}>Refresh bibliography</OLButton>
      <OLButton variant="secondary" onClick={close}>Close bibliography check</OLButton>
    </OLModalFooter>
  </OLModal>
}
