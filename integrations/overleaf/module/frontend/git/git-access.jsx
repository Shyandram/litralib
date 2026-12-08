// SPDX-License-Identifier: AGPL-3.0-only
// "Git access": the person's saved Overleaf git tokens, and SSH keys (GitHub) when the server has GitHub on (its
// `hosts`; otherwise nothing here says GitHub or SSH). Each is shown as its label, kind, the key's public fingerprint
// and the date; the secret is never sent back. The secret field is not a controlled input
// (React would copy a controlled textarea's value into the page's markup); it is read once on Save and cleared after a
// successful save. Used inline by the New project from Git dialog and the editor's Git dialog; no nested form (Save is
// a plain button, Enter in the label field saves).
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import OLButton from '@/shared/components/ol/ol-button'
import { addCredential, listCredentials, removeCredential } from './git-requests.mjs'
import { ADD_LABEL, KIND, TOKEN_HELP, addKinds, cleanHosts, credentialLine } from './git-text.mjs'

// hosts: Overleaf only until (and unless) the server names GitHub too.
export function useCredentials(enabled = true) {
  const [state, setState] = useState({ credentials: [], hosts: ['overleaf'], loaded: false, error: '' })
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const reload = useCallback(async () => {
    try {
      const { credentials, hosts } = await listCredentials()
      if (live.current) setState({ credentials: Array.isArray(credentials) ? credentials : [], hosts: cleanHosts(hosts), loaded: true, error: '' })
    } catch (error) { if (live.current) setState(current => ({ ...current, loaded: true, error: error.message })) }
  }, [])
  useEffect(() => { if (enabled) void reload() }, [enabled, reload])
  return { ...state, reload }
}

// The saved access that fits, to choose from. `value` '' means none fits.
export function AccessSelect({ id, credentials, value, onChange, disabled }) {
  return (
    <div className="lt-git-field">
      <label htmlFor={id}>Access</label>
      <select id={id} className="form-control" value={value} disabled={disabled || !credentials.length} onChange={event => onChange(event.target.value)}>
        {credentials.length
          ? credentials.map(item => <option key={item.id} value={item.id}>{`${item.label} (${KIND[item.kind] ?? item.kind})`}</option>)
          : <option value="">No saved Git access fits this address. Add one below.</option>}
      </select>
    </div>
  )
}

export default function GitAccess({ credentials, hosts, reload, onSaved, disabled }) {
  const [adding, setAdding] = useState(null) // 'ssh' | 'overleaf' | null
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const secret = useRef(null), id = useId()
  const off = disabled || busy

  function open(kind) { setAdding(kind); setLabel(''); setMessage('') }
  function cancel() { if (secret.current) secret.current.value = ''; setAdding(null); setLabel(''); setMessage('') }
  async function save() {
    const value = secret.current?.value ?? ''
    if (!value.trim()) { setMessage(adding === 'ssh' ? 'Paste the private key.' : 'Paste the token.'); return }
    setBusy(true); setMessage('Saving...')
    try {
      const { credential } = await addCredential({ kind: adding, label: label.trim(), secret: value })
      if (secret.current) secret.current.value = ''
      setAdding(null); setLabel(''); setMessage('Saved.')
      await reload()
      if (credential?.id) onSaved?.(credential)
    } catch (error) { setMessage(error.message) } finally { setBusy(false) }
  }
  async function remove(item) {
    setBusy(true); setMessage('')
    try { await removeCredential(item.id); setMessage('Deleted.'); await reload() } catch (error) { setMessage(error.message) } finally { setBusy(false) }
  }

  return (
    <section className="lt-git-access" aria-labelledby={id + '-title'}>
      <h3 id={id + '-title'} className="lt-git-heading">Git access</h3>
      {credentials.length
        ? (
          <ul className="lt-git-credentials">
            {credentials.map(item => (
              <li key={item.id} className="lt-git-credential">
                <span className="lt-git-credential-text">{credentialLine(item)}</span>
                <OLButton variant="secondary" size="sm" disabled={off} onClick={() => void remove(item)}>Delete</OLButton>
              </li>
            ))}
          </ul>
        )
        : <p className="lt-git-note">No saved Git access yet.</p>}
      {adding
        ? (
          <div className="lt-git-add" role="group" aria-labelledby={id + '-add'}>
            <p id={id + '-add'} className="lt-git-subheading">{ADD_LABEL[adding]}</p>
            <div className="lt-git-field">
              <label htmlFor={id + '-label'}>Label</label>
              <input id={id + '-label'} className="form-control" value={label} maxLength={60} disabled={off} placeholder={adding === 'ssh' ? 'GitHub key' : 'Overleaf token'}
                onChange={event => setLabel(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save() } }} />
            </div>
            <div className="lt-git-field">
              <label htmlFor={id + '-secret'}>{adding === 'ssh' ? 'Private key' : 'Git token'}</label>
              {adding === 'ssh'
                ? <textarea id={id + '-secret'} ref={secret} className="form-control lt-git-secret" rows={6} disabled={off} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} aria-describedby={id + '-help'} />
                : <input id={id + '-secret'} ref={secret} type="password" className="form-control" disabled={off} autoComplete="off" spellCheck={false} aria-describedby={id + '-help'}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save() } }} />}
              <p id={id + '-help'} className="lt-git-note">
                {adding === 'ssh' ? 'Paste a private key without a passphrase. It is stored encrypted and never shown again.' : TOKEN_HELP}
              </p>
            </div>
            <div className="lt-git-row">
              <OLButton variant="primary" disabled={off} onClick={() => void save()}>Save</OLButton>
              <OLButton variant="secondary" disabled={busy} onClick={cancel}>Cancel</OLButton>
            </div>
          </div>
        )
        : (
          <div className="lt-git-row">
            {addKinds(hosts).map(kind => <OLButton key={kind} variant="secondary" disabled={off} onClick={() => open(kind)}>{ADD_LABEL[kind]}</OLButton>)}
          </div>
        )}
      <p className="lt-git-status" role="status">{message}</p>
    </section>
  )
}
