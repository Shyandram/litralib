// SPDX-License-Identifier: AGPL-3.0-only
// The titlebar's More ▾ (fewest buttons): History, Git (when on), Layout… and Settings, one level, at most five. Layout…
// shows the Layout choices (layout-menu.jsx) in place of More, anchored at the same button, rather than nesting them.
// A menu button: Enter, Space or Arrow Down open it; the arrows, Home and End move (wrapping); Enter or Space choose;
// Escape closes and returns to the button; Tab or a click elsewhere closes.
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Icon from './icon'
import { LayoutItems } from './layout-menu'

export default function MoreMenu({ items, layout, onLayout }) {
  // false, 'more' or 'layout'
  const [open, setOpen] = useState(false)
  const button = useRef(null), menu = useRef(null), id = useId()
  const entries = () => [...(menu.current?.querySelectorAll('[role^="menuitem"]:not([aria-disabled="true"])') || [])]
  const close = useCallback(refocus => { setOpen(false); if (refocus) button.current?.focus() }, [])

  useEffect(() => {
    if (!open) return
    entries()[0]?.focus()
    const outside = event => { if (!menu.current?.contains(event.target) && !button.current?.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])

  const onKeyDown = event => {
    const list = entries(), at = list.indexOf(document.activeElement)
    const move = to => { event.preventDefault(); list[(to + list.length) % list.length]?.focus() }
    if (event.key === 'ArrowDown') move(at + 1)
    else if (event.key === 'ArrowUp') move(at < 0 ? -1 : at - 1)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(-1)
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true) }
    else if (event.key === 'Tab') close(false)
  }
  const onButtonKey = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen('more') }
  }
  // The window narrowed to a phone (no Layout there) while Layout was open: close it.
  useEffect(() => { if (!layout && open === 'layout') setOpen(false) }, [layout, open])
  const all = [...items.filter(Boolean)]
  if (layout) all.splice(Math.max(all.length - 1, 0), 0, { label: 'Layout…', icon: 'columns', onChoose: () => setOpen('layout'), stay: true })

  return (
    <div className="lt-layout lt-more">
      <button type="button" ref={button} className="lt-layout-button" title="More" aria-haspopup="menu" aria-expanded={!!open}
        aria-controls={open ? id : undefined} onClick={() => setOpen(value => (value ? false : 'more'))} onKeyDown={onButtonKey}>
        <span>More</span><Icon name="caret" className="lt-layout-caret" />
      </button>
      {open === 'more' && (
        <div className="lt-menu" role="menu" id={id} aria-label="More" ref={menu} onKeyDown={onKeyDown}>
          {all.map(item => (
            <button key={item.label} type="button" role="menuitem" tabIndex={-1} className="lt-menu-item" aria-disabled={item.disabled || undefined}
              onClick={() => { if (item.disabled) return; if (item.stay) item.onChoose(); else { close(true); item.onChoose() } }}>
              <span className="lt-menu-mark">{item.icon ? <Icon name={item.icon} /> : null}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
      {open === 'layout' && layout && (
        <div className="lt-menu" role="menu" id={id} aria-label="Layout" ref={menu} onKeyDown={onKeyDown}>
          <LayoutItems layout={layout} id={id} choose={change => { onLayout(change); close(true) }} />
        </div>
      )}
    </div>
  )
}
