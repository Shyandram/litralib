// SPDX-License-Identifier: AGPL-3.0-only
// The editor's Git dialog (the titlebar's Git button). A linked project shows its repository, branch and last sync; a
// person who may edit also gets Pull, Push with a one-line message, and Disconnect (confirmed here), each with their own
// saved Git access. An unlinked project can be connected to a repository. While a job runs (anyone's) the dialog shows
// it and asks again every 2 s; the result is listed as text (changed, kept, skipped; conflicts as one row per file with
// a choice of side, and Continue re-runs the same action with those choices; a rewritten repository history offers
// "Continue with the new history", likewise). "Replace one side" (collapsed) replaces Writer's files with the
// repository's, or the repository's with Writer's, after an in-dialog confirmation of what the server counted.
// Read-only people see the link and last sync only. Escape closes the dialog at any time; the job carries on server-side and shows when it is opened again. A pull's changes reach the open editor through
// Overleaf's own realtime updates (no reload); while the person's own pull or push runs, this tab expects them, so
// Overleaf's "updated externally" notice is not shown to them (collaborators still get it).
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { OLModal, OLModalHeader, OLModalTitle, OLModalBody, OLModalFooter } from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import getMeta from '@/utils/meta'
import GitAccess, { AccessSelect, useCredentials } from './git-access'
import { expectGitUpdates } from '../audit-expected-update.mjs'
import { POLL_MS, projectAction, projectStatus } from './git-requests.mjs'
import {
  ALL_REPOSITORY, ALL_WRITER, CONFLICT_TITLE, CONTINUE, CONTINUE_REWRITTEN, REPLACE_BUTTON, REPLACE_CONFIRM, REPLACE_TITLE, REWRITTEN_TEXT, SIDE_LABEL, WRITER_ONLY_TITLE,
  addressHint, allChosen, bothMatch, chooseAll, chooseRow, conflictRows, conflictsMoreLine, credentialsFor, fits, jobLine, lastSyncLine, moreLine, pastedFields, preferBody, replaceConfirm, replaceSamples, replaceSide,
  replaceSummary, resultView, rowChoice, rowLabel,
} from './git-text.mjs'
import './git.scss'

// Each file both sides changed is a row with its own choice (nothing chosen at first); paths of one conflict (a file
// renamed or moved) are one row with one choice for all of them. "For all" sets every row, and Continue (once every row
// has a side) re-runs the action with { path: side }. A list the server cut short (more: how many it left out) says so,
// and Continue then needs one side for every row and sends that side for all. A new list (more files) starts over.
function ConflictChoice({ files, groups, more, note, disabled, onContinue, id }) {
  const [choices, setChoices] = useState({})
  const heading = useRef(null)
  // The list replaces the button that was pressed: the heading takes the focus.
  useEffect(() => { heading.current?.focus() }, [])
  const prefer = preferBody(files, choices, more)
  const ready = allChosen(files, choices) && prefer !== null
  const rows = conflictRows(files, groups)
  return (
    <div className="lt-git-conflict" role="group" aria-labelledby={id + '-conflict'}>
      <p id={id + '-conflict'} className="lt-git-subheading" tabIndex={-1} ref={heading}>{CONFLICT_TITLE}</p>
      {note ? <p className="lt-git-result-line">{note}</p> : null}
      <div className="lt-git-row">
        <OLButton variant="secondary" disabled={disabled} onClick={() => setChoices(chooseAll(files, 'writer'))}>{ALL_WRITER}</OLButton>
        <OLButton variant="secondary" disabled={disabled} onClick={() => setChoices(chooseAll(files, 'repository'))}>{ALL_REPOSITORY}</OLButton>
      </div>
      <ul className="lt-git-list lt-git-choices">
        {rows.map((row, index) => (
          <li key={row.paths.join('\n')} className="lt-git-choice">
            <span id={`${id}-file-${index}`} className="lt-git-choice-path">{rowLabel(row)}</span>
            <span role="radiogroup" aria-labelledby={`${id}-file-${index}`} className="lt-git-choice-sides">
              {['writer', 'repository'].map(side => (
                <label key={side} className="lt-git-choice-side">
                  <input type="radio" name={`${id}-choice-${index}`} value={side} checked={rowChoice(choices, row) === side} disabled={disabled}
                    onChange={() => setChoices(current => chooseRow(current, row, side))} />
                  <span>{SIDE_LABEL[side]}</span>
                </label>
              ))}
            </span>
          </li>
        ))}
        {more > 0 ? <li className="lt-git-choice">{conflictsMoreLine(more)}</li> : null}
      </ul>
      <div className="lt-git-row">
        <OLButton variant="primary" disabled={disabled || !ready} onClick={() => { if (prefer !== null) onContinue(prefer) }}>{CONTINUE}</OLButton>
      </div>
    </div>
  )
}

