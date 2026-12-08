// SPDX-License-Identifier: AGPL-3.0-only
// Phones: the LaTeX key bar just above the on-screen keyboard while the editor has focus: Insert, the cursor keys
// (Left / Right repeat while held; Next slot jumps past the next closing brace or $), \ { } $ _ ^ & % ~, Undo and Redo;
// with a selection also Comment and Ask (docs/superpowers/specs/2026-11-16-phone-keys-design.md). Mounted inside the source editor (source-context-bridge.jsx) and drawn into
// the window's key bar host, which the shell renders only at phone width. A press never takes focus from the editor,
// so the keyboard stays up. Labels are text, never HTML.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditorView } from '@codemirror/view'
import { undo, redo, cursorCharLeft, cursorCharRight } from '@codemirror/commands'
import { useCodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { keyChange, nextSlot } from './phone.mjs'
import { showPhonePane } from '../phone-pane.mjs'
import Icon from './icon'
import InsertSheet from './insert-sheet'

const KEYS = [['\\', 'Backslash'], ['{', 'Open brace'], ['}', 'Close brace'], ['$', 'Dollar'], ['_', 'Subscript'], ['^', 'Superscript']]
const MORE_KEYS = [['&', 'Ampersand'], ['%', 'Percent'], ['~', 'Tilde']]
const HOLD_MS = 400, REPEAT_MS = 60
const keep = event => event.preventDefault()
const findHost = () => document.querySelector('.lt-key-bar-host')

export default function KeyBar() {
  const view = useCodeMirrorViewContext()
  const permissions = usePermissionsContext()
  const repeat = useRef(null), bar = useRef(null), [more, setMore] = useState(false)
  // The right edge fades while keys lie beyond it.
  const measure = () => { const node = bar.current; setMore(Boolean(node && node.scrollLeft + node.clientWidth < node.scrollWidth - 2)) }
  const stop = () => { if (repeat.current) { clearTimeout(repeat.current.timer); clearInterval(repeat.current.timer); repeat.current = null } }
  useEffect(() => stop, [])
  const [focused, setFocused] = useState(false), [selected, setSelected] = useState(false), [host, setHost] = useState(null), [sheet, setSheet] = useState(false)
  useEffect(() => {
    if (!view) return
    const read = () => {
      setFocused(view.hasFocus)
      setSelected(!view.state.selection.main.empty)
      setHost(findHost())
    }
    const later = () => setTimeout(read, 0)
    const query = matchMedia('(max-width: 760px)')
    read()
    view.dom.addEventListener('focusin', read); view.dom.addEventListener('focusout', later)
    view.dom.addEventListener('keyup', later); view.dom.addEventListener('pointerup', later)
    document.addEventListener('selectionchange', read); query.addEventListener('change', later)
    return () => {
      view.dom.removeEventListener('focusin', read); view.dom.removeEventListener('focusout', later)
      view.dom.removeEventListener('keyup', later); view.dom.removeEventListener('pointerup', later)
      document.removeEventListener('selectionchange', read); query.removeEventListener('change', later)
    }
  }, [view])
  // The sheet closes with the keyboard, so it never comes back on its own at the next focus.
  useEffect(() => { if (!focused) setSheet(false) }, [focused])
  useEffect(() => {
    const node = bar.current
    if (!node) return
    measure()
    const observer = new ResizeObserver(measure); observer.observe(node)
    return () => observer.disconnect()
  })
  const editable = Boolean(view && view.state.facet(EditorView.editable) && !view.state.readOnly && permissions?.write)
  if (!host || !host.isConnected || !focused || !editable) return null
  const type = key => {
    const { from, to } = view.state.selection.main
    const change = keyChange(key, { from, to, doc: view.state.doc.toString() })
    if (!change) return
    view.dispatch({ ...(change.changes ? { changes: change.changes } : {}), selection: change.selection, userEvent: 'input.type', scrollIntoView: true })
  }
  // Left / Right: one step on press, then repeating while the finger stays down. A click without a pointer (a screen
  // reader, a keyboard) steps once.
  const move = command => () => command(view)
  const held = (label, glyph, step) => (
    <button key={label} type="button" className="lt-key" aria-label={label} title={label}
      onPointerDown={event => {
        event.preventDefault(); stop(); step()
        repeat.current = { timer: setTimeout(() => { if (repeat.current) repeat.current.timer = setInterval(step, REPEAT_MS) }, HOLD_MS) }
      }}
      onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onMouseDown={keep}
      onClick={event => { if (event.detail === 0) step() }}><span className="lt-key-glyph">{glyph}</span></button>
  )
  const slot = () => {
    const head = view.state.selection.main.head, to = nextSlot(view.state.doc.toString(), head)
    view.dispatch({ selection: { anchor: to, head: to }, userEvent: 'select', scrollIntoView: true })
  }
  const button = (label, content, onClick, className) => (
    <button key={label} type="button" className={'lt-key' + (className ? ' ' + className : '')} aria-label={label} title={label}
      onPointerDown={keep} onMouseDown={keep} onClick={onClick}>{content}</button>
  )
  return createPortal(<>
    {sheet && <InsertSheet view={view} onClose={() => setSheet(false)} />}
    <div className={'lt-key-bar' + (more ? ' lt-key-bar-more' : '')} role="toolbar" aria-label="LaTeX keys" ref={bar} onScroll={measure}>
      {button('Insert', <span className="lt-key-glyph">+</span>, () => setSheet(open => !open))}
      {held('Left', '\u2190', move(cursorCharLeft))}
      {held('Right', '\u2192', move(cursorCharRight))}
      {KEYS.map(([key, label]) => button(label, <span className="lt-key-glyph">{key}</span>, () => type(key)))}
      {button('Next slot', <span className="lt-key-glyph">{'\u21e5'}</span>, slot)}
      {MORE_KEYS.map(([key, label]) => button(label, <span className="lt-key-glyph">{key}</span>, () => type(key)))}
      {button('Undo', <Icon name="undo" size={18} />, () => undo(view))}
      {button('Redo', <Icon name="redo" size={18} />, () => redo(view))}
      {selected && permissions?.comment && button('Comment', 'Comment', () => window.dispatchEvent(new CustomEvent('litralib:comments-sheet', { detail: { compose: true } })), 'lt-key-word')}
      {selected && button('Ask', 'Ask', () => showPhonePane('agent'), 'lt-key-word')}
    </div>
  </>, host)
}
