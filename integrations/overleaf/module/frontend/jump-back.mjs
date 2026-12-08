// SPDX-License-Identifier: AGPL-3.0-only
// "Back" after a jump between the TeX and the PDF (SyncTeX, double-click in the PDF, a citation or \ref link in the
// PDF, a comment's "Show in editor"): the editor spot (file, selection, scroll) and the PDF's scroll are remembered
// just before the jump, and Back restores the last one. The editor bridge (jump-back-bridge.jsx) reads and restores
// the editor; the Preview card names the PDF's scroller.
// On a phone (one pane at a time, phone-pane.mjs) a spot also names the pane the jump started from. Back shows that
// pane first and restores only its side, without focusing the editor (which would raise the keyboard).
import { phonePane, showPhonePane } from './phone-pane.mjs'

export const MAX_SPOTS = 20
const spots = [], watchers = new Set()
let editor = null, pdfScroller = () => null
const tell = () => { for (const watcher of watchers) watcher() }
const frames = () => typeof requestAnimationFrame === 'function' ? new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) : Promise.resolve()

export const registerEditorSpots = handlers => { editor = handlers; return () => { if (editor === handlers) editor = null } }
export const registerPdfScroller = find => { pdfScroller = find; return () => { if (pdfScroller === find) pdfScroller = () => null } }
export const canGoBack = () => spots.length > 0
export const lastSpotPane = () => spots.at(-1)?.pane ?? null
export const watchSpots = watcher => { watchers.add(watcher); return () => watchers.delete(watcher) }

export function rememberSpot() {
  const scroller = pdfScroller()
  const spot = { editor: editor?.read() ?? null, pdf: scroller ? { top: scroller.scrollTop, left: scroller.scrollLeft } : null, pane: phonePane() }
  if (!spot.editor && !spot.pdf) return
  const last = spots.at(-1)
  if (last && JSON.stringify(last) === JSON.stringify(spot)) return
  spots.push(spot)
  if (spots.length > MAX_SPOTS) spots.shift()
  tell()
}

export async function goBack() {
  const spot = spots.pop()
  tell()
  if (!spot) return
  // A phone spot with no phone pane now (the window widened) is restored as on a computer.
  if (spot.pane && showPhonePane(spot.pane)) {
    // The pane must be laid out before its scroll can be set.
    await frames()
    if (spot.pane === 'pdf') {
      const scroller = pdfScroller()
      if (spot.pdf && scroller) scroller.scrollTo({ top: spot.pdf.top, left: spot.pdf.left })
    } else if (spot.editor) await editor?.restore(spot.editor, { focus: false })
    return
  }
  const scroller = pdfScroller()
  if (spot.pdf && scroller) scroller.scrollTo({ top: spot.pdf.top, left: spot.pdf.left })
  if (spot.editor) await editor?.restore(spot.editor)
}
