// SPDX-License-Identifier: AGPL-3.0-only
// Phones: the Comments sheet (docs/superpowers/specs/2026-11-11-writer-on-phones-design.md). Overleaf's review panel
// is 230px wide inside the editor's scroller, which leaves too little text on a phone, so phones read and answer
// comments here instead: every open thread in the project, the current file first, with the quoted text, the messages,
// a reply box ("@Agent" works as in the review panel, comment-agent.jsx), Resolve, Show in text and Show in preview; and a
// new comment on the editor selection. The threads are the same ones the review panel and the PDF pins show
// (pdf-comment-bridge.jsx). Text only, never HTML.
import HandToAgent from '../comment-batch'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getJSON } from '@/infrastructure/fetch-json'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { useUserContext } from '@/shared/context/user-context'
import { pdfCommentBridge, pinFor, watchPdfComments } from '../pdf-comment-registry.mjs'
import { useCommentAgent, CommentAgentChoices } from '../comment-agent'
import { showPhonePane } from '../phone-pane.mjs'
import { canResolve, sheetDismiss, sheetKey, sheetThreads, showInText, trapFocus } from './phone.mjs'
import Icon from './icon'

const MAX_COMMENT = 10_000
const FOCUSABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
const focusables = root => [...(root?.querySelectorAll(FOCUSABLE) ?? [])].filter(node => node.getClientRects().length > 0)
const pageScale = page => {
  const style = getComputedStyle(page)
  const scale = parseFloat(style.getPropertyValue('--scale-factor')), unit = parseFloat(style.getPropertyValue('--user-unit')) || 1
  return scale > 0 ? scale * unit : null
}

