// SPDX-License-Identifier: AGPL-3.0-only
// The left column: Files, Outline, Search, Agent, Chat and the paper's places (Sources, Argument, Review), arranged in cards the author can rearrange.
// Drag a tab onto another card's tab strip to join it, or onto a card's upper or lower part to make a new card there
// (Alt+Up / Alt+Down on a focused tab does the same from the keyboard); while a tab is dragged, a box at the bottom of
// the column makes it a new card there. The arrangement is remembered in this browser.
// Each panel renders once into its own element, which moves between cards, so moving a panel never resets it (the
// library connection, an agent thread, the file tree's open folders).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import classNames from 'classnames'
import { FileTree } from '@/features/ide-react/components/file-tree'
import { OutlineContainer } from '@/features/outline/components/outline-container'
import { useOutlineContext } from '@/features/ide-react/context/outline-context'
import { useFileTreeOpenContext } from '@/features/ide-react/context/file-tree-open-context'
import { FullProjectSearchPanel, hasFullProjectSearch } from '@/features/ide-react/components/rail/full-project-search-panel'
import SourcesPanel from '../sources-panel'
import ArgumentPanel from '../argument-panel'
import ReviewPanel from '../review-panel'
import { WELCOME_EVENT } from '../welcome.mjs'
import { SHOW_PLACE } from '../library-session.mjs'
import { pendingMap } from '../map-handoff.mjs'
import { showPhonePane } from '../phone-pane.mjs'
import { landsInWrite } from './phone.mjs'
import ChatPane from '@/features/chat/components/chat-pane'
import AgentPanel from './agent-panel'
import OutlineMove from './outline-move'
import Icon from './icon'
import { Card } from './card'
import useLibraryHome from './library-home'
import { DOCK_PANELS, PLACES, MAX_GROUPS, migrateDock, defaultDock, normalizeDock, moveDockPanel, stepDockPanel, activateDockPanel, sameDock } from './dock-layout.mjs'

// v3: Papers became three places (Sources, Argument, Review). An arrangement saved as v2 is carried over once.
const STORE = 'litralib-shell-dock-v3', STORE_V2 = 'litralib-shell-dock-v2', MIME = 'application/x-litralib-panel'
const PANELS = {
  files: { label: 'Files', title: 'Files in this paper', icon: 'account_tree' },
  outline: { label: 'Outline', title: 'Document outline', icon: 'list' },
  search: { label: 'Search this paper', icon: 'search', iconOnly: true },
  agent: { label: 'Agent', title: 'Writing agent', icon: 'smart_toy' },
  chat: { label: 'Chat', title: 'Chat with collaborators', icon: 'forum' },
  sources: { label: 'Sources', title: 'Sources: what you have read', icon: 'library_books' },
  argument: { label: 'Argument', title: 'Argument: what you think', icon: 'argument' },
  review: { label: 'Review', title: 'Review: is it ready', icon: 'fact_check' },
}
const SIZES = { project: 55, papers: 45 }
// Search needs Overleaf's full-project search; Chat needs the chat capability and is not for token-link users.
const panelsFor = chat => DOCK_PANELS.filter(key => (key !== 'search' || hasFullProjectSearch) && (key !== 'chat' || chat))

function readStored(available) {
  try {
    const value = localStorage.getItem(STORE)
    if (value) return normalizeDock(JSON.parse(value), available)
    const old = localStorage.getItem(STORE_V2)
    if (!old) return null
    const carried = normalizeDock(migrateDock(JSON.parse(old)), available)
    try { localStorage.setItem(STORE, JSON.stringify(carried)); localStorage.removeItem(STORE_V2) } catch {}
    return carried
  } catch { return null }
}

