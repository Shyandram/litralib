// SPDX-License-Identifier: AGPL-3.0-only
// Writer's Lattice window (web/docs/writer-lattice-redesign.md): a 40px titlebar over three floating cards on the
// chrome. Left: Project (files), Outline, Search, Agent and Papers (LitraLib) in cards the author rearranges (sidebar-dock). Middle: the editor with its tabs, build
// chip and status bar. Right: the PDF (Chat is beside Agent in the left column). Overleaf's components and contexts do the work; only the arrangement and
// the look are Writer's. On phones one card shows at a time, chosen by the Writer view bar.
// The titlebar's Layout menu (layout-form.mjs) rearranges the desktop window: the PDF before the editor, the two
// stacked, the panels column on the right, or focus mode (the editor alone). Phones ignore it.
// Phones (docs/superpowers/specs/2026-11-11-writer-on-phones-design.md): the window ends where the on-screen keyboard
// starts (usePhoneViewport), the view bar steps aside while a text field has focus, and the editor and the PDF stay
// laid out while hidden ("parked"), so switching panes keeps the PDF's place and the editor's selection.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import classNames from 'classnames'
import getMeta from '@/utils/meta'
import { useLayoutContext } from '@/shared/context/layout-context'
import { useRailContext } from '@/features/ide-react/context/rail-context'
import EditorPanel from '@/features/ide-react/components/editor/editor-panel'
import PdfPreview from '@/features/pdf-preview/components/pdf-preview'
import PdfCitationCard from './pdf-citation-card'
import PdfComments from './pdf-comments'
import PdfTouch from './pdf-touch'
import SyncButtons, { PhoneBack } from './sync-buttons'
import HistoryContainer from '@/features/ide-react/components/history-container'
import { hasFullProjectSearch } from '@/features/ide-react/components/rail/full-project-search-panel'
import RailModals from '@/features/ide-react/components/rail/rail-modals'
import { EditingPausedBanner } from '@/features/ide-react/components/toolbar/editing-paused-banner'
import { useEditorContext } from '@/shared/context/editor-context'
import { useProjectContext } from '@/shared/context/project-context'
import CommentsSheet, { useSheetThreads } from './comments-sheet'
import { useActiveEditorTheme } from '@/shared/hooks/use-active-editor-theme'
import Titlebar from './titlebar'
import BuildChip from './build-chip'
import StatusBar from './status-bar'
import SidebarDock, { useDock } from './sidebar-dock'
import { Card } from './card'
import { DEFAULT_LAYOUT, changeLayout as changeLayoutForm, layoutKey, panelGroupIds, readLayout, writeLayout } from './layout-form.mjs'
import { KEYBOARD_MIN, layoutKeyboard, phoneViewport, sheetRequest, windowFit, zoomed } from './phone.mjs'
import { pendingMap } from '../map-handoff.mjs'
import { SHOW_PANEL } from '../agent-prepared.mjs'
import { allowComments } from '../selection-bar'
import { installWriterMotion } from './motion.mjs'

import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import './shell.scss'

// Things arrive from where they live and leave the way they came (shell/motion.mjs).
installWriterMotion()

export { Card }

export function litralibShellEnabled() {
  return getMeta('ol-litralibShell') !== 'stock'
}

const stored = (key, fallback) => { try { const value = localStorage.getItem(key); return value === null ? fallback : value === 'true' } catch { return fallback } }
const store = (key, value) => { try { localStorage.setItem(key, String(value)) } catch {} }
// Reading the global itself can throw where storage is blocked.
const browserStorage = () => { try { return window.localStorage } catch { return null } }

