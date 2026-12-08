// SPDX-License-Identifier: AGPL-3.0-only
// Handing tagged comments to the Agent in one go (docs/superpowers/specs/2026-11-14-agent-comment-batch-design.md).
// "Hand to the Agent (N)" at the top of the review panel and in the phone Comments sheet; N counts the open threads
// whose last message is this person's "@Agent ...". The dialog lists them with a tick box each and two choices:
// Fix directly (one turn that changes the text, marked with Keep / Revert) or Ask first (the Agent asks in the
// threads; Continue on that turn in the Agent panel then fixes). Only people the Agent works for here, with comments
// on and a library that takes a batch, see any of it. Labels are text, never HTML.
import { useEffect, useMemo, useRef, useState } from 'react'
import getMeta from '@/utils/meta'
import { useProjectContext } from '@/shared/context/project-context'
import { useThreadsContext } from '@/features/review-panel/context/threads-context'
import { useUserContext } from '@/shared/context/user-context'
import { taggedThreads } from '../agent/comment-batch.mjs'
import { agentAccess, agentRequestsChanged } from './agent-requests.mjs'
import { parseAgentMention } from './comment-agent-text.mjs'

const UNAVAILABLE = 'The Agent could not be asked. Try again in a moment.'

// Sends a batch; resolves to '' when it was queued, else the reason it was not.
export async function sendBatch(projectId, { threadIds, mode, after }) {
  try {
    const response = await fetch(`/project/${projectId}/litralib/agent/batch`, {
      method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(65000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') },
      body: JSON.stringify({ threadIds, mode, ...(after ? { after } : {}) }),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) return typeof result.error === 'string' && result.error ? result.error : UNAVAILABLE
    agentRequestsChanged(projectId)
    return ''
  } catch { return UNAVAILABLE }
}

const firstWords = thread => {
  const tag = [...(thread?.messages ?? [])].reverse().find(message => parseAgentMention(String(message.content ?? '')))
  const text = (parseAgentMention(String(tag?.content ?? ''))?.request || String(tag?.content ?? '')).replace(/\s+/g, ' ').trim()
  return text.length > 60 ? text.slice(0, 59) + '…' : text
}

// threads: the review panel's threads (or the phone sheet's). The ranges say which threads are still in the text.
export default function HandToAgent({ projectId, threads, onSent, compact = false }) {
  const user = useUserContext()
  const [allowed, setAllowed] = useState(false), [ranges, setRanges] = useState(null)
  const [open, setOpen] = useState(false), [ticked, setTicked] = useState(new Set()), [mode, setMode] = useState('batch')
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const dialog = useRef(null)
  useEffect(() => { let live = true; agentAccess(projectId).then(access => { if (live) setAllowed(Boolean(access?.batch)) }).catch(() => {}); return () => { live = false } }, [projectId])
  // Ranges are read again whenever the threads change (a new tag, an Agent reply). A new comment reaches the ranges
  // a moment after its thread, so a count short of the tagged threads is read again (up to 4 times, 1.5 s apart).
  const [retry, setRetry] = useState(0)
  useEffect(() => { setRetry(0) }, [threads])
  useEffect(() => {
    if (!allowed) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      fetch(`/project/${projectId}/ranges`, { credentials: 'same-origin', signal: controller.signal, headers: { Accept: 'application/json' } })
        .then(response => (response.ok ? response.json() : null)).then(value => {
          if (controller.signal.aborted) return
          const read = Array.isArray(value) ? value : null
          setRanges(read)
          const anchored = new Set((read ?? []).flatMap(doc => (doc.ranges?.comments ?? []).map(item => String(item.op?.t))))
          // Only threads that would count (this person's open @Agent tag, unanswered) are waited for.
          const waiting = taggedThreads({ threads, ranges: [{ ranges: { comments: Object.keys(threads ?? {}).map(id => ({ op: { t: id } })) } }], userId: user?.id, agentUserId: '' }).some(item => !anchored.has(item.threadId))
          if (waiting && retry < 4) setTimeout(() => { if (!controller.signal.aborted) setRetry(value => value + 1) }, 1500)
        }).catch(() => {})
    }, retry ? 0 : 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [allowed, projectId, threads, retry, user?.id])
  const found = useMemo(() => (allowed && ranges && user?.id ? taggedThreads({ threads, ranges, userId: user.id, agentUserId: '' }) : []), [allowed, ranges, threads, user?.id])
  useEffect(() => {
    if (!open) return
    const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false) } }
    document.addEventListener('keydown', onKey, true)
    dialog.current?.querySelector('input,button')?.focus()
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open])
  // The confirmation goes after a while (it floats over the panel in the header).
  useEffect(() => { if (!message || open) return; const timer = setTimeout(() => setMessage(''), compact ? 4000 : 9000); return () => clearTimeout(timer) }, [message, open, compact])
  if (!found.length && !message) return null
  const start = () => { setTicked(new Set(found.map(item => item.threadId))); setMode('batch'); setMessage(''); setOpen(true) }
  const send = async () => {
    setBusy(true)
    const error = await sendBatch(projectId, { threadIds: found.map(item => item.threadId).filter(id => ticked.has(id)), mode })
    setBusy(false)
    if (error) { setMessage(error); return }
    setOpen(false)
    setMessage(mode === 'questions' ? 'Sent. The Agent asks in the threads; answer there, then press Continue on it in the Agent panel.' : 'Sent. The Agent replies in each thread; its changes are marked for you to keep or revert.')
    onSent?.()
  }
  return (
    <div className={'lt-hand' + (compact ? ' lt-hand-compact' : '')}>
      {found.length > 0 && <button type="button" className="lt-hand-open" onClick={start}>{`Hand to the Agent (${found.length})`}</button>}
      {message && !open && (compact ? <span className="lt-hand-sent" role="status" title={message}>Sent</span> : <p className="lt-hand-message" role="status">{message}</p>)}
      {open && (
        <div className="lt-hand-dialog" role="dialog" aria-label="Hand to the Agent" ref={dialog}>
          <p className="lt-hand-title">Hand to the Agent</p>
          <ul className="lt-hand-list">
            {found.map(item => (
              <li key={item.threadId}>
                <label className="lt-hand-row">
                  <input type="checkbox" checked={ticked.has(item.threadId)} onChange={event => { const next = new Set(ticked); if (event.target.checked) next.add(item.threadId); else next.delete(item.threadId); setTicked(next) }} />
                  <span>{firstWords(threads?.[item.threadId]) || 'A comment'}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="lt-hand-modes" role="radiogroup" aria-label="How">
            {[['batch', 'Fix directly', 'The Agent changes the text now; each change is marked with Keep and Revert.'], ['questions', 'Ask first', 'The Agent asks in the threads first and changes nothing.']].map(([id, label, hint]) => (
              <label key={id} className="lt-hand-row">
                <input type="radio" name="lt-hand-mode" checked={mode === id} onChange={() => setMode(id)} />
                <span><strong>{label}</strong> · {hint}</span>
              </label>
            ))}
          </div>
          {message && <p className="lt-hand-message" role="alert">{message}</p>}
          <div className="lt-hand-actions">
            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" className="lt-hand-send" disabled={busy || !ticked.size} onClick={send}>{`Send ${ticked.size}`}</button>
          </div>
        </div>
      )}
    </div>
  )
}

// The review panel's header (comments-patches.mjs): its own threads.
export function ReviewPanelHand() {
  const { projectId } = useProjectContext()
  const threads = useThreadsContext()
  return <HandToAgent projectId={projectId} threads={threads} compact />
}
