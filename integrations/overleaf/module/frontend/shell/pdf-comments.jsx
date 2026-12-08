// SPDX-License-Identifier: AGPL-3.0-only
// Comments on the PDF. Select text in the Preview and a Comment button appears; the comment is written on the PDF,
// and SyncTeX finds the passage's source line, where it becomes an ordinary comment (the same thread the Comments panel
// shows, so replies and resolving work in both places). Every open comment gets a pin in the page margin at its
// SyncTeX position for the current build; a pin opens its thread. Text only, never HTML.
// On phones (narrow) a touch selection is read on selectionchange (native selection handles fire no pointerup), the
// Comment offer and the composer sit at the bottom of the screen where the phone's own selection menu does not cover
// them, the PDF tap bar's Comment (pdf-touch.jsx) opens the composer, the PDF stays in view after commenting, and a
// pin opens the Comments sheet instead of the thread card.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getJSON } from '@/infrastructure/fetch-json'
import { useProjectContext } from '@/shared/context/project-context'
import { useEditorContext } from '@/shared/context/editor-context'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import Icon from './icon'
import { pdfCommentBridge, publishPins, watchPdfComments } from '../pdf-comment-registry.mjs'
import { toPdfPoint, pinFromBoxes, groupPins, lineColumn, sourcePath, syncQuery } from './pdf-comment-text.mjs'
import { setAgentFocus, clearAgentFocus } from '../agent-focus.mjs'
import { rememberSpot } from '../jump-back.mjs'

const GAP = 8, MAX_PINS = 60, MAX_COMMENT = 10_000
const pageScale = page => {
  const style = getComputedStyle(page)
  const scale = parseFloat(style.getPropertyValue('--scale-factor')), unit = parseFloat(style.getPropertyValue('--user-unit')) || 1
  return scale > 0 ? scale * unit : null
}
const quote = text => (text.length > 160 ? text.slice(0, 157) + '…' : text)
const author = user => [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.email || 'Someone'

function useBridge(projectId) {
  const [bridge, setBridge] = useState(() => pdfCommentBridge(projectId))
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const update = () => setBridge(pdfCommentBridge(projectId))
    update()
    return watchPdfComments(projectId, update)
  }, [projectId])
  useEffect(() => bridge?.subscribe(() => setVersion(value => value + 1)), [bridge])
  return { bridge, version }
}

// Keep a floating card 8px from its anchor rectangle, above it when there is room, inside the window.
function usePlacement(ref, anchor) {
  const [position, setPosition] = useState(null)
  const place = useCallback(() => {
    if (!anchor || !ref.current) return
    const box = ref.current.getBoundingClientRect()
    const left = Math.round(Math.max(GAP, Math.min(anchor.left + anchor.width / 2 - box.width / 2, window.innerWidth - GAP - box.width)))
    setPosition(anchor.top - GAP - box.height >= GAP
      ? { left, bottom: Math.round(window.innerHeight - anchor.top + GAP) }
      : { left, top: Math.round(Math.max(GAP, Math.min(anchor.bottom + GAP, window.innerHeight - GAP - box.height))) })
  }, [anchor, ref])
  useLayoutEffect(() => { place() }, [place])
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => place())
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [place, ref])
  return position ? { position: 'fixed', ...position } : { position: 'fixed', top: -9999, left: -9999 }
}

export default function PdfComments({ host, narrow = false }) {
  const { features } = useProjectContext()
  const { isRestrictedTokenMember } = useEditorContext()
  if (!features?.trackChangesVisible || isRestrictedTokenMember) return null
  return <Comments host={host} narrow={narrow} />
}

// Phones: full width at the bottom, above the keyboard (the offer also clears the view bar).
const bottomStyle = offset => ({ position: 'fixed', left: 8, right: 8, bottom: `calc(var(--lt-keyboard, 0px) + ${offset}px)` })

