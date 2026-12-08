// SPDX-License-Identifier: AGPL-3.0-only
// "Import from Overleaf" (New project > Import from Overleaf..., while Overleaf is the only host) or "New project from
// Git" (From Git..., GitHub on): a repository address or the git clone line from Overleaf's Git menu, an optional
// branch (the line's -b fills it in until the person edits it), the project name (the line's folder name, else
// suggested from the address, until the person edits it) and which of their saved Git access to use, with the Git
// access section inline. The server reads the address or line again. Create starts the clone on Writer's server and polls it every 2 s; when it is done the new
// project opens, or first the files that were not brought in are listed. The dialog stays open while it works (the
// clone carries on server-side either way, but there would be nothing to come back to). Text only.
import { useEffect, useId, useRef, useState } from 'react'
import { OLModal, OLModalHeader, OLModalTitle, OLModalBody, OLModalFooter } from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import { useLocation } from '@/shared/hooks/use-location'
import GitAccess, { AccessSelect, useCredentials } from './git-access'
import { POLL_MS, cloneState, startClone } from './git-requests.mjs'
import { SKIPPED_TITLE, WORKING, addressHint, credentialsFor, newProjectWords, pastedFields, skippedItems } from './git-text.mjs'
import './git.scss'

const newId = () => crypto.randomUUID()

export default function GitCloneModal({ onHide }) {
  const [address, setAddress] = useState('')
  const [branch, setBranch] = useState('')
  const [name, setName] = useState('')
  const [named, setNamed] = useState(false) // the person typed a name: stop suggesting
  const [branched, setBranched] = useState(false) // the person typed a branch: stop filling it in
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [done, setDone] = useState(null) // { projectId, skipped: [line] }
  const access = useCredentials()
  const words = newProjectWords(access.hosts)
  const requestId = useRef(newId()), live = useRef(true), id = useId()
  const location = useLocation()
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])

  const fitting = credentialsFor(access.credentials, address)
  const chosen = fitting.some(item => item.id === choice) ? choice : (fitting[0]?.id ?? '')

  function changeAddress(value) {
    setAddress(value); setMessage('')
    requestId.current = newId() // another repository is another project
    const pasted = pastedFields(value)
    if (!named) setName(pasted.name)
    if (!branched) setBranch(pasted.branch)
  }
  function open(projectId) {
    setMessage('Opening the new project...')
    location.assign(`/project/${projectId}`)
  }
  async function poll(job) {
    while (live.current) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
      if (!live.current) return
      let state
      try { state = await cloneState(job) } catch (error) {
        if (!error.status) continue // the network dropped: ask again
        throw error
      }
      if (state.state === 'running') continue
      if (state.state === 'failed') throw Object.assign(new Error(state.error || 'Writer could not clone this repository.'), { status: 400 })
      return state
    }
  }
  async function create(event) {
    event.preventDefault()
    if (busy) return
    if (!address.trim()) { setMessage('Enter the repository address.'); return }
    setBusy(true); setMessage(WORKING)
    try {
      const { job } = await startClone({ remote: address.trim(), ...(branch.trim() ? { branch: branch.trim() } : {}), ...(chosen ? { credentialId: chosen } : {}), ...(name.trim() ? { name: name.trim() } : {}), requestId: requestId.current })
      const state = await poll(job)
      if (!state) return
      const skipped = Array.isArray(state.skipped) ? state.skipped : []
      if (!skipped.length) { open(state.projectId); return }
      setDone({ projectId: state.projectId, skipped: skippedItems(skipped, state.skippedMore) }); setMessage(''); setBusy(false)
    } catch (error) {
      // A refusal or a failed clone: the next Create is a new attempt. A dropped request keeps its ID (same project).
      if (error.status) requestId.current = newId()
      if (live.current) { setMessage(error.message); setBusy(false) }
    }
  }

  return (
    <OLModal show onHide={busy ? () => {} : onHide} size="lg" className="lt-git-dialog" aria-labelledby={id + '-title'}>
      <form onSubmit={create}>
        <OLModalHeader closeButton={!busy}><OLModalTitle id={id + '-title'}>{words.title}</OLModalTitle></OLModalHeader>
        <OLModalBody>
          {done
            ? (
              <section aria-labelledby={id + '-skipped'}>
                <p id={id + '-skipped'} className="lt-git-subheading">{SKIPPED_TITLE}</p>
                <ul className="lt-git-list">{done.skipped.map((line, at) => <li key={at}>{line}</li>)}</ul>
              </section>
            )
            : (
              <>
                <div className="lt-git-field">
                  <label htmlFor={id + '-address'}>Repository address</label>
                  <input id={id + '-address'} className="form-control" value={address} maxLength={2048} disabled={busy} autoComplete="off" spellCheck={false}
                    aria-describedby={id + '-hint'} onChange={event => changeAddress(event.target.value)} />
                  <p id={id + '-hint'} className="lt-git-note">{addressHint(access.hosts)}</p>
                </div>
                <div className="lt-git-field">
                  <label htmlFor={id + '-branch'}>Branch (optional)</label>
                  <input id={id + '-branch'} className="form-control" value={branch} maxLength={200} disabled={busy} autoComplete="off" spellCheck={false}
                    onChange={event => { setBranch(event.target.value); setBranched(event.target.value !== ''); requestId.current = newId() }} />
                </div>
                <div className="lt-git-field">
                  <label htmlFor={id + '-name'}>Project name</label>
                  <input id={id + '-name'} className="form-control" value={name} maxLength={150} disabled={busy}
                    onChange={event => { setName(event.target.value); setNamed(event.target.value !== '') }} />
                </div>
                <AccessSelect id={id + '-access'} credentials={fitting} value={chosen} onChange={setChoice} disabled={busy} />
                <GitAccess credentials={access.credentials} hosts={access.hosts} reload={access.reload} disabled={busy} onSaved={credential => setChoice(credential.id)} />
                {access.error ? <p className="lt-git-note">{access.error}</p> : null}
              </>
            )}
          <p className="lt-git-status" role="status">{message}</p>
        </OLModalBody>
        <OLModalFooter>
          {done
            ? <>
              <OLButton variant="secondary" onClick={onHide}>Close</OLButton>
              <OLButton variant="primary" onClick={() => open(done.projectId)}>Open the project</OLButton>
            </>
            : <>
              <OLButton variant="secondary" onClick={onHide} disabled={busy}>Cancel</OLButton>
              <OLButton variant="primary" type="submit" disabled={busy}>{words.button}</OLButton>
            </>}
        </OLModalFooter>
      </form>
    </OLModal>
  )
}
