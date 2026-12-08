// SPDX-License-Identifier: AGPL-3.0-only
// SyncTeX between the TeX and the PDF, which Overleaf draws between its editor and PDF panes (main-layout.tsx) and
// this layout does not use. Side by side, two round arrows sit on the divider between the code and the PDF, as in
// Overleaf: the one pointing at the PDF shows the cursor's line there, the one pointing at the code shows the PDF's
// place in the source. With no divider (one pane, a phone) the same two actions are "Code" and "PDF" in the header.
// Mounting Overleaf's useSynctex here also brings back double-clicking text in the PDF to jump to its source.
// Every jump (these, a double-click, a link in the PDF) remembers where you were; "Back" returns there (jump-back.mjs).
// Phones: after Edit here from the PDF (pdf-touch.jsx), PhoneBack in the editor card rebuilds when there are changes
// and returns to the same place in the PDF.
import { useDetachCompileContext as useCompileContext } from '@/shared/context/detach-compile-context'
import { useLayoutContext } from '@/shared/context/layout-context'
import useSynctex from '@/features/pdf-preview/hooks/use-synctex'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { syncArrows } from './sync-divider.mjs'
import Icon from './icon'
import { canGoBack, goBack, lastSpotPane, registerPdfScroller, rememberSpot, watchSpots } from '../jump-back.mjs'

export default function SyncButtons({ host, divider = null, pdfFirst = false, rows = false }) {
  const { detachRole } = useLayoutContext()
  // Jumps that start in the PDF: a double-click (SyncTeX to the code) and a link (a citation or \ref), seen before
  // pdf.js handles them.
  useEffect(() => {
    const root = host.current
    if (!root) return
    const unregister = registerPdfScroller(() => root.querySelector('.pdfjs-viewer-inner'))
    const onDouble = event => { if (event.target instanceof Element && event.target.closest('.textLayer')) rememberSpot() }
    // A plain click on a citation only pins its card (pdf-citation-card.jsx); its "Go to reference list" clicks the link
    // from code (not trusted), and Ctrl/Cmd-click jumps.
    const onClick = event => {
      const link = event.target instanceof Element ? event.target.closest('.annotationLayer a[href^="#"], .annotationLayer a.internalLink') : null
      if (!link) return
      const pins = link.getAttribute('href')?.startsWith('#cite.') && event.isTrusted && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0
      if (!pins) rememberSpot()
    }
    root.addEventListener('dblclick', onDouble, true); root.addEventListener('click', onClick, true)
    return () => { unregister(); root.removeEventListener('dblclick', onDouble, true); root.removeEventListener('click', onClick, true) }
  }, [host])
  return detachRole ? null : <Buttons divider={divider} pdfFirst={pdfFirst} rows={rows} />
}

// Phones: shown in the editor card while the last jump started in the PDF.
export function PhoneBack() {
  // uncompiled, not hasChanges: hasChanges also needs autocompile and an open PDF preview, which a phone in the editor
  // does not have.
  const { uncompiled, hasChanges, startCompile, compiling } = useCompileContext()
  const changed = Boolean(uncompiled || hasChanges)
  const [shown, setShown] = useState(() => canGoBack() && lastSpotPane() === 'pdf')
  useEffect(() => watchSpots(() => setShown(canGoBack() && lastSpotPane() === 'pdf')), [])
  if (!shown) return null
  const back = () => {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused.closest('.cm-editor')) focused.blur()
    if (changed && !compiling) startCompile()
    void goBack()
  }
  return (
    <button type="button" className="lt-phone-back" onClick={back}>
      <Icon name={changed ? 'refresh' : 'back'} size={16} /><span>{changed ? 'Update preview and back' : 'Back to preview'}</span>
    </button>
  )
}

function Back() {
  const [shown, setShown] = useState(canGoBack)
  useEffect(() => watchSpots(() => setShown(canGoBack())), [])
  if (!shown) return null
  return (
    <button type="button" className="lt-sync-button lt-sync-back" title="Back to where you were before the jump" aria-label="Back" onClick={() => void goBack()}>
      <Icon name="undo" /><span>Back</span>
    </button>
  )
}

// The two arrows drawn into the divider (the split's resize handle). Pressing, dragging from or typing on an arrow is
// never a resize: keys (arrows, Home, End, Enter) stop at the group, before the handle's own key handler; a press stops
// at the window in the capture phase when it lands on an arrow, so a press listener anywhere above (react-resizable-
// panels watches presses on the page to start a drag) never sees it. The arrows' clicks are separate events and still work.
function DividerArrows({ divider, children }) {
  const group = useRef(null)
  useEffect(() => {
    const stop = event => { if (event.target instanceof Node && group.current?.contains(event.target)) event.stopPropagation() }
    window.addEventListener('pointerdown', stop, true)
    return () => window.removeEventListener('pointerdown', stop, true)
  }, [])
  const quiet = event => event.stopPropagation()
  return createPortal(
    <div ref={group} className="lt-sync-divider-buttons" role="group" aria-label="Sync editor and preview" onPointerDown={quiet} onMouseDown={quiet} onTouchStart={quiet} onKeyDown={quiet} onKeyUp={quiet}>
      {children}
    </div>, divider)
}

function Buttons({ divider, pdfFirst, rows }) {
  const { pdfUrl, pdfViewer, position } = useCompileContext()
  const { syncToCode, syncToPdf, syncToCodeInFlight, syncToPdfInFlight, canSyncToPdf } = useSynctex()
  if (!pdfUrl || pdfViewer === 'native') return <div className="lt-sync"><Back /></div>
  const toCode = () => { rememberSpot(); syncToCode({ visualOffset: 72 }) }, toPdf = () => { rememberSpot(); syncToPdf() }
  const pdfTitle = canSyncToPdf ? 'Show the cursor\u2019s line in the preview' : 'Put the cursor in a .tex file to show its place in the preview'
  const codeTitle = 'Show this place of the preview in the code (or double-click text in the preview)'
  if (divider) {
    const arrows = syncArrows({ pdfFirst, rows })
    return (
      <>
        <div className="lt-sync"><Back /></div>
        <DividerArrows divider={divider}>
          <button type="button" className="lt-sync-round" data-arrow={arrows.toPdf} disabled={!canSyncToPdf || syncToPdfInFlight} title={pdfTitle} aria-label="Show in preview" onClick={toPdf}>
            <Icon name={syncToPdfInFlight ? 'spinner' : 'forward'} />
          </button>
          <button type="button" className="lt-sync-round" data-arrow={arrows.toCode} disabled={!position || syncToCodeInFlight} title={codeTitle} aria-label="Show in code" onClick={toCode}>
            <Icon name={syncToCodeInFlight ? 'spinner' : 'forward'} />
          </button>
        </DividerArrows>
      </>
    )
  }
  return (
    <div className="lt-sync" role="group" aria-label="Sync editor and preview">
      <Back />
      <button type="button" className="lt-sync-button" disabled={!position || syncToCodeInFlight}
        title={codeTitle} aria-label="Show in code" onClick={toCode}>
        <Icon name={syncToCodeInFlight ? 'spinner' : 'back'} /><span>Code</span>
      </button>
      <button type="button" className="lt-sync-button" disabled={!canSyncToPdf || syncToPdfInFlight}
        title={pdfTitle} aria-label="Show in preview" onClick={toPdf}>
        <span>Preview</span><Icon name={syncToPdfInFlight ? 'spinner' : 'forward'} />
      </button>
    </div>
  )
}