function Comments({ host, narrow }) {
  const { projectId } = useProjectContext()
  const { pdfFile, clsiServerId } = useDetachCompileContext()
  const permissions = usePermissionsContext()
  const { bridge, version } = useBridge(projectId)
  const [offer, setOffer] = useState(null), [composer, setComposer] = useState(null), [open, setOpen] = useState(null)
  const [pins, setPins] = useState([])
  const narrowRef = useRef(narrow)
  narrowRef.current = narrow
  const canComment = Boolean(permissions?.comment && bridge)
  const syncParams = useCallback(params => syncQuery(params, { clsiServerId, editorId: pdfFile?.editorId, build: pdfFile?.build }), [clsiServerId, pdfFile?.editorId, pdfFile?.build])

  // A selection in the PDF's text offers "Comment" at its end, and becomes the Agent panel's selection once SyncTeX
  // has traced it to its source line.
  const traced = useRef({ syncParams, seq: 0 })
  traced.current.syncParams = syncParams
  useEffect(() => {
    const root = host.current
    if (!root) return
    const read = () => {
      const selection = window.getSelection()
      const none = () => { setOffer(null); clearAgentFocus(projectId, 'pdf') }
      if (!selection || selection.isCollapsed || !selection.rangeCount) return none()
      const range = selection.getRangeAt(0), start = range.startContainer.parentElement
      const page = start?.closest('.page'), layer = start?.closest('.textLayer')
      const text = selection.toString().replace(/\s+/g, ' ').trim()
      if (!page || !layer || !root.contains(page) || text.length < 2) return none()
      const rects = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0)
      if (!rects.length) return none()
      const first = rects[0], last = rects[rects.length - 1], box = page.getBoundingClientRect(), scale = pageScale(page)
      const point = toPdfPoint(first.left - box.left + 1, first.top - box.top + first.height / 2, scale)
      if (!point) return none()
      const pageNumber = Number(page.dataset.pageNumber)
      const anchor = { left: last.right - 1, right: last.right, top: last.top, bottom: last.bottom, width: 1, height: last.height }
      const span = { left: Math.min(...rects.map(rect => rect.left)), right: Math.max(...rects.map(rect => rect.right)), top: first.top, bottom: last.bottom }
      if (canComment) setOffer({ text, page: pageNumber, point, anchor, span: { ...span, width: span.right - span.left, height: span.bottom - span.top } })
      const seq = ++traced.current.seq
      getJSON(`/project/${projectId}/sync/pdf?` + traced.current.syncParams({ page: pageNumber, h: point.h.toFixed(2), v: point.v.toFixed(2) }))
        .then(answer => {
          const place = answer?.code?.find(item => item?.file && item.line > 0)
          if (place && seq === traced.current.seq) setAgentFocus(projectId, { source: 'pdf', path: sourcePath(place.file), line: place.line, text, page: pageNumber })
        })
        .catch(() => {})
    }
    const onUp = () => setTimeout(read, 0)
    const onKey = event => { if (event.shiftKey) setTimeout(read, 0) }
    const onScroll = () => setOffer(null)
    // Phones: native selection handles fire no pointerup; only a selection inside the PDF counts.
    let timer = null
    const onSelection = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const node = window.getSelection()?.anchorNode
        if (node && root.contains(node)) read()
      }, 250)
    }
    root.addEventListener('pointerup', onUp, true); root.addEventListener('keyup', onKey, true); root.addEventListener('scroll', onScroll, true)
    if (narrow) document.addEventListener('selectionchange', onSelection)
    return () => {
      clearTimeout(timer)
      root.removeEventListener('pointerup', onUp, true); root.removeEventListener('keyup', onKey, true); root.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('selectionchange', onSelection)
    }
  }, [host, canComment, projectId, narrow])

  // The PDF tap bar's Comment (pdf-touch.jsx): the composer for the tapped line.
  useEffect(() => {
    if (!canComment) return
    const onComment = event => { if (event.detail?.text) { setOffer(null); setComposer(event.detail) } }
    window.addEventListener('litralib:pdf-comment', onComment)
    return () => window.removeEventListener('litralib:pdf-comment', onComment)
  }, [canComment])

  // Pins: the open comments' source positions, placed on this build's pages through SyncTeX.
  // A new thread's first message arrives before its range reaches the document, so a thread without a range is looked
  // for again a few times.
  const [retry, setRetry] = useState(0)
  useEffect(() => { setRetry(0) }, [version, pdfFile?.build])
  useEffect(() => {
    if (!bridge || !pdfFile?.build) { setPins([]); return }
    const controller = new AbortController(), { signal } = controller
    const timer = setTimeout(async () => {
      try {
        const threads = bridge.threads() || {}
        const openIds = new Set(Object.entries(threads).filter(([, thread]) => thread && !thread.resolved && thread.messages?.length).map(([id]) => id))
        if (!openIds.size) { setPins([]); return }
        const ranges = await getJSON(`/project/${projectId}/ranges`, { signal })
        const wanted = []
        for (const doc of Array.isArray(ranges) ? ranges : []) for (const comment of doc.ranges?.comments || []) if (openIds.has(comment.op?.t)) wanted.push({ docId: doc.id, threadId: comment.op.t, offset: comment.op.p })
        if (new Set(wanted.map(item => item.threadId)).size < openIds.size && retry < 4) setTimeout(() => { if (!signal.aborted) setRetry(value => value + 1) }, 1500)
        if (!wanted.length) { setPins([]); return }
        const sources = await getJSON(`/project/${projectId}/litralib/sources`, { signal })
        const documents = new Map((sources?.documents || []).map(document => [document.id, document]))
        const placed = []
        for (const item of wanted.slice(0, MAX_PINS)) {
          const document = documents.get(item.docId)
          if (!document || !/\.tex$/i.test(document.path)) continue
          const { line, column } = lineColumn(document.text, item.offset)
          const answer = await getJSON(`/project/${projectId}/sync/code?` + syncParams({ file: document.path, line, column }), { signal }).catch(() => null)
          const pin = pinFromBoxes(answer?.pdf)
          if (pin) placed.push({ ...pin, ...item })
        }
        if (!signal.aborted) setPins(groupPins(placed))
        if (!signal.aborted) publishPins(projectId, Object.fromEntries(placed.map(pin => [pin.threadId, { page: pin.page, top: pin.top }])))
      } catch (error) {
        if (!signal.aborted) setPins([])
      }
    }, retry ? 0 : 600)
    return () => { clearTimeout(timer); controller.abort() }
  }, [bridge, version, retry, pdfFile?.build, projectId, syncParams])

  // Draw the pins into pdf.js's page elements (percentages, so zooming keeps them in place); pages pdf.js rebuilds get
  // them back. Clicks are taken before pdf.js sees them.
  useEffect(() => {
    const root = host.current
    if (!root) return
    const elements = pins.map((group, index) => {
      const button = document.createElement('button')
      button.type = 'button'; button.className = 'lt-pdf-pin'; button.dataset.pin = String(index)
      button.setAttribute('aria-label', group.items.length > 1 ? `${group.items.length} comments` : 'Comment')
      button.textContent = group.items.length > 1 ? String(group.items.length) : ''
      return { group, button }
    })
    const attach = () => {
      for (const { group, button } of elements) {
        const page = root.querySelector(`.page[data-page-number="${group.page}"]`)
        if (!page) { button.remove(); continue }
        const scale = pageScale(page)
        if (!scale) continue
        button.style.top = `${(group.top * scale / page.clientHeight) * 100}%`
        if (button.parentElement !== page) page.appendChild(button)
      }
    }
    attach()
    const observer = new MutationObserver(() => { if (elements.some(({ button }) => !button.isConnected)) attach() })
    observer.observe(root, { childList: true, subtree: true })
    const onClick = event => {
      const button = event.target instanceof Element ? event.target.closest('.lt-pdf-pin') : null
      if (!button || !root.contains(button)) return
      event.preventDefault(); event.stopPropagation()
      const group = pins[Number(button.dataset.pin)]
      if (!group) return
      // Phones: the Comments sheet (lattice-shell.jsx) shows these threads with room to read and reply.
      if (narrowRef.current) window.dispatchEvent(new CustomEvent('litralib:comments-sheet', { detail: { threads: group.items.map(item => item.threadId) } }))
      else setOpen({ group, anchor: button.getBoundingClientRect() })
    }
    root.addEventListener('click', onClick, true)
    return () => { observer.disconnect(); root.removeEventListener('click', onClick, true); for (const { button } of elements) button.remove() }
  }, [pins, host])

  const windowRoot = host.current?.closest('.lt-window') || document.body
  return <>
    {offer && !composer && createPortal(<Offer offer={offer} narrow={narrow} onComment={() => { setComposer(offer); setOffer(null) }} />, windowRoot)}
    {composer && createPortal(<Composer key={composer.text + composer.page} draft={composer} bridge={bridge} projectId={projectId} syncParams={syncParams} narrow={narrow}
      onClose={() => { setComposer(null); window.getSelection()?.removeAllRanges() }} />, windowRoot)}
    {open && createPortal(<ThreadCard open={open} threads={bridge?.threads() || {}}
      onReveal={item => { setOpen(null); rememberSpot(); bridge?.reveal(item) }} onClose={() => setOpen(null)} />, windowRoot)}
  </>
}

