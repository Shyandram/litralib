// SPDX-License-Identifier: AGPL-3.0-only
// Review, the place for "is it ready": the checks in one list. Each row opens the tool it names (the same dialogs the
// editor toolbar opened); the state beside it is only what this browser already knows (review-rows.mjs).
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { useLayoutContext } from '@/shared/context/layout-context'
import { useRailContext } from '@/features/ide-react/context/rail-context'
import { sourceBridge } from './source-registry'
import { pdfCommentBridge, watchPdfComments } from './pdf-comment-registry.mjs'
import { showPhonePane } from './phone-pane.mjs'
import { reviewRows, reviewResults } from './review-rows.mjs'
import './library-panel.scss'

const openThreads = bridge => {
  const threads = bridge?.threads()
  return threads ? Object.values(threads).filter(thread => thread && !thread.resolved && thread.messages?.length).length : null
}

export default function ReviewPanel({ narrow = false, commentsVisible = false, children = null }) {
  const { projectId } = useProjectContext()
  const { logEntries, pdfUrl, error: compileError, setShowLogs } = useDetachCompileContext()
  const { view, pdfLayout, changeLayout } = useLayoutContext(), rail = useRailContext()
  const results = reviewResults(projectId)
  const known = useSyncExternalStore(results.subscribe, results.get)
  // The editor bridge registers after the page's first render; look until it is there.
  const [bridge, setBridge] = useState(() => Boolean(sourceBridge(projectId)))
  useEffect(() => {
    const check = () => setBridge(Boolean(sourceBridge(projectId)))
    check()
    const timer = setInterval(check, 400)
    return () => clearInterval(timer)
  }, [projectId])
  const [comments, setComments] = useState(null)
  useEffect(() => {
    let stop = null
    const attach = () => {
      stop?.()
      const live = pdfCommentBridge(projectId)
      setComments(openThreads(live))
      stop = live?.subscribe(() => setComments(openThreads(live))) || null
    }
    attach()
    const unwatch = watchPdfComments(projectId, attach)
    return () => { unwatch(); stop?.() }
  }, [projectId])
  const warnings = logEntries ? logEntries.warnings?.length || 0 : null
  const rows = reviewRows({ bridge, comments, commentsVisible, warnings, errors: logEntries?.errors?.length || 0, failed: Boolean(compileError), reading: Boolean(pdfUrl && !logEntries), results: known })
  const open = {
    checklist: () => sourceBridge(projectId)?.openChecklist(),
    bibliography: () => sourceBridge(projectId)?.openReview(),
    outline: () => sourceBridge(projectId)?.openOutline(),
    // Phones read comments in Writer's sheet; on a computer the comments margin opens (and stays open if it already is).
    comments: () => {
      if (narrow) window.dispatchEvent(new CustomEvent('litralib:comments-sheet', { detail: {} }))
      else if (!(rail.isOpen && rail.selectedTab === 'review-panel')) window.dispatchEvent(new CustomEvent('ui.toggle-review-panel'))
    },
    warnings: () => {
      if (narrow) showPhonePane('pdf')
      else if (pdfLayout !== 'sideBySide' && view !== 'pdf') changeLayout('sideBySide', 'editor')
      setShowLogs?.(true)
    },
  }
  return <section className="litralib-panel litralib-place litralib-review" aria-label="Review checks">
    <p className="litralib-hint">The checks to run before you send the paper. Nothing here runs until you ask.</p>
    <ul className="litralib-review-rows">{rows.map(row => <li key={row.key} data-review={row.key}>
      <div><strong>{row.title}</strong>{row.state && <span className="litralib-review-state">{row.state}</span>}</div>
      <button type="button" disabled={row.disabled} aria-label={row.action} onClick={() => open[row.key]()}>{row.action}</button>
    </li>)}</ul>
    {children}
  </section>
}