// The layout and the operations the shell needs (open a panel from the rail or the titlebar search).
export function useDock(chat) {
  const available = useMemo(() => panelsFor(chat), [chat])
  // Arriving from a research map shows Argument, whatever the arrangement last showed.
  const [groups, setGroups] = useState(() => { const start = readStored(available) || defaultDock(available); return pendingMap() ? activateDockPanel(start, 'argument') : start })
  // Chat can become available after load (capabilities); keep the layout valid for what is available now.
  useEffect(() => setGroups(current => { const next = normalizeDock(current, available); return sameDock(next, current) ? current : next }), [available])
  useEffect(() => {
    try { if (sameDock(groups, defaultDock(available))) localStorage.removeItem(STORE); else localStorage.setItem(STORE, JSON.stringify(groups)) } catch {}
  }, [groups, available])
  const activate = useCallback(key => setGroups(current => activateDockPanel(current, key)), [])
  const move = useCallback((key, target, zone, before) => setGroups(current => moveDockPanel(current, key, target, zone, before)), [])
  const step = useCallback((key, direction) => setGroups(current => stepDockPanel(current, key, direction)), [])
  const reset = useCallback(() => setGroups(defaultDock(available)), [available])
  return { groups, available, activate, move, step, reset, isDefault: sameDock(groups, defaultDock(available)) }
}

// The file tree and outline keep Overleaf's own headers hidden here (the tab names them), so keep them expanded.
function FilesPanel() {
  const { fileTreeExpanded, expandFileTree } = useFileTreeOpenContext()
  useEffect(() => { if (!fileTreeExpanded) expandFileTree() }, [fileTreeExpanded, expandFileTree])
  return <FileTree />
}
function OutlinePanel() {
  const { outlineExpanded, expandOutline } = useOutlineContext()
  useEffect(() => { if (!outlineExpanded) expandOutline() }, [outlineExpanded, expandOutline])
  return <OutlineMove><OutlineContainer /></OutlineMove>
}

function Handle() {
  return <PanelResizeHandle className="lt-resize lt-resize-vertical" hitAreaMargins={{ coarse: 8, fine: 4 }} />
}