function Offer({ offer, onComment, narrow }) {
  const ref = useRef(null), placed = usePlacement(ref, offer.anchor), style = narrow ? bottomStyle(72) : placed
  return (
    <button ref={ref} type="button" className="lt-pdf-comment-offer" style={style} onPointerDown={event => event.preventDefault()} onClick={onComment}>
      <Icon name="review" /><span>Comment</span>
    </button>
  )
}

function useDismiss(ref, onClose, busy) {
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() } }
    const onDown = event => { if (!busy && ref.current && !ref.current.contains(event.target)) onClose() }
    document.addEventListener('keydown', onKey, true); document.addEventListener('pointerdown', onDown, true)
    return () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDown, true) }
  }, [ref, onClose, busy])
}

function Composer({ draft, bridge, projectId, syncParams, onClose, narrow }) {
  const ref = useRef(null), placed = usePlacement(ref, draft.span), style = narrow ? bottomStyle(8) : placed
  const [content, setContent] = useState(''), [state, setState] = useState({ busy: false, message: '' })
  useDismiss(ref, onClose, state.busy || content.trim() !== '')
  const submit = async () => {
    if (!content.trim() || state.busy) return
    setState({ busy: true, message: 'Finding the passage in the source…' })
    try {
      const answer = await getJSON(`/project/${projectId}/sync/pdf?` + syncParams({ page: draft.page, h: draft.point.h.toFixed(2), v: draft.point.v.toFixed(2) }))
      const place = answer?.code?.find(item => item?.file && item.line > 0)
      if (!place) throw Object.assign(new Error('This passage could not be traced to the source. Update the preview and try again.'), { userFacing: true })
      setState({ busy: true, message: 'Adding the comment…' })
      await bridge.add({ file: place.file, line: place.line, selected: draft.text, content, ...(narrow ? { stay: true } : {}) })
      onClose()
    } catch (error) {
      setState({ busy: false, message: error?.userFacing ? error.message : 'The comment could not be added. Retry.' })
    }
  }
  return (
    <form ref={ref} className="lt-pdf-composer" style={style} role="dialog" aria-label="Comment on the preview"
      onSubmit={event => { event.preventDefault(); void submit() }}>
      <blockquote className="lt-pdf-composer-quote">{quote(draft.text)}</blockquote>
      <textarea aria-label="Your comment" placeholder="Add your comment" value={content} maxLength={MAX_COMMENT} autoFocus disabled={state.busy}
        onChange={event => setContent(event.target.value)}
        onKeyDown={event => {
          // Enter sends, Shift+Enter starts a line; Ctrl/Cmd+Enter would recompile, so it is kept here.
          event.stopPropagation()
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); if (!event.ctrlKey && !event.metaKey) void submit() }
          if (event.key === 'Escape' && !state.busy) { event.preventDefault(); onClose() }
        }} />
      {state.message && <p className="lt-pdf-composer-status" role={state.busy ? 'status' : 'alert'}>{state.message}</p>}
      <div className="lt-pdf-composer-actions">
        <button type="button" className="lt-cite-action" onClick={onClose} disabled={state.busy}>Cancel</button>
        <button type="submit" className="lt-pdf-composer-send" disabled={state.busy || !content.trim()}>Comment</button>
      </div>
    </form>
  )
}