function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 760px)').matches)
  useEffect(() => {
    const query = matchMedia('(max-width: 760px)'), update = () => setNarrow(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return narrow
}

// What takes typing: a text field or an editable element (the editor's content).
const TEXT_INPUT = /^(text|search|email|url|tel|number|password)$/
export const isTextField = node => node instanceof HTMLElement && (node.isContentEditable || node.tagName === 'TEXTAREA' ||
  (node.tagName === 'INPUT' && TEXT_INPUT.test(node.type || 'text')))

// Phones: the on-screen keyboard. iOS keeps the layout height and shrinks only the visual viewport, so the window is
// given the visible part (--lt-keyboard below it, --lt-viewport-top scrolled away above it); Android with
// interactive-widget=resizes-content shrinks the layout itself (phone.mjs layoutKeyboard, which keeps a keyboard up
// across a rotation). While a text field has focus and either shows a keyboard, the view bar and the status bar step
// aside. Focus alone does not count: Overleaf focuses the editor when a project opens, and no keyboard comes up for
// that. Nothing happens at desktop width.
function usePhoneViewport(narrow, windowRef) {
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    const element = windowRef.current
    if (!narrow || !element) { setTyping(false); return }
    const viewport = window.visualViewport
    let layoutState = null, keyboardUp = false, timer = null
    const textFocused = () => {
      const node = document.activeElement
      return Boolean(node && element.contains(node) && isTextField(node))
    }
    const update = () => setTyping(keyboardUp && textFocused())
    const measure = () => {
      const scale = viewport?.scale ?? 1
      const height = viewport?.height ?? window.innerHeight, offsetTop = viewport?.offsetTop ?? 0
      // Fixed sheets hang from the layout viewport's bottom (the root's client height; some iOS browsers report the
      // shrunk height as innerHeight while the keyboard is up); the window is fitted from its own measured box.
      const { keyboard, open } = phoneViewport({ layoutHeight: Math.max(window.innerHeight, document.documentElement.clientHeight), height, offsetTop, scale })
      const box = element.parentElement?.getBoundingClientRect()
      const fit = windowFit({ boxTop: box?.top, boxBottom: box?.bottom, height, offsetTop, scale })
      element.style.setProperty('--lt-keyboard', keyboard + 'px')
      element.style.setProperty('--lt-window-cut', fit.cut + 'px')
      element.style.setProperty('--lt-viewport-top', fit.top + 'px')
      // A pinch-zoomed page is never a keyboard, and its sizes (iOS may report the zoomed ones) are not a baseline.
      if (zoomed(scale)) { keyboardUp = false; update(); return }
      layoutState = layoutKeyboard(layoutState, { width: window.innerWidth, height: window.innerHeight, textFocused: textFocused() })
      keyboardUp = open || fit.cut >= KEYBOARD_MIN || layoutState.up
      update()
    }
    const onFocus = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; update() }, 0) }
    measure()
    viewport?.addEventListener('resize', measure); viewport?.addEventListener('scroll', measure); window.addEventListener('resize', measure)
    element.addEventListener('focusin', onFocus); element.addEventListener('focusout', onFocus)
    return () => {
      if (timer) clearTimeout(timer)
      viewport?.removeEventListener('resize', measure); viewport?.removeEventListener('scroll', measure); window.removeEventListener('resize', measure)
      element.removeEventListener('focusin', onFocus); element.removeEventListener('focusout', onFocus)
      element.style.removeProperty('--lt-keyboard'); element.style.removeProperty('--lt-window-cut'); element.style.removeProperty('--lt-viewport-top')
    }
  }, [narrow, windowRef])
  return narrow && typing
}

function Handle({ direction = 'horizontal', children }) {
  return <PanelResizeHandle className={classNames('lt-resize', 'lt-resize-' + direction)} hitAreaMargins={{ coarse: 8, fine: 4 }}>{children}</PanelResizeHandle>
}

