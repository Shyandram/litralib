// SPDX-License-Identifier: AGPL-3.0-only
// The PDF on a phone (docs/superpowers/specs/2026-11-11-writer-on-phones-design.md). Touch input only, at phone width
// only; a mouse and the desktop never see any of this.
// - Tapping a line of text opens the tap bar at the bottom of the Preview: Edit here (SyncTeX to that line, through
//   Overleaf's own synctex:sync-to-position, remembering the PDF place for Back), Comment (the PDF comment composer,
//   pdf-comments.jsx) and Ask Agent (that line becomes the Agent's passage). A swipe, a long press, a selection, a
//   citation link, a comment pin or a gesture that ever had two fingers never opens it (phone.mjs tapIntent,
//   pointerGesture).
// - Two fingers zoom the PDF itself, not the page: the pinch becomes the Ctrl+wheel steps Overleaf's PDF viewer already
//   zooms on (phone.mjs pinchStep).
// Labels are text, never HTML.
import { useCallback, useEffect, useRef, useState } from 'react'
import { getJSON } from '@/infrastructure/fetch-json'
import { useProjectContext } from '@/shared/context/project-context'
import { useEditorContext } from '@/shared/context/editor-context'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { tapIntent, pinchStep, pointerGesture } from './phone.mjs'
import { toPdfPoint, sourcePath, syncQuery } from './pdf-comment-text.mjs'
import { setAgentFocus } from '../agent-focus.mjs'
import { rememberSpot } from '../jump-back.mjs'
import { showPhonePane } from '../phone-pane.mjs'
import Icon from './icon'

const pageScale = page => {
  const style = getComputedStyle(page)
  const scale = parseFloat(style.getPropertyValue('--scale-factor')), unit = parseFloat(style.getPropertyValue('--user-unit')) || 1
  return scale > 0 ? scale * unit : null
}
const targetKind = node => {
  if (!(node instanceof Element)) return 'other'
  if (node.closest('.annotationLayer a')) return 'link'
  if (node.closest('.lt-pdf-pin')) return 'pin'
  if (node.closest('.textLayer span')) return 'text'
  return 'other'
}
const rect = box => ({ left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height })

export default function PdfTouch({ host, narrow }) {
  return narrow ? <Touch host={host} /> : null
}