function ThreadCard({ open, threads, onReveal, onClose }) {
  const ref = useRef(null), style = usePlacement(ref, open.anchor)
  useDismiss(ref, onClose, false)
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  const items = open.group.items.filter(item => threads[item.threadId] && !threads[item.threadId].resolved)
  return (
    <div ref={ref} className="lt-cite-card lt-pdf-thread-card" style={style} role="dialog" aria-label="Comments here" tabIndex={-1}>
      <div className="lt-cite-head">
        <span className="lt-cite-key">{items.length === 1 ? 'Comment' : `${items.length} comments`}</span>
        <button type="button" className="lt-icon-button" aria-label="Close comments" onClick={onClose}><Icon name="close" /></button>
      </div>
      {items.length === 0 && <p className="lt-cite-muted">This comment was resolved or deleted.</p>}
      {items.map(item => {
        const messages = threads[item.threadId].messages || []
        return (
          <section key={item.threadId} className="lt-pdf-thread">
            {messages.slice(0, 4).map(message => (
              <div key={message.id} className="lt-pdf-message">
                <strong>{author(message.user)}</strong>
                <p>{message.content}</p>
              </div>
            ))}
            {messages.length > 4 && <p className="lt-cite-muted">{messages.length - 4} more replies</p>}
            <div className="lt-cite-actions">
              <button type="button" className="lt-cite-action" onClick={() => onReveal({ docId: item.docId, offset: item.offset })}><Icon name="code" />Show in editor</button>
            </div>
          </section>
        )
      })}
    </div>
  )
}