// The open threads for the sheet and the titlebar count, kept current while on a phone (null: not loaded yet). A new
// thread's first message arrives before its range reaches the document, so a thread without a range is looked for
// again a few times.
export function useSheetThreads(projectId, enabled) {
  const [bridge, setBridge] = useState(() => pdfCommentBridge(projectId))
  const [version, setVersion] = useState(0), [retry, setRetry] = useState(0), [items, setItems] = useState(null)
  useEffect(() => {
    const update = () => setBridge(pdfCommentBridge(projectId))
    update()
    return watchPdfComments(projectId, update)
  }, [projectId])
  useEffect(() => bridge?.subscribe(() => { setVersion(value => value + 1); setRetry(0) }), [bridge])
  useEffect(() => {
    if (!enabled || !bridge) { setItems(null); return }
    const controller = new AbortController(), { signal } = controller
    const timer = setTimeout(async () => {
      try {
        const threads = bridge.threads() || {}
        const open = Object.values(threads).filter(thread => thread && !thread.resolved && thread.messages?.length).length
        const ranges = open ? await getJSON(`/project/${projectId}/ranges`, { signal }) : []
        if (signal.aborted) return
        const listed = sheetThreads(threads, ranges, { currentDocId: bridge.currentDocId(), pathOf: bridge.pathOf })
        setItems(listed)
        if (listed.length < open && retry < 4) setTimeout(() => { if (!signal.aborted) setRetry(value => value + 1) }, 1500)
      } catch { if (!signal.aborted) setItems(current => current ?? []) }
    }, retry ? 0 : 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [bridge, enabled, version, retry, projectId])
  return { bridge, items }
}

export default function CommentsSheet({ open, compose, focusThreads, onClose, bridge, items, host, projectId }) {
  const ref = useRef(null)
  const permissions = usePermissionsContext(), user = useUserContext()
  // The backdrop and Escape ask before discarding a reply or a new comment with text; the Close button does not.
  const dismiss = useCallback(() => {
    const drafts = [...(ref.current?.querySelectorAll('textarea') ?? [])].map(box => box.value)
    if (sheetDismiss(drafts) === 'ask' && !window.confirm('Discard what you typed?')) return
    onClose()
  }, [onClose])
  // A modal dialog: Escape closes it (only the @Agent choices from inside them, which Thread below closes), Tab stays
  // inside. Listened for before the boxes, which keep their keys from the editor.
  useEffect(() => {
    const onKey = event => {
      const target = event.target instanceof Element ? event.target : null
      const action = sheetKey({ key: event.key, inChoices: Boolean(target?.closest('.lt-sheet .lt-agent-choices, .lt-sheet .lt-hand-dialog')) })
      if (action === 'dismiss') { event.stopPropagation(); dismiss() }
      if (action !== 'trap' || !ref.current) return
      const nodes = focusables(ref.current), next = trapFocus(nodes.length, nodes.indexOf(document.activeElement), event.shiftKey)
      if (next === null) return
      event.preventDefault()
      ;(nodes[next] ?? ref.current).focus()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [dismiss])
  // Focus moves into the sheet when it opens (the sheet itself, so no keyboard comes up) and back to what opened it
  // when it closes, unless something else took the focus meanwhile or the opener is in a pane no longer showing.
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement
    ref.current?.focus({ preventScroll: true })
    return () => requestAnimationFrame(() => {
      const now = document.activeElement
      if (now && now !== document.body && now.isConnected) return
      if (!(opener instanceof HTMLElement) || opener === document.body || !opener.isConnected || opener.closest('.lt-parked, .lt-hidden')) return
      opener.focus({ preventScroll: true })
    })
  }, [open])
  if (!open) return null
  const focused = new Set(focusThreads || [])
  const list = items ? [...items.filter(item => focused.has(item.threadId)), ...items.filter(item => !focused.has(item.threadId))] : null
  const showInPdf = item => {
    const place = pinFor(projectId, item.threadId)
    if (!place) return
    onClose()
    showPhonePane('pdf')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const root = host?.current, scroller = root?.querySelector('.pdfjs-viewer-inner'), page = root?.querySelector(`.page[data-page-number="${place.page}"]`)
      const scale = page ? pageScale(page) : null
      if (!scroller || !page || !scale) return
      const pageTop = page.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      scroller.scrollTo({ top: Math.max(0, pageTop + place.top * scale - scroller.clientHeight / 3) })
    }))
  }
  return (
    <>
      <div className="lt-sheet-backdrop" onClick={dismiss} />
      <section ref={ref} className="lt-sheet" role="dialog" aria-modal="true" aria-label="Comments" tabIndex={-1}>
        <header className="lt-sheet-head">
          <h2>Comments</h2>
          <button type="button" className="lt-icon-button" aria-label="Close comments" onClick={onClose}><Icon name="close" size={18} /></button>
        </header>
        <div className="lt-sheet-body">
          {bridge && <HandToAgent projectId={projectId} threads={bridge.threads()} />}
          {compose && permissions?.comment && <NewComment bridge={bridge} onDone={onClose} />}
          {list === null && <p className="lt-sheet-muted">Loading comments…</p>}
          {list?.length === 0 && !compose && <p className="lt-sheet-muted">No open comments</p>}
          {list?.map(item => (
            <Thread key={item.threadId} item={item} bridge={bridge} canComment={Boolean(permissions?.comment)} canResolve={canResolve(permissions, item, user?.id)} hasPin={Boolean(pinFor(projectId, item.threadId))}
              onShowText={() => showInText(item, { close: onClose, showPane: showPhonePane, bridge })}
              onShowPdf={() => showInPdf(item)} />
          ))}
        </div>
      </section>
    </>
  )
}

function NewComment({ bridge, onDone }) {
  // The selection a new comment is about, read when the box opens (the sheet covers the editor from then on).
  const [selection] = useState(() => bridge?.selection() ?? null)
  const [content, setContent] = useState(''), [state, setState] = useState({ busy: false, message: '' })
  if (!selection) return <p className="lt-sheet-muted">Select text in the editor to comment on it.</p>
  const submit = async () => {
    if (!content.trim() || state.busy) return
    setState({ busy: true, message: '' })
    try { await bridge.addAtSelection(content, selection); onDone() }
    catch (error) { setState({ busy: false, message: error?.userFacing ? error.message : 'The comment could not be added. Retry.' }) }
  }
  return (
    <form className="lt-sheet-thread lt-sheet-new" aria-label="New comment" onSubmit={event => { event.preventDefault(); void submit() }}>
      <p className="lt-sheet-label">New comment</p>
      <blockquote className="lt-sheet-quote">{selection.text.length > 160 ? selection.text.slice(0, 159) + '…' : selection.text}</blockquote>
      <textarea aria-label="Your comment" placeholder="Add your comment" value={content} maxLength={MAX_COMMENT} disabled={state.busy}
        onChange={event => setContent(event.target.value)} onKeyDown={event => event.stopPropagation()} />
      {state.message && <p className="lt-sheet-error" role="alert">{state.message}</p>}
      <div className="lt-sheet-actions">
        <button type="submit" className="lt-sheet-primary" disabled={state.busy || !content.trim()}>Comment</button>
      </div>
    </form>
  )
}

