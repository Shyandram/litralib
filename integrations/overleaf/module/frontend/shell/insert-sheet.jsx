// SPDX-License-Identifier: AGPL-3.0-only
// Phones (Release 5): the Insert sheet the key bar's "+" opens, just above the keyboard. Two tabs: Insert (the slash
// menu's commands, slash-commands.mjs) and Format (the selection bar's, selection-bar.ts), in 44px rows. A choice
// types at the cursor and closes the sheet; Escape or a tap outside closes it. A tap never takes focus from the
// editor, so the keyboard stays up. Labels are text, never HTML.
import { useEffect, useRef, useState } from 'react'
import { EditorSelection } from '@codemirror/state'
import { startCompletion } from '@codemirror/autocomplete'
import { SLASH_COMMANDS, slashTemplate } from '../slash-commands.mjs'
import { FORMATS } from '../selection-bar'

const keep = event => event.preventDefault()
const INSERTS = SLASH_COMMANDS.filter(command => slashTemplate(command.id))

function insert(view, id) {
  const template = slashTemplate(id), { from, to } = view.state.selection.main
  view.dispatch({ changes: { from, to, insert: template.text }, selection: EditorSelection.cursor(from + template.cursor), userEvent: 'input.insert', scrollIntoView: true })
  if (id === 'cite') startCompletion(view)
}

export default function InsertSheet({ view, onClose }) {
  const [tab, setTab] = useState('insert'), ref = useRef(null)
  useEffect(() => {
    const outside = event => { if (!ref.current?.contains(event.target) && !event.target.closest?.('[aria-label="Insert"].lt-key')) onClose() }
    const escape = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() } }
    document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escape, true)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true) }
  }, [onClose])
  const choose = run => { run(); onClose(); view.focus() }
  const rows = tab === 'insert'
    ? INSERTS.map(command => [command.title, () => insert(view, command.id)])
    : FORMATS.map(action => [action.label, () => action.run(view)])
  const tabButton = (id, label) => (
    <button type="button" role="tab" aria-selected={tab === id} className={'lt-insert-tab' + (tab === id ? ' lt-insert-tab-on' : '')}
      onPointerDown={keep} onMouseDown={keep} onClick={() => setTab(id)}>{label}</button>
  )
  return (
    <div className="lt-insert-sheet" role="dialog" aria-label="Insert" ref={ref} onPointerDown={keep} onMouseDown={keep}>
      <div className="lt-insert-tabs" role="tablist">{tabButton('insert', 'Insert')}{tabButton('format', 'Format')}</div>
      <div className="lt-insert-rows" role="tabpanel">
        {rows.map(([label, run]) => (
          <button key={label} type="button" className="lt-insert-row" onPointerDown={keep} onMouseDown={keep} onClick={() => choose(run)}>{label}</button>
        ))}
      </div>
    </div>
  )
}