function Result({ view, disabled, onPrefer, onAccept, id }) {
  return (
    <div className="lt-git-result">
      {view.line && view.line !== CONFLICT_TITLE ? <p className="lt-git-result-line">{view.line}</p> : null}
      {view.rewritten ? <div className="lt-git-row"><OLButton variant="secondary" disabled={disabled} onClick={onAccept}>{CONTINUE_REWRITTEN}</OLButton></div> : null}
      {view.conflicts.length ? <ConflictChoice files={view.conflicts} groups={view.groups} more={view.conflictsMore ?? 0} note={view.note} disabled={disabled} onContinue={onPrefer} id={id} /> : null}
      {view.lists.map(entry => (
        <div key={entry.title}>
          <p className="lt-git-subheading">{entry.title}</p>
          <ul className="lt-git-list">{entry.items.map(item => <li key={item}>{item}</li>)}</ul>
        </div>
      ))}
    </div>
  )
}

// What a replace will do (the preview), in the dialog: the counts, up to 20 paths overwritten and removed, then Replace
// (danger) or Cancel; nothing to confirm when both sides already match. A rewritten repository history is said first,
// with the way on (preview again, continuing with the new history).
function ReplaceConfirm({ state, disabled, onReplace, onCancel, onAccept, id }) {
  const heading = useRef(null)
  // The confirmation replaces the button that was pressed: its first line takes the focus.
  useEffect(() => { heading.current?.focus() }, [])
  const preview = state.preview ?? {}
  if (preview.status === 'rewritten') {
    const items = [...(Array.isArray(preview.writerOnly) ? preview.writerOnly.map(String) : []), ...(preview.writerOnlyMore > 0 ? [moreLine(preview.writerOnlyMore)] : [])]
    return (
      <div className="lt-git-confirm" role="group" aria-labelledby={id + '-replace'}>
        <p id={id + '-replace'} tabIndex={-1} ref={heading}>{REWRITTEN_TEXT}</p>
        {items.length ? <><p className="lt-git-subheading">{WRITER_ONLY_TITLE}</p><ul className="lt-git-list">{items.map(item => <li key={item}>{item}</li>)}</ul></> : null}
        <div className="lt-git-row">
          <OLButton variant="secondary" disabled={disabled} onClick={onAccept}>{CONTINUE_REWRITTEN}</OLButton>
          <OLButton variant="secondary" onClick={onCancel}>Cancel</OLButton>
        </div>
      </div>
    )
  }
  return (
    <div className="lt-git-confirm" role="group" aria-labelledby={id + '-replace'}>
      <p id={id + '-replace'} tabIndex={-1} ref={heading}>{replaceSummary(state.side, preview)}</p>
      {replaceSamples(preview).map(entry => (
        <div key={entry.title}>
          <p className="lt-git-subheading">{entry.title}</p>
          <ul className="lt-git-list">{entry.items.map(item => <li key={item}>{item}</li>)}</ul>
        </div>
      ))}
      <div className="lt-git-row">
        {bothMatch(preview) ? null : <OLButton variant="danger" disabled={disabled} onClick={onReplace}>{REPLACE_CONFIRM}</OLButton>}
        <OLButton variant="secondary" onClick={onCancel}>Cancel</OLButton>
      </div>
    </div>
  )
}

