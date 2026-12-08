// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { useLayoutContext } from '@/shared/context/layout-context'
import { useRailContext } from '@/features/ide-react/context/rail-context'
import { pendingMap } from './map-handoff.mjs'
import { litralibShellEnabled, isTextField } from './shell/lattice-shell'
import { registerPhonePane } from './phone-pane.mjs'
import './workspace-controls.scss'

// Phone destinations that are rail panels, and the rail tab each opens (Agent lives in the Lattice shell only).
const RAIL = { library: 'litralib', files: 'file-tree', agent: 'agent' }
const railPane = tab => Object.keys(RAIL).find(pane => RAIL[pane] === tab) || ''

export default function WorkspaceControls() {
  const layout = useLayoutContext(), rail = useRailContext()
  const current = useRef({ layout, rail }), desktop = useRef(null), historyExit = useRef(null)
  current.current = { layout, rail }
  const [narrow, setNarrow] = useState(false)
  // Opened from a LitraLib map: show the LitraLib panel (its Maps section picks the map up).
  useEffect(() => { if (pendingMap()) current.current.rail.openTab('litralib') }, [])
  useEffect(() => {
    const query = matchMedia('(max-width: 760px)')
    const update = () => {
      const { layout, rail } = current.current
      setNarrow(query.matches)
      if (query.matches && !desktop.current) {
        desktop.current = { layout: layout.pdfLayout, view: layout.view, rail: rail.isOpen }
        layout.changeLayout('flat', 'editor')
        rail.setIsOpen(false)
      } else if (!query.matches && desktop.current) {
        const saved = desktop.current
        desktop.current = null
        layout.changeLayout(saved.layout, saved.view || 'editor')
        rail.setIsOpen(saved.rail)
      }
    }
    update(); query.addEventListener('change', update)
    return () => { query.removeEventListener('change', update); delete document.documentElement.dataset.litralibPane }
  }, [])
  useEffect(() => {
    // Native History restores its previous rail state on exit. Apply the explicit
    // phone destination after that restoration, so Write/PDF cannot stay covered.
    if (layout.view !== 'history' && historyExit.current) {
      const pane = historyExit.current
      historyExit.current = null
      if (RAIL[pane]) rail.openTab(RAIL[pane])
      else rail.setIsOpen(false)
    }
    if (narrow) document.documentElement.dataset.litralibPane = layout.view === 'history' ? 'history' : rail.isOpen ? 'sources' : layout.view === 'pdf' ? 'pdf' : 'editor'
    else delete document.documentElement.dataset.litralibPane
  }, [narrow, rail.isOpen, layout.view])
  useEffect(() => {
    let disposed = false
    fetch('/litralib/config', { headers: { Accept: 'application/json' } })
      .then(response => response.ok ? response.json() : null)
      .then(config => { if (!disposed && config?.handoff) current.current.rail.openTab('litralib') })
      .catch(() => {})
    return () => { disposed = true }
  }, [])
  const select = pane => {
    // Leaving a pane closes the keyboard (a focused editor or field in a hidden pane would keep it up).
    const focused = document.activeElement
    if (focused instanceof HTMLElement && (focused.closest('.cm-editor') || isTextField(focused))) focused.blur()
    if (layout.view === 'history') historyExit.current = pane
    if (RAIL[pane]) {
      if (layout.view === 'history') layout.changeLayout('flat', 'editor')
      rail.openTab(RAIL[pane])
    } else {
      rail.setIsOpen(false)
      layout.changeLayout('flat', pane)
    }
  }
  const active = layout.view === 'history' ? '' : rail.isOpen ? railPane(rail.selectedTab) : layout.view === 'pdf' ? 'pdf' : 'editor'
  // The phone pane for code outside the shell (phone-pane.mjs), read through a ref so it never sees a stale render.
  const phone = useRef({ active, select })
  phone.current = { active, select }
  useEffect(() => {
    if (!narrow || !litralibShellEnabled()) return
    return registerPhonePane({ current: () => phone.current.active || null, show: pane => phone.current.select(pane) })
  }, [narrow])
  return <nav className="litralib-mobile-nav" aria-label="Writer view">
    {[['editor', 'Write'], ['pdf', 'Preview'], ['library', 'Paper'], ['files', 'Files'], ...(litralibShellEnabled() ? [['agent', 'Agent']] : [])].map(([key, label]) =>
      <button key={key} type="button" aria-pressed={active === key} onClick={() => select(key)}>{label}</button>)}
  </nav>
}
