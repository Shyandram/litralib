// SPDX-License-Identifier: AGPL-3.0-only
// "New project from a template": LitraLib's templates (venue kits with their license, the Admin's uploads) and the
// projects you own to copy. The same list as LitraLib's Writing page. Create keeps one request ID for retries, so a
// repeated click opens the same project. Text only; nothing from the server is rendered as HTML.
// The slot's one modal also shows the Git dialog ("Import from Overleaf" or "New project from Git") when the menu's Git item was chosen.
import { useEffect, useMemo, useRef, useState } from 'react'
import { OLModal, OLModalHeader, OLModalTitle, OLModalBody, OLModalFooter } from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import getMeta from '@/utils/meta'
import { useLocation } from '@/shared/hooks/use-location'
import GitCloneModal from '../git/git-clone-modal'
import { gitEnabled } from '../git/git-requests.mjs'
import { newProjectChoice } from './new-project-choice.mjs'
import './templates.scss'

const newId = () => crypto.randomUUID()

export default function NewProjectModal({ onHide }) {
  const [git] = useState(() => newProjectChoice() === 'git' && gitEnabled())
  return git ? <GitCloneModal onHide={onHide} /> : <TemplateModal onHide={onHide} />
}

function TemplateModal({ onHide }) {
  const [state, setState] = useState({ loading: true, templates: null, projects: [], error: '' })
  const [choice, setChoice] = useState(null) // { template } | { copyOf }
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const suggested = useRef('')
  const requestId = useRef(newId())
  const location = useLocation()

  useEffect(() => {
    let live = true
    fetch('/litralib/templates', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then(async response => { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'Templates are unavailable right now.'); return body })
      .then(body => { if (live) setState({ loading: false, templates: Array.isArray(body.templates) ? body.templates : null, projects: Array.isArray(body.projects) ? body.projects : [], error: '' }) })
      .catch(error => { if (live) setState({ loading: false, templates: null, projects: [], error: error.message }) })
    return () => { live = false }
  }, [])

  const chosen = useMemo(() => choice?.template ? state.templates?.find(item => item.id === choice.template) : choice?.copyOf ? state.projects.find(item => item.id === choice.copyOf) : null, [choice, state])
  function pick(next, label) {
    setChoice(next); setMessage('')
    requestId.current = newId() // a different start is a different project
    if (!name.trim() || name === suggested.current) { suggested.current = label.slice(0, 150); setName(suggested.current) }
  }
  async function create(event) {
    event.preventDefault()
    if (!choice) { setMessage('Choose a template or one of your projects.'); return }
    if (!name.trim()) { setMessage('Name the project.'); return }
    setBusy(true); setMessage('Creating the project…')
    try {
      const response = await fetch('/litralib/templates/create', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') }, body: JSON.stringify({ name: name.trim(), requestId: requestId.current, ...choice }) })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !/^[a-f0-9]{24}$/.test(String(body.projectId))) throw new Error(body.error || 'Writer could not create the project. Try again shortly.')
      setMessage('Opening the new project…')
      location.assign(`/project/${body.projectId}`)
    } catch (error) { setMessage(error.message); setBusy(false) }
  }

  const option = (key, selected, title, detail, onSelect, license) => (
    <li key={key} className={'lt-template' + (selected ? ' is-selected' : '')}>
      <button type="button" className="lt-template-pick" aria-pressed={selected} onClick={onSelect} disabled={busy}>
        <strong>{title}</strong>{detail ? <span className="lt-template-detail">{detail}</span> : null}
      </button>
      {license ? <a className="lt-template-license" href={license.url} target="_blank" rel="noopener noreferrer">License: {license.name || 'see source'}</a> : null}
    </li>
  )
  return (
    <OLModal show onHide={busy ? () => {} : onHide} size="lg" id="lt-template-modal">
      <form onSubmit={create}>
        <OLModalHeader closeButton={!busy}><OLModalTitle>New project from a template</OLModalTitle></OLModalHeader>
        <OLModalBody>
          {state.loading ? <p className="lt-template-note">Loading templates…</p> : null}
          {!state.loading ? (
            <section aria-labelledby="lt-templates-title">
              <h3 id="lt-templates-title" className="lt-template-heading">Templates</h3>
              {state.templates === null ? <p className="lt-template-note">Templates are unavailable right now. You can still copy one of your projects.</p>
                : !state.templates.length ? <p className="lt-template-note">No templates yet. Your LitraLib Admin can add them in Settings → Writer templates.</p>
                : <ul className="lt-template-list">{state.templates.map(item => option(item.id, choice?.template === item.id, item.name, [item.kind === 'kit' ? [item.venue, item.version].filter(Boolean).join(' ') : '', item.description].filter(Boolean).join(' · '), () => pick({ template: item.id }, item.name), item.kind === 'kit' ? item.license : null))}</ul>}
            </section>
          ) : null}
          {!state.loading ? (
            <section aria-labelledby="lt-copies-title">
              <h3 id="lt-copies-title" className="lt-template-heading">Copy of my project</h3>
              <p className="lt-template-note">Copies the current files, compiler, main document and spelling language. History, comments, chat and sharing stay with the original.</p>
              {state.projects.length ? <ul className="lt-template-list">{state.projects.map(item => option(item.id, choice?.copyOf === item.id, item.name, item.lastUpdated ? 'Edited ' + new Date(item.lastUpdated).toLocaleDateString() : '', () => pick({ copyOf: item.id }, 'Copy of ' + item.name)))}</ul>
                : <p className="lt-template-note">You don’t own any projects yet.</p>}
            </section>
          ) : null}
          <label className="lt-template-name">Project name
            <input className="form-control" value={name} maxLength={150} onChange={event => setName(event.target.value)} disabled={busy} />
          </label>
          {chosen && choice?.template && chosen.description ? <p className="lt-template-note">{chosen.description}</p> : null}
          <p className="lt-template-status" role="status">{message || state.error}</p>
        </OLModalBody>
        <OLModalFooter>
          <OLButton variant="secondary" onClick={onHide} disabled={busy}>Cancel</OLButton>
          <OLButton variant="primary" type="submit" disabled={busy || !choice}>Create</OLButton>
        </OLModalFooter>
      </form>
    </OLModal>
  )
}