export default function GitPanel({ onHide }) {
  const projectId = getMeta('ol-project_id'), userId = getMeta('ol-user_id')
  const [status, setStatus] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [choice, setChoice] = useState('')
  const [pushMessage, setPushMessage] = useState('')
  const [pending, setPending] = useState(false) // a request of ours is on its way
  const [result, setResult] = useState(null) // { action, message, accept, view, seq }
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [remote, setRemote] = useState('')
  const [branch, setBranch] = useState('')
  const [branched, setBranched] = useState(false) // the person typed a branch: a pasted line's -b no longer fills it in
  const [replacing, setReplacing] = useState(null) // { side, accept, preview }: a replace waiting for its confirmation
  const [replaceOpen, setReplaceOpen] = useState(false)
  const live = useRef(true), id = useId(), seq = useRef(0), replaceSection = useRef(null)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])

  const canWrite = Boolean(status?.canWrite)
  const access = useCredentials(canWrite)
  const link = status?.link ?? null
  const job = status?.job ?? null
  const running = job?.state === 'running'

  // The job being followed ({ action, message, accept, mine }): ours once its request was accepted, or one found running.
  const watch = useRef(null)
  const refresh = useCallback(async () => {
    let next
    try { next = await projectStatus(projectId) } catch (problem) { if (live.current) setLoadError(problem.message); return null }
    if (!live.current) return null
    const current = next?.job ?? null
    if (current?.state === 'running') {
      watch.current ??= { action: current.action, message: '', mine: current.mine === true }
      if (watch.current.mine) expectGitUpdates(projectId, userId, 15000)
    } else if (watch.current) {
      // The followed job ended: what it did (ours), or only the new state (someone else's).
      const followed = watch.current
      watch.current = null
      if (followed.mine) expectGitUpdates(projectId, userId, 8000)
      if (current && followed.mine && current.action === followed.action && ['pull', 'push', 'replace-writer', 'replace-repository'].includes(current.action)) {
        if (current.state === 'done') setResult({ action: current.action, message: followed.message, accept: followed.accept ?? null, view: resultView(current.action, current.result), seq: ++seq.current })
        else if (current.state === 'failed') setError(current.error || 'Writer could not finish the Git work. Try again shortly.')
      }
    }
    setStatus(next); setLoadError('')
    return next
  }, [projectId, userId])
  useEffect(() => { void refresh() }, [refresh])

  // While a job runs: ask again every 2 s.
  useEffect(() => {
    if (!running) return
    const timer = setTimeout(() => void refresh(), POLL_MS)
    return () => clearTimeout(timer)
  }, [running, status, refresh])

  const fitting = link ? access.credentials.filter(item => fits(item.kind, link.host)) : credentialsFor(access.credentials, remote)
  const chosen = fitting.some(item => item.id === choice) ? choice : (fitting[0]?.id ?? '')
  const busy = pending || running

  async function act(action, input = {}) {
    setError(''); setNotice(''); setResult(null); setPending(true)
    try {
      await projectAction(projectId, action, input)
      return true
    } catch (problem) { if (live.current) setError(problem.message); return false } finally { if (live.current) setPending(false) }
  }
  // prefer: a conflict's choice ({ path: side }); accept: 'rewritten' to continue with the repository's new history.
  // Both re-run the action whose result offered them, with its message (and a conflict's choice keeps the accept of the
  // run that listed the files).
  async function sync(action, prefer, accept) {
    const message = action === 'push' ? (prefer || accept ? result?.message ?? pushMessage : pushMessage) : ''
    expectGitUpdates(projectId, userId, 15000)
    const started = await act(action, { ...(chosen ? { credentialId: chosen } : {}), ...(action === 'push' && message.trim() ? { message: message.trim() } : {}), ...(prefer ? { prefer } : {}), ...(accept ? { accept } : {}) })
    if (!started) return
    watch.current = { action, message, accept: accept ?? null, mine: true }
    await refresh()
  }
  // Replace one side: first what it will do (the server fetches and counts, changing nothing), then the job with
  // exactly those counts (it fails with a plain sentence if the files changed since).
  async function previewReplace(side, accept = null) {
    setError(''); setNotice(''); setResult(null); setReplacing(null); setReplaceOpen(true); setPending(true)
    try {
      const preview = await projectAction(projectId, 'replace/preview', { ...(chosen ? { credentialId: chosen } : {}), side, ...(accept ? { accept } : {}) })
      if (live.current) setReplacing({ side, accept, preview })
    } catch (problem) { if (live.current) setError(problem.message) } finally { if (live.current) setPending(false) }
  }
  async function replace() {
    const state = replacing
    if (!state) return
    setReplacing(null)
    const message = state.side === 'repository' ? pushMessage.trim() : ''
    expectGitUpdates(projectId, userId, 15000)
    const started = await act('replace', { ...(chosen ? { credentialId: chosen } : {}), side: state.side, confirm: replaceConfirm(state.preview), ...(message ? { message } : {}), ...(state.accept ? { accept: state.accept } : {}) })
    if (!started) return
    watch.current = { action: 'replace-' + state.side, message, accept: state.accept ?? null, mine: true }
    await refresh()
  }
  // Cancel: the confirmation goes and the focus returns to the button that opened it.
  function cancelReplace(side) {
    setReplacing(null)
    setTimeout(() => { if (live.current) replaceSection.current?.querySelectorAll(':scope > .lt-git-row button')[side === 'writer' ? 0 : 1]?.focus() }, 0)
  }
  async function connect(event) {
    event.preventDefault()
    if (!remote.trim()) { setError('Enter the repository address.'); return }
    if (await act('connect', { remote: remote.trim(), ...(branch.trim() ? { branch: branch.trim() } : {}), ...(chosen ? { credentialId: chosen } : {}) })) {
      setConnecting(false); setRemote(''); setBranch(''); setBranched(false); setNotice('Connected.')
      await refresh()
    }
  }
  async function disconnect() {
    setConfirming(false)
    if (await act('disconnect')) { setNotice('Disconnected.'); await refresh() }
  }

  const statusLine = running ? jobLine(job) : pending ? 'Working...' : ''
  const syncLine = link ? lastSyncLine(link.lastSync) : ''

  let body
  if (!status) body = <p className="lt-git-note">{loadError || 'Loading...'}</p>
  else if (!link) {
    body = (
      <>
        <p>This paper is not connected to a repository.</p>
        {canWrite && !connecting ? <div className="lt-git-row"><OLButton variant="secondary" disabled={busy} onClick={() => { setConnecting(true); setNotice(''); setError('') }}>Connect to a repository...</OLButton></div> : null}
        {canWrite && connecting
          ? (
            <form className="lt-git-connect" onSubmit={connect} aria-labelledby={id + '-connect'}>
              <p id={id + '-connect'} className="lt-git-subheading">Connect to a repository...</p>
              <div className="lt-git-field">
                <label htmlFor={id + '-remote'}>Repository address</label>
                <input id={id + '-remote'} className="form-control" value={remote} maxLength={2048} disabled={busy} autoComplete="off" spellCheck={false}
                  aria-describedby={id + '-hint'} onChange={event => { setRemote(event.target.value); if (!branched) setBranch(pastedFields(event.target.value).branch) }} />
                <p id={id + '-hint'} className="lt-git-note">{addressHint(access.hosts)}</p>
              </div>
              <div className="lt-git-field">
                <label htmlFor={id + '-branch'}>Branch (optional)</label>
                <input id={id + '-branch'} className="form-control" value={branch} maxLength={200} disabled={busy} autoComplete="off" spellCheck={false} onChange={event => { setBranch(event.target.value); setBranched(event.target.value !== '') }} />
              </div>
              <AccessSelect id={id + '-access'} credentials={fitting} value={chosen} onChange={setChoice} disabled={busy} />
              <div className="lt-git-row">
                <OLButton variant="primary" type="submit" disabled={busy}>Connect</OLButton>
                <OLButton variant="secondary" disabled={busy} onClick={() => setConnecting(false)}>Cancel</OLButton>
              </div>
              <GitAccess credentials={access.credentials} hosts={access.hosts} reload={access.reload} disabled={busy} onSaved={credential => setChoice(credential.id)} />
            </form>
          )
          : null}
      </>
    )
  } else {
    body = (
      <>
        <dl className="lt-git-link">
          <dt>Repository</dt><dd>{link.display}</dd>
          <dt>Branch</dt><dd>{link.branch}</dd>
        </dl>
        <p className="lt-git-sync">{syncLine}</p>
        {canWrite
          ? (
            <>
              <AccessSelect id={id + '-access'} credentials={fitting} value={chosen} onChange={setChoice} disabled={busy} />
              <div className="lt-git-row">
                <OLButton variant="secondary" disabled={busy || !chosen} onClick={() => void sync('pull')}>Pull</OLButton>
              </div>
              <div className="lt-git-row lt-git-push">
                <input className="form-control" aria-label="Commit message" placeholder="Update from Writer" value={pushMessage} maxLength={200} disabled={busy}
                  onChange={event => setPushMessage(event.target.value.replace(/[\r\n]+/g, ' '))} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (!busy && chosen) void sync('push') } }} />
                <OLButton variant="primary" disabled={busy || !chosen} onClick={() => void sync('push')}>Push</OLButton>
              </div>
              {confirming
                ? (
                  <div className="lt-git-confirm" role="group" aria-labelledby={id + '-confirm'}>
                    <p id={id + '-confirm'}>Disconnect this paper from the repository? Files stay as they are in both places.</p>
                    <div className="lt-git-row">
                      <OLButton variant="danger" disabled={busy} onClick={() => void disconnect()}>Disconnect</OLButton>
                      <OLButton variant="secondary" onClick={() => setConfirming(false)}>Cancel</OLButton>
                    </div>
                  </div>
                )
                : <div className="lt-git-row"><OLButton variant="secondary" disabled={busy} onClick={() => { setConfirming(true); setNotice(''); setError('') }}>Disconnect</OLButton></div>}
              <details ref={replaceSection} className="lt-git-more lt-git-replace" open={replaceOpen} onToggle={event => setReplaceOpen(event.currentTarget.open)}>
                <summary>{REPLACE_TITLE}</summary>
                {replacing
                  ? <ReplaceConfirm state={replacing} id={id} disabled={busy} onReplace={() => void replace()} onCancel={() => cancelReplace(replacing.side)} onAccept={() => void previewReplace(replacing.side, 'rewritten')} />
                  : (
                    <div className="lt-git-row">
                      {['writer', 'repository'].map(side => <OLButton key={side} variant="secondary" disabled={busy || !chosen} onClick={() => void previewReplace(side)}>{REPLACE_BUTTON[side]}</OLButton>)}
                    </div>
                  )}
              </details>
              <details className="lt-git-more" open={!fitting.length && access.loaded ? true : undefined}>
                <summary>Git access</summary>
                <GitAccess credentials={access.credentials} hosts={access.hosts} reload={access.reload} disabled={busy} onSaved={credential => setChoice(credential.id)} />
              </details>
            </>
          )
          : null}
      </>
    )
  }

  return (
    <OLModal show onHide={onHide} size="lg" className="lt-git-dialog" aria-labelledby={id + '-title'}>
      <OLModalHeader closeButton><OLModalTitle id={id + '-title'}>Git</OLModalTitle></OLModalHeader>
      <OLModalBody>
        {body}
        <p className="lt-git-status" role="status" aria-live="polite">{statusLine}</p>
        {result && !busy
          ? <Result key={result.seq} id={id} view={result.view} disabled={busy} onPrefer={prefer => void sync(result.action, prefer, result.accept)}
            onAccept={() => { const side = replaceSide(result.action); if (side) void previewReplace(side, 'rewritten'); else void sync(result.action, null, 'rewritten') }} />
          : null}
        {notice ? <p className="lt-git-note">{notice}</p> : null}
        {error ? <p className="lt-git-error" role="alert">{error}</p> : null}
        {access.error && canWrite ? <p className="lt-git-note">{access.error}</p> : null}
      </OLModalBody>
      <OLModalFooter>
        <OLButton variant="secondary" onClick={onHide}>Close</OLButton>
      </OLModalFooter>
    </OLModal>
  )
}