function Touch({ host }) {
  const { projectId, features } = useProjectContext()
  const { isRestrictedTokenMember } = useEditorContext()
  const { pdfFile, clsiServerId } = useDetachCompileContext()
  const permissions = usePermissionsContext()
  const [line, setLine] = useState(null), [message, setMessage] = useState('')
  const canEdit = Boolean(permissions?.write), canComment = Boolean(permissions?.comment && features?.trackChangesVisible && !isRestrictedTokenMember)
  const live = useRef({})
  live.current = { canEdit, canComment }

  // A new build moves the text: the tapped line is gone.
  useEffect(() => { setLine(null) }, [pdfFile?.build])

  // Taps: from pointer down to up, on the host before pdf.js sees them.
  useEffect(() => {
    const root = host.current
    if (!root) return
    const gesture = pointerGesture()
    const onDown = event => { gesture.down(event.pointerId, { x: event.clientX, y: event.clientY, t: event.timeStamp, target: event.target }) }
    const onCancel = event => { gesture.cancel(event.pointerId) }
    const onUp = event => {
      const { start, pointers } = gesture.up(event.pointerId) ?? {}
      if (!start) return
      const selection = window.getSelection()
      const kind = targetKind(start.target)
      const intent = tapIntent({ pointerType: event.pointerType, start, end: { x: event.clientX, y: event.clientY, t: event.timeStamp }, pointers, collapsed: !selection || selection.isCollapsed, target: kind })
      if (intent === 'close') { setLine(null); return }
      if (intent !== 'line') return
      const { canEdit, canComment } = live.current
      if (!canEdit && !canComment) return
      const span = start.target.closest('.textLayer span'), page = span?.closest('.page')
      const scale = page ? pageScale(page) : null
      if (!span || !page || !scale) return
      const box = page.getBoundingClientRect(), spanBox = span.getBoundingClientRect()
      const point = toPdfPoint(event.clientX - box.left, spanBox.top - box.top + spanBox.height / 2, scale)
      const text = span.textContent.replace(/\s+/g, ' ').trim()
      if (!point || !text) return
      setMessage('')
      setLine({ page: Number(page.dataset.pageNumber), point, text, span: rect(spanBox), anchor: rect(spanBox) })
    }
    root.addEventListener('pointerdown', onDown, true); root.addEventListener('pointerup', onUp, true); root.addEventListener('pointercancel', onCancel, true)
    return () => { root.removeEventListener('pointerdown', onDown, true); root.removeEventListener('pointerup', onUp, true); root.removeEventListener('pointercancel', onCancel, true) }
  }, [host])

  // Pinch: touch events (once the browser pans it sends pointercancel), never passive while two fingers are down.
  useEffect(() => {
    const root = host.current
    if (!root) return
    let last = null, next = null, mid = null, frame = 0
    const distance = touches => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
    const step = () => {
      frame = 0
      const container = root.querySelector('.pdfjs-viewer-inner')
      if (!container || last == null || next == null) return
      const change = pinchStep(last, next)
      if (!change) return
      container.dispatchEvent(new WheelEvent('wheel', { deltaY: change.deltaY, ctrlKey: true, clientX: mid.x, clientY: mid.y, bubbles: true, cancelable: true }))
      last = next
    }
    const onStart = event => {
      if (event.touches.length !== 2) return
      event.preventDefault()
      last = distance(event.touches); next = last
      setLine(null)
    }
    const onMove = event => {
      if (event.touches.length !== 2 || last == null) return
      event.preventDefault()
      next = distance(event.touches)
      mid = { x: (event.touches[0].clientX + event.touches[1].clientX) / 2, y: (event.touches[0].clientY + event.touches[1].clientY) / 2 }
      if (!frame) frame = requestAnimationFrame(step)
    }
    const onEnd = event => { if (event.touches.length < 2) { last = null; next = null } }
    // iOS Safari's own page zoom (non-standard gesture events); not reproducible in headless Chromium.
    const onGesture = event => event.preventDefault()
    root.addEventListener('touchstart', onStart, { passive: false }); root.addEventListener('touchmove', onMove, { passive: false })
    root.addEventListener('touchend', onEnd); root.addEventListener('touchcancel', onEnd)
    root.addEventListener('gesturestart', onGesture); root.addEventListener('gesturechange', onGesture)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      root.removeEventListener('touchstart', onStart); root.removeEventListener('touchmove', onMove)
      root.removeEventListener('touchend', onEnd); root.removeEventListener('touchcancel', onEnd)
      root.removeEventListener('gesturestart', onGesture); root.removeEventListener('gesturechange', onGesture)
    }
  }, [host])

  const editHere = useCallback(() => {
    if (!line) return
    rememberSpot()
    window.dispatchEvent(new CustomEvent('synctex:sync-to-position', { detail: { position: { page: line.page - 1, offset: { left: line.point.h, top: line.point.v } } } }))
    setLine(null)
  }, [line])
  const comment = useCallback(() => {
    if (!line) return
    window.dispatchEvent(new CustomEvent('litralib:pdf-comment', { detail: { text: line.text, page: line.page, point: line.point, anchor: line.anchor, span: line.span } }))
    setLine(null)
  }, [line])
  const ask = useCallback(async () => {
    if (!line) return
    setMessage('Finding this line in the source…')
    try {
      const answer = await getJSON(`/project/${projectId}/sync/pdf?` + syncQuery({ page: line.page, h: line.point.h.toFixed(2), v: line.point.v.toFixed(2) }, { clsiServerId, editorId: pdfFile?.editorId, build: pdfFile?.build }))
      const place = answer?.code?.find(item => item?.file && item.line > 0)
      if (!place) { setMessage('This line could not be traced to the source. Update the preview and try again.'); return }
      setAgentFocus(projectId, { source: 'pdf', path: sourcePath(place.file), line: place.line, text: line.text, page: line.page })
      setLine(null); setMessage('')
      showPhonePane('agent')
    } catch { setMessage('This line could not be traced to the source. Update the preview and try again.') }
  }, [line, projectId, clsiServerId, pdfFile?.editorId, pdfFile?.build])

  if (!line) return null
  return (
    <div className="lt-tap-bar" role="toolbar" aria-label="This line">
      {message && <p className="lt-tap-bar-message" role="status">{message}</p>}
      <div className="lt-tap-bar-row">
        {canEdit && <button type="button" className="lt-tap-action" onClick={editHere}><Icon name="code" size={16} /><span>Edit here</span></button>}
        {canComment && <button type="button" className="lt-tap-action" onClick={comment}><Icon name="review" size={16} /><span>Comment</span></button>}
        {canEdit && <button type="button" className="lt-tap-action" onClick={() => void ask()}><Icon name="smart_toy" size={16} /><span>Ask Agent</span></button>}
        <button type="button" className="lt-tap-action lt-tap-close" aria-label="Close" onClick={() => setLine(null)}><Icon name="close" size={16} /></button>
      </div>
    </div>
  )
}