export default function SidebarDock({ dock, narrow, pane, commentsVisible = false }) {
  const home = useLibraryHome()
  const [narrowTab, setNarrowTab] = useState('files')
  // Phones: which of the paper's places the Paper card shows. Arriving from a research map starts on Argument.
  const [narrowPlace, setNarrowPlace] = useState(() => (pendingMap() ? 'argument' : 'sources'))
  const [drag, setDrag] = useState(null), [over, setOver] = useState(null)
  const [searched, setSearched] = useState(false)
  const bodies = useRef({})
  const hosts = useMemo(() => Object.fromEntries(DOCK_PANELS.map(key => {
    const element = document.createElement('div')
    element.className = 'lt-tab-body lt-dock-panel lt-hidden'
    element.dataset.dockPanel = key
    element.setAttribute('role', 'tabpanel'); element.setAttribute('aria-labelledby', 'lt-tab-' + key)
    return [key, element]
  })), [])

  // Phones show one card, chosen by the Writer view bar: the paper's places, or the other panels with Agent selected
  // for "Agent".
  const groups = narrow
    ? (pane === 'papers'
        ? [{ id: 'papers', tabs: PLACES, active: narrowPlace }]
        : [{ id: 'project', tabs: dock.available.filter(key => !PLACES.includes(key)), active: pane === 'agent' ? 'agent' : narrowTab }])
    : dock.groups
  // A place asked for by name (Argument's "Show Sources", the welcome): show it wherever it is.
  useEffect(() => {
    const show = event => { const place = event.detail?.place; if (PLACES.includes(place)) { setNarrowPlace(place); dock.activate(place) } }
    window.addEventListener(SHOW_PLACE, show)
    return () => window.removeEventListener(SHOW_PLACE, show)
  }, [dock.activate])
  const visible = key => groups.some(group => group.active === key)
  // Phones: a section, file or search result tapped in Files opens there, so Write is shown. The file tree stops its
  // clicks, so the window listens in the capture phase; the switch waits a turn, until Overleaf has acted on the tap.
  useEffect(() => {
    if (!narrow) return
    const onClick = event => {
      const target = event.target instanceof Element ? event.target : null
      if (!target?.closest('.lt-project-card') || !landsInWrite(target)) return
      setTimeout(() => showPhonePane('editor'), 0)
    }
    window.addEventListener('click', onClick, true)
    return () => window.removeEventListener('click', onClick, true)
  }, [narrow])
  useEffect(() => { if (visible('search')) setSearched(true) })

  // Put each panel's element into its card's body; only the selected tab shows. A tab moved from the keyboard keeps focus.
  const refocus = useRef(null)
  useLayoutEffect(() => {
    if (refocus.current) { document.getElementById('lt-tab-' + refocus.current)?.focus(); refocus.current = null }
    const placed = new Set()
    for (const group of groups) {
      const body = bodies.current[group.id]
      if (!body) continue
      for (const key of group.tabs) {
        const host = hosts[key]
        if (host.parentNode !== body) body.appendChild(host)
        host.classList.toggle('lt-hidden', key !== group.active)
        placed.add(key)
      }
    }
    for (const key of DOCK_PANELS) if (!placed.has(key)) hosts[key].remove()
  })

  const select = (group, key) => (!narrow ? dock.activate(key) : PLACES.includes(key) ? setNarrowPlace(key) : setNarrowTab(key))
  // Drops are handled with native listeners on the column: panel contents are React portals, so React's own drag events
  // from inside a card's body would bubble through the portal's owner, not the card.
  const column = useRef(null), state = useRef({})
  state.current = { drag, over, groups, move: dock.move, narrow }
  useEffect(() => {
    const root = column.current
    if (!root) return
    const zoneAt = (event, card) => {
      if (card.classList.contains('lt-dock-new')) { const last = state.current.groups.at(-1); return last ? { group: last.id, zone: 'below', before: null, fresh: true } : null }
      const group = state.current.groups.find(item => item.id === card.dataset.dockGroup)
      if (!group) return null
      const box = card.getBoundingClientRect(), strip = card.querySelector('.lt-card-strip').getBoundingClientRect()
      if (event.clientY <= strip.bottom) {
        const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null
        const before = tab ? tab.id.replace(/^lt-tab-/, '') : null
        return { group: group.id, zone: 'tab', before: before && group.tabs.includes(before) ? before : null }
      }
      const share = (event.clientY - strip.bottom) / Math.max(1, box.bottom - strip.bottom)
      return { group: group.id, zone: share < 0.35 ? 'above' : share > 0.65 ? 'below' : 'tab', before: null }
    }
    const cardOf = event => (event.target instanceof Element ? event.target.closest('.lt-dock-card[data-dock-group], .lt-dock-new') : null)
    const ours = event => !state.current.narrow && (state.current.drag || event.dataTransfer?.types.includes(MIME))
    // Over the file tree, Overleaf's own drag-and-drop (react-dnd) marks drags it does not know as "no drop" after this
    // listener runs; a panel drag stops here so it reaches neither the tree nor that handler.
    const onOver = event => {
      const card = cardOf(event)
      if (!card || !ours(event)) return
      event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'
      const next = zoneAt(event, card), over = state.current.over
      if (next && (!over || over.group !== next.group || over.zone !== next.zone || over.before !== next.before || over.fresh !== next.fresh)) setOver(next)
    }
    const onLeave = event => { if (!root.contains(event.relatedTarget)) setOver(null) }
    const onDrop = event => {
      const card = cardOf(event)
      if (!card || !ours(event)) return
      const key = event.dataTransfer.getData(MIME) || state.current.drag, target = zoneAt(event, card)
      event.preventDefault(); event.stopPropagation()
      if (key && target) state.current.move(key, target.group, target.zone, target.before)
      setDrag(null); setOver(null)
    }
    const onEnter = event => { if (cardOf(event) && ours(event)) { event.preventDefault(); event.stopPropagation() } }
    root.addEventListener('dragenter', onEnter, true); root.addEventListener('dragover', onOver, true); root.addEventListener('dragleave', onLeave, true); root.addEventListener('drop', onDrop, true)
    return () => { root.removeEventListener('dragenter', onEnter, true); root.removeEventListener('dragover', onOver, true); root.removeEventListener('dragleave', onLeave, true); root.removeEventListener('drop', onDrop, true) }
  }, [])
  const dropProps = group => (narrow ? {} : { 'data-dock-group': group.id, 'data-drop': over?.group === group.id && !over.fresh ? over.zone : undefined })
  // The panel being dragged can become a card of its own here unless it already is the last card, alone.
  const last = groups.at(-1)
  const showNew = !narrow && drag && !(last?.tabs.length === 1 && last.tabs[0] === drag) && !(groups.length >= MAX_GROUPS && !groups.some(group => group.tabs.length === 1 && group.tabs[0] === drag))
  const tabProps = tab => (narrow ? {} : {
    draggable: true,
    'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    title: (PANELS[tab.key].title || PANELS[tab.key].label) + ' (drag to move; Alt+↑/↓)',
    className: classNames('lt-tab', { 'lt-tab-icon': tab.iconOnly, 'lt-tab-dragging': drag === tab.key }),
    onDragStart: event => { event.dataTransfer.setData(MIME, tab.key); event.dataTransfer.effectAllowed = 'move'; setDrag(tab.key) },
    onDragEnd: () => { setDrag(null); setOver(null) },
    onKeyDown: event => {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
      event.preventDefault(); refocus.current = tab.key; dock.step(tab.key, event.key === 'ArrowUp' ? -1 : 1)
    },
  })

  const content = {
    files: <FilesPanel />,
    outline: <OutlinePanel />,
    search: hasFullProjectSearch && searched ? <FullProjectSearchPanel /> : null,
    agent: <AgentPanel active={visible('agent')} phone={narrow} />,
    // Mounted while shown, as it was in the Preview card (Overleaf marks messages read while the chat is open).
    chat: dock.available.includes('chat') && visible('chat') ? <ChatPane /> : null,
    sources: <SourcesPanel />,
    argument: <ArgumentPanel />,
    review: <ReviewPanel narrow={narrow} commentsVisible={commentsVisible}>
      <button type="button" className="litralib-link" onClick={() => window.dispatchEvent(new CustomEvent(WELCOME_EVENT))}>How Writer works</button>
    </ReviewPanel>,
  }
  const cards = groups.map((group, index) => {
    const label = narrow ? (group.id === 'project' ? 'Files' : 'Paper') : PANELS[group.tabs[0]].label
    // A card with more than three named tabs has no room for every name: only the shown tab keeps its name, the
    // others show their icon (the name is the tooltip and the accessible name). Phones have the width for names.
    const crowded = !narrow && group.tabs.filter(key => !PANELS[key].iconOnly).length > 3
    const tabs = group.tabs.map(key => ({ key, ...PANELS[key], iconOnly: !narrow && (PANELS[key].iconOnly || (crowded && key !== group.active)) }))
    const actions = <>
      {PLACES.includes(group.active) && home && <a className="lt-icon-button" href={home} target="_blank" rel="noopener noreferrer" aria-label="Open LitraLib" title="Open LitraLib"><Icon name="library" /></a>}
      {!narrow && index === 0 && !dock.isDefault && <button type="button" className="lt-icon-button" aria-label="Reset panel layout" title="Reset panel layout" onClick={dock.reset}><Icon name="undo" /></button>}
    </>
    return (
      <Panel key={group.id} id={narrow ? 'litralib-shell-' + group.id : 'litralib-dock-' + group.id} order={index + 1}
        defaultSize={narrow ? 100 : SIZES[group.id] ?? 25} minSize={narrow ? 100 : 8} className="lt-slot">
        <Card label={label} tabs={tabs} current={group.active} onSelect={key => select(group, key)}
          className={classNames('lt-dock-card', { 'lt-project-card': group.tabs.includes('files'), 'lt-papers-card': PLACES.includes(group.active), 'lt-dock-dragging': drag })}
          actions={actions} tabProps={tabProps} sectionProps={dropProps(group)}
          bodyRef={element => { if (element) bodies.current[group.id] = element; else delete bodies.current[group.id] }} />
      </Panel>
    )
  })

  return <>
    <div className="lt-fill" ref={column}>
    <PanelGroup direction="vertical" autoSaveId={narrow ? undefined : 'litralib-shell-dock-2'} className="lt-column">
      {cards.flatMap((card, index) => (index && !narrow ? [<Handle key={'handle-' + groups[index].id} />, card] : [card]))}
    </PanelGroup>
    {showNew && <div className={classNames('lt-dock-new', { 'lt-dock-new-over': over?.fresh })} aria-hidden="true"><Icon name="plus" size={16} />Drop here for a new panel</div>}
    </div>
    {DOCK_PANELS.map(key => createPortal(content[key], hosts[key], key))}
  </>
}