export default function LitralibShell({ panels = [], modals = [] }) {
  const layout = useLayoutContext(), rail = useRailContext()
  const { isRestrictedTokenMember } = useEditorContext()
  const { projectId, features } = useProjectContext()
  const narrow = useNarrow()
  const editorTheme = useActiveEditorTheme()
  const [leftOpen, setLeftOpen] = useState(() => stored('litralib-shell-left', true))
  const chat = getMeta('ol-capabilities')?.includes('chat') && !isRestrictedTokenMember
  const dock = useDock(chat)
  const pdfHost = useRef(null), windowRef = useRef(null)
  const typing = usePhoneViewport(narrow, windowRef)
  // Phones park hidden panes (laid out, invisible) instead of removing them from the layout.
  const away = hidden => (narrow ? { 'lt-parked': hidden } : { 'lt-hidden': hidden })
  // The SyncTeX arrows are drawn into the divider between the code and the PDF (sync-buttons.jsx) while it shows.
  const [syncDivider, setSyncDivider] = useState(null)
  const history = layout.view === 'history'

  const toggleLeft = useCallback(() => setLeftOpen(open => { store('litralib-shell-left', !open); return !open }), [])

  // The layout form, remembered in this browser for every project. Focus mode only stops rendering the panels, the PDF
  // and the comments; the TeX / PDF mode and the panels toggle keep their stored values, so leaving it restores them.
  const [storedForm, setStoredForm] = useState(() => readLayout(browserStorage()))
  const changeForm = useCallback(change => setStoredForm(current => {
    const next = changeLayoutForm(current, change)
    if (next !== current) writeLayout(browserStorage(), next)
    return next
  }), [])
  const exitFocus = useCallback(() => changeForm({ focus: false }), [changeForm])
  const form = narrow ? DEFAULT_LAYOUT : storedForm
  const focus = form.focus, right = form.column === 'right', pdfFirst = form.order === 'pdf-first', rows = form.split === 'rows'
  const groupIds = panelGroupIds(form)

  // Overleaf and Writer code still ask the rail for a panel (map hand-off, "ui:select-rail-tab"): show it here. Only a
  // change of the rail's choice counts; its value at load (or on leaving phone width) must not override the saved
  // arrangement or the hidden left column.
  const railSeen = useRef(null), railStarted = useRef(false)
  useEffect(() => {
    const choice = rail.isOpen ? rail.selectedTab : null, previous = railSeen.current, first = !railStarted.current
    railSeen.current = choice; railStarted.current = true
    if (first || narrow || !rail.isOpen || choice === previous) return
    // Focus mode ends too, or the panel asked for would stay hidden. The review panel (comments) sits beside the
    // text, so only focus mode ends for it.
    if (rail.selectedTab === 'review-panel') { exitFocus(); return }
    // The library tab is asked for on arrival: from a research map (Argument) or with a source to add (Sources).
    const panel = { litralib: pendingMap() ? 'argument' : 'sources', 'file-tree': 'files', 'full-project-search': 'search', chat: chat ? 'chat' : null }[rail.selectedTab]
    if (panel) { exitFocus(); setLeftOpen(true); dock.activate(panel) }
  }, [narrow, rail.isOpen, rail.selectedTab, dock.activate, chat, exitFocus])

  // Another panel asks for the Agent (Argument's "Draft from these points"): show its tab, out of focus mode.
  useEffect(() => {
    const show = event => { if (event.detail?.panel === 'agent') { exitFocus(); setLeftOpen(true); dock.activate('agent') } }
    window.addEventListener(SHOW_PANEL, show)
    return () => window.removeEventListener(SHOW_PANEL, show)
  }, [dock.activate, exitFocus])

  // Starting a comment (Add comment, Ctrl+Shift+C) opens the review panel, which focus mode hides; when that tab was
  // already open the rail's choice does not change, so the request itself ends focus mode as well.
  useEffect(() => {
    window.addEventListener('add-new-review-comment', exitFocus)
    return () => window.removeEventListener('add-new-review-comment', exitFocus)
  }, [exitFocus])

  // Phones: the Comments sheet instead of Overleaf's review panel (comments-sheet.jsx). It opens from the titlebar, a
  // PDF pin and the key bar (litralib:comments-sheet); the review tab opening (Overleaf's own add-comment path,
  // Ctrl+Shift+C, the toolbar, a margin marker) closes the rail and opens the sheet instead, with the new comment box
  // when that was add-comment, whose pending mark in the text is cleared as its own Cancel does. A sheet already open
  // stays mounted (phone.mjs sheetRequest), so what is typed in it is kept.
  const commentsOn = Boolean(features?.trackChangesVisible && !isRestrictedTokenMember)
  const mayComment = Boolean(usePermissionsContext()?.comment && commentsOn)
  useEffect(() => { allowComments(mayComment) }, [mayComment])
  const sheetData = useSheetThreads(projectId, narrow && commentsOn)
  const [sheet, setSheet] = useState(null)
  const sheetLive = useRef({})
  sheetLive.current = { narrow, commentsOn }
  const addingComment = useRef(0)
  useEffect(() => {
    const onSheet = event => {
      if (!sheetLive.current.narrow || !sheetLive.current.commentsOn) return
      setSheet(current => sheetRequest(current, event.detail, Date.now()))
    }
    const onAdd = () => { addingComment.current = Date.now() }
    window.addEventListener('litralib:comments-sheet', onSheet); window.addEventListener('add-new-review-comment', onAdd)
    return () => { window.removeEventListener('litralib:comments-sheet', onSheet); window.removeEventListener('add-new-review-comment', onAdd) }
  }, [])
  useEffect(() => { if (!narrow) setSheet(null) }, [narrow])
  useEffect(() => {
    if (!narrow || !rail.isOpen || rail.selectedTab !== 'review-panel') return
    rail.setIsOpen(false)
    if (!commentsOn) return
    const compose = Date.now() - addingComment.current < 2000
    if (compose) requestAnimationFrame(() => sheetData.bridge?.clearPendingComment?.())
    setSheet(current => sheetRequest(current, { compose }, Date.now()))
  }, [narrow, rail.isOpen, rail.selectedTab, commentsOn])
  const closeSheet = useCallback(() => setSheet(null), [])

  // Phones: which single card shows (the Writer view bar sets rail and view).
  // The review panel lives beside the text, so an open review tab keeps the editor showing.
  const railPane = { litralib: 'papers', agent: 'agent', 'file-tree': 'project', 'full-project-search': 'project' }[rail.selectedTab]
  const pane = history ? 'history' : rail.isOpen && railPane ? railPane : layout.view === 'pdf' ? 'pdf' : 'editor'
  const pdfShown = narrow ? pane === 'pdf' : !focus && (layout.pdfLayout === 'sideBySide' || layout.view === 'pdf')
  const editorHidden = narrow ? pane !== 'editor' : !focus && layout.view === 'pdf' && layout.pdfLayout !== 'sideBySide'
  const sideShown = narrow || (leftOpen && !focus)

  const rightTabs = [{ key: 'pdf', label: 'Preview', icon: 'picture_as_pdf' }]

  const left = <SidebarDock dock={dock} narrow={narrow} pane={pane} commentsVisible={commentsOn} />

  // Panels keep their ids (sizes, tests, the phone layout); their order props follow the form, and the elements are keyed so
  // React moves them rather than remounting the editor or the PDF. The order values also change with the direction
  // (1-2 side by side, 3-4 stacked) so the group re-registers its panels and loads the sizes saved for that form.
  const editorOrder = (rows ? 2 : 0) + (pdfFirst ? 2 : 1), pdfOrder = (rows ? 2 : 0) + (pdfFirst ? 1 : 2)
  const editorPanel = (
    <Panel key="editor" id="litralib-shell-editor" order={editorOrder} defaultSize={55} minSize={25} className={classNames('lt-slot', away(editorHidden))}>
      <section className="lt-card lt-editor-card" aria-label="Editor" data-editor-theme={editorTheme}>
        <div className="lt-editor-chip"><BuildChip onShowErrors={exitFocus} narrow={narrow} /></div>
        <div className="lt-card-body"><EditorPanel /></div>
        {narrow && <PhoneBack />}
        <StatusBar />
      </section>
    </Panel>
  )
  const pdfPanel = (
    <Panel key="pdf" id="litralib-shell-right" order={pdfOrder} defaultSize={45} minSize={20} className={classNames('lt-slot', away(!pdfShown))}>
      <Card label="Preview" tabs={rightTabs} current="pdf" onSelect={() => {}} className="lt-pdf-card" actions={<SyncButtons host={pdfHost} divider={syncDivider} pdfFirst={pdfFirst} rows={rows} />}>
        <div className="lt-tab-body" role="tabpanel" aria-labelledby="lt-tab-pdf">
          <div className="lt-pdf-host" ref={pdfHost}><PdfPreview /></div>
          <PdfCitationCard host={pdfHost} />
          <PdfComments host={pdfHost} narrow={narrow} />
          <PdfTouch host={pdfHost} narrow={narrow} />
        </div>
      </Card>
    </Panel>
  )
  const splitHandle = pdfShown && !narrow && layout.view !== 'pdf' && <Handle key="editor-pdf" direction={rows ? 'vertical' : 'horizontal'}><div className="lt-sync-divider" ref={setSyncDivider} /></Handle>
  const main = (
    <Panel key="main" id="litralib-shell-main" order={2} minSize={30} className={classNames('lt-slot', away(narrow && !['editor', 'pdf', 'history'].includes(pane)))}>
      <div className={classNames('lt-fill', { 'lt-hidden': !history })}><div className="lt-card lt-history-card"><HistoryContainer /></div></div>
      <PanelGroup direction={rows ? 'vertical' : 'horizontal'} autoSaveId={groupIds.editorPdf} className={classNames('lt-columns', { 'lt-hidden': history })}>
        {pdfFirst ? [pdfPanel, splitHandle, editorPanel] : [editorPanel, splitHandle, pdfPanel]}
      </PanelGroup>
    </Panel>
  )
  // The panels column: first, or (on the right) after the main area and any panels other modules add (order i + 3).
  const side = sideShown && [
    <Panel key="side" id="litralib-shell-left" order={right ? panels.length + 3 : 1} defaultSize={22} minSize={14} maxSize={40}
      className={classNames('lt-slot', { 'lt-hidden': narrow && !['project', 'agent', 'papers'].includes(pane) })}>
      {left}
    </Panel>,
    !narrow && <Handle key="side-handle" />,
  ]
  const extra = panels.map(({ import: { default: Component }, path }, i) => <Component key={path} order={i + 3} />)
  const columns = right ? [main, ...extra, ...(side ? [...side].reverse() : [])] : [...(side || []), main, ...extra]

  return (
    <div ref={windowRef} className={classNames('lt-window', { 'lt-narrow': narrow, 'lt-typing': typing, 'lt-history': history, 'lt-focus': focus })} data-litralib-shell="lattice" data-layout={layoutKey(form)}>
      <Titlebar commentCount={sheetData.items?.length ?? 0} leftOpen={leftOpen} onToggleLeft={toggleLeft} narrow={narrow} form={storedForm} onForm={changeForm}
        onSearch={() => { exitFocus(); setLeftOpen(true); dock.activate(hasFullProjectSearch ? 'search' : 'files') }} />
      <EditingPausedBanner />
      <div className="lt-body">
        <PanelGroup direction="horizontal" autoSaveId={groupIds.columns} className="lt-columns">
          {columns}
        </PanelGroup>
      </div>
      {narrow && sheet && <CommentsSheet key={sheet.key} open compose={sheet.compose} focusThreads={sheet.threads} onClose={closeSheet}
        bridge={sheetData.bridge} items={sheetData.items} host={pdfHost} projectId={projectId} />}
      {narrow && <div className="lt-key-bar-host" />}
      <RailModals />
      {modals.map(({ import: { default: Component }, path }) => <Component key={path} />)}
    </div>
  )
}
