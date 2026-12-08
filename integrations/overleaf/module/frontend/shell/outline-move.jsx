// SPDX-License-Identifier: AGPL-3.0-only
// Move sections from the Outline (writer-feel Release 7). Overleaf's outline rows carry data-line (prepare.mjs); for
// people who can edit, a heading row can be dragged onto another (the section goes before it) or below the last row
// (to the end); Alt+ArrowUp / Alt+ArrowDown on a focused heading, or Move up / Move down from its right-click menu,
// move it past its neighbour. The editor does the move (move-section-extension.ts) and answers with a short message
// shown under the Outline. Read-only people get none of this. Each request names the heading's title (the editor
// refuses if the Outline is a moment behind the text); after a keyboard or menu move, focus follows the moved heading to
// its new row, so pressing again moves the same section further.
import { useEffect, useRef, useState } from 'react'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'

const ROW = '.outline-item[data-line] > .outline-item-row'
const lineOf = element => Number(element?.closest('.outline-item[data-line]')?.dataset.line) || null
const titleOf = element => element?.closest('.outline-item[data-line]')?.getAttribute('aria-label') ?? undefined
const ask = detail => window.dispatchEvent(new CustomEvent('litralib:move-section', { detail }))

export default function OutlineMove({ children }) {
  const host = useRef(null), { write } = usePermissionsContext()
  const [message, setMessage] = useState('')
  const [menu, setMenu] = useState(null)

  // Set when a keyboard or menu move is asked: focus then follows the heading to its new row.
  const follow = useRef(false)
  useEffect(() => {
    let stop = null
    const onResult = event => {
      const { message, moved, line, title } = event.detail || {}
      setMessage(message || '')
      const root = host.current
      if (!follow.current || !moved || !line || !root) { follow.current = false; return }
      follow.current = false
      stop?.()
      // The Outline re-renders a moment after the text: wait (up to 3s) for the row that shows this heading on its line.
      const find = () => [...root.querySelectorAll(`.outline-item[data-line="${line}"]`)].find(item => title == null || item.getAttribute('aria-label') === title)
      const land = () => { const item = find(); if (!item) return false; item.querySelector(':scope > .outline-item-row .outline-item-link')?.focus(); return true }
      if (land()) return
      const observer = new MutationObserver(() => { if (land()) stop() })
      const timer = window.setTimeout(() => stop(), 3000)
      stop = () => { observer.disconnect(); window.clearTimeout(timer); stop = null }
      observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-line', 'aria-label'] })
    }
    window.addEventListener('litralib:move-section-result', onResult)
    return () => { stop?.(); window.removeEventListener('litralib:move-section-result', onResult) }
  }, [])

  useEffect(() => {
    const root = host.current
    if (!root || !write) return
    // Overleaf re-renders the rows as the text changes: keep every heading row draggable.
    const mark = () => { for (const row of root.querySelectorAll(ROW)) if (row.getAttribute('draggable') !== 'true') row.setAttribute('draggable', 'true') }
    mark()
    const observer = new MutationObserver(mark)
    observer.observe(root, { childList: true, subtree: true })
    let dragging = null
    const clear = () => { for (const row of root.querySelectorAll('.lt-outline-drop')) row.classList.remove('lt-outline-drop'); root.classList.remove('lt-outline-drop-end') }
    const onDragStart = event => {
      const row = event.target.closest?.(ROW)
      if (!row) return
      dragging = { line: lineOf(row), title: titleOf(row) }
      event.dataTransfer.setData('application/x-litralib-section', String(dragging.line))
      event.dataTransfer.effectAllowed = 'move'
    }
    const onDragOver = event => {
      if (!dragging) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      clear()
      const row = event.target.closest?.(ROW)
      if (row) row.classList.add('lt-outline-drop')
      else root.classList.add('lt-outline-drop-end')
    }
    const onDrop = event => {
      if (!dragging) return
      event.preventDefault()
      const row = event.target.closest?.(ROW)
      const beforeLine = row ? lineOf(row) : null
      if (beforeLine !== dragging.line) ask({ fromLine: dragging.line, title: dragging.title, beforeLine })
      dragging = null; clear()
    }
    const onDragEnd = () => { dragging = null; clear() }
    const onKey = event => {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
      const fromLine = lineOf(event.target)
      if (!fromLine || !event.target.closest('.outline-item-link')) return
      event.preventDefault(); event.stopPropagation()
      // A held key would race the Outline's refresh: one move per press.
      if (event.repeat) return
      follow.current = true
      ask({ fromLine, title: titleOf(event.target), direction: event.key === 'ArrowUp' ? -1 : 1 })
    }
    const onContext = event => {
      const fromLine = lineOf(event.target)
      if (!fromLine) return
      event.preventDefault()
      const box = root.getBoundingClientRect()
      setMenu({ fromLine, title: titleOf(event.target), x: event.clientX - box.left, y: event.clientY - box.top, anchor: event.target.closest('.outline-item-link') })
    }
    root.addEventListener('dragstart', onDragStart)
    root.addEventListener('dragover', onDragOver)
    root.addEventListener('dragleave', clear)
    root.addEventListener('drop', onDrop)
    root.addEventListener('dragend', onDragEnd)
    root.addEventListener('keydown', onKey, true)
    root.addEventListener('contextmenu', onContext)
    return () => {
      observer.disconnect()
      for (const row of root.querySelectorAll(ROW)) row.removeAttribute('draggable')
      root.removeEventListener('dragstart', onDragStart)
      root.removeEventListener('dragover', onDragOver)
      root.removeEventListener('dragleave', clear)
      root.removeEventListener('drop', onDrop)
      root.removeEventListener('dragend', onDragEnd)
      root.removeEventListener('keydown', onKey, true)
      root.removeEventListener('contextmenu', onContext)
    }
  }, [write])

  // The row menu: Move up / Move down; arrows move between them, Escape or a click elsewhere closes.
  const list = useRef(null)
  useEffect(() => {
    if (!menu) return
    list.current?.querySelector('button')?.focus()
    const outside = event => { if (!list.current?.contains(event.target)) setMenu(null) }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [menu])
  const choose = direction => { const { fromLine, title, anchor } = menu; setMenu(null); anchor?.focus(); follow.current = true; ask({ fromLine, title, direction }) }
  const onMenuKey = event => {
    const items = [...(list.current?.querySelectorAll('button') || [])], at = items.indexOf(document.activeElement)
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); menu?.anchor?.focus(); setMenu(null) }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus() }
  }

  return (
    <div className="lt-outline-move" ref={host}>
      {children}
      {write && menu && (
        <div className="lt-menu lt-outline-menu" role="menu" aria-label="Move section" ref={list} style={{ left: menu.x, top: menu.y }} onKeyDown={onMenuKey}>
          <button type="button" role="menuitem" className="lt-menu-item" onClick={() => choose(-1)}><span>Move up</span></button>
          <button type="button" role="menuitem" className="lt-menu-item" onClick={() => choose(1)}><span>Move down</span></button>
        </div>
      )}
      <p className="lt-outline-status" role="status">{write ? message : ''}</p>
    </div>
  )
}