function Thread({ item, bridge, canComment, canResolve, hasPin, onShowText, onShowPdf }) {
  const [content, setContent] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const agent = useCommentAgent(item.threadId, content)
  // Escape inside the @Agent choices closes only them (the sheet stays) until the reply changes; focus goes back to it.
  const [choicesClosed, setChoicesClosed] = useState(false), box = useRef(null)
  const closeChoices = event => {
    if (event.key !== 'Escape') return
    event.stopPropagation(); setChoicesClosed(true); box.current?.focus()
  }
  const reply = async () => {
    const value = content.trim()
    if (!value || busy) return
    setBusy(true); setMessage('')
    try {
      const posted = agent.enabled && agent.addressed ? await agent.submit(value) : (await bridge.reply(item.threadId, value), true)
      if (posted !== false) setContent('')
    } catch { setMessage('The reply could not be posted. Retry.') }
    finally { setBusy(false) }
  }
  const resolve = async () => {
    setBusy(true); setMessage('')
    try { await bridge.resolve(item.threadId, item.docId) } catch { setMessage('The comment could not be resolved. Retry.'); setBusy(false) }
  }
  return (
    <article className={'lt-sheet-thread' + (item.current ? ' lt-sheet-current' : '')} aria-label={'Comment on ' + item.quote}>
      <p className="lt-sheet-label">{item.path}</p>
      <blockquote className="lt-sheet-quote">{item.quote}</blockquote>
      {item.messages.map(entry => (
        <div key={entry.id} className="lt-sheet-message">
          <strong>{entry.author}</strong>
          <p>{entry.content}</p>
        </div>
      ))}
      {canComment && (
        <form className="lt-sheet-reply" onSubmit={event => { event.preventDefault(); void reply() }}>
          <textarea ref={box} aria-label="Reply" placeholder={agent.placeholder ?? 'Reply…'} value={content} maxLength={MAX_COMMENT} disabled={busy} rows={2}
            onChange={event => { setContent(event.target.value); setChoicesClosed(false) }} onKeyDown={event => event.stopPropagation()} />
          {!choicesClosed && <div className="lt-sheet-choices" onKeyDown={closeChoices}><CommentAgentChoices agent={agent} /></div>}
          {message && <p className="lt-sheet-error" role="alert">{message}</p>}
          <div className="lt-sheet-actions">
            <button type="button" className="lt-sheet-button" onClick={onShowText}>Show in text</button>
            {hasPin && <button type="button" className="lt-sheet-button" onClick={onShowPdf}>Show in preview</button>}
            {canResolve && <button type="button" className="lt-sheet-button" disabled={busy} onClick={() => void resolve()}>Resolve</button>}
            <button type="submit" className="lt-sheet-primary" disabled={busy || !content.trim()}>Reply</button>
          </div>
        </form>
      )}
      {!canComment && message && <p className="lt-sheet-error" role="alert">{message}</p>}
      {!canComment && (
        <div className="lt-sheet-actions">
          <button type="button" className="lt-sheet-button" onClick={onShowText}>Show in text</button>
          {hasPin && <button type="button" className="lt-sheet-button" onClick={onShowPdf}>Show in preview</button>}
          {canResolve && <button type="button" className="lt-sheet-button" disabled={busy} onClick={() => void resolve()}>Resolve</button>}
        </div>
      )}
    </article>
  )
}
