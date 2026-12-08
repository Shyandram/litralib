// SPDX-License-Identifier: AGPL-3.0-only
// The slash menu (Release 5, calm editor): typing "/" at a line start or after a space opens a small list at the
// cursor; typing narrows it; Up / Down move, Enter or Tab runs, Escape closes and leaves what was typed. Running a
// command replaces "/query" with the command's text in one transaction, so one Undo puts "/query" back. Only in
// the Writer shell, only for people who can edit, never while an input method is composing or another completion
// list is open. Labels are text, never HTML. The commands and rules are slash-commands.mjs (unit-tested).
import { StateEffect, StateField, Prec, EditorSelection, type EditorState, type Transaction } from '@codemirror/state'
import { EditorView, ViewPlugin, keymap, showTooltip, type Tooltip } from '@codemirror/view'
import { completionStatus, startCompletion } from '@codemirror/autocomplete'
import getMeta from '@/utils/meta'
import { filterCommands, slashTrigger, slashContext, slashTemplate } from './slash-commands.mjs'
import { agentAccess } from './agent-requests.mjs'
import { SHOW_PANEL } from './agent-prepared.mjs'
import { showPhonePane } from './phone-pane.mjs'

// lineStart: the "/" is the first thing on its line; moved: the person used Up / Down. Enter runs a command only then,
// so Enter after "and /n" mid-sentence is still a new line (Tab runs it there).
type Open = { from: number, to: number, query: string, index: number, lineStart: boolean, moved: boolean }
const moveTo = StateEffect.define<number>()
const dismiss = StateEffect.define<number>() // the "/" position the person closed with Escape
const can = { agent: false }
const refresh = StateEffect.define<null>() // access became known: recompute the list

// The query at the cursor, or null. Cheap test first: the regex runs on the line, the document scan only when the
// line ends in a slash query.
function queryAt(state: EditorState): { from: number, to: number, query: string, lineStart: boolean } | null {
  const range = state.selection.main
  if (!range.empty || state.readOnly) return null
  const line = state.doc.lineAt(range.head), before = line.text.slice(0, range.head - line.from)
  if (!/(^|\s)\/[A-Za-z-]*$/.test(before)) return null
  const found = slashTrigger(line.text, range.head - line.from, slashContext(before, state.sliceDoc(Math.max(0, line.from - 200_000), range.head)))
  return found ? { from: line.from + found.from, to: range.head, query: found.query, lineStart: !line.text.slice(0, found.from).trim() } : null
}

// completing: the citation (or any) completion list is up, which the slash list then yields to; kept here so the
// tooltip recomputes when it opens or closes without a document change.
const field = StateField.define<{ open: Open | null, dismissed: number, completing: boolean, version: number }>({
  create: () => ({ open: null, dismissed: -1, completing: false, version: 0 }),
  update(value, tr: Transaction) {
    const completing = completionStatus(tr.state) === 'active'
    const version = value.version + (tr.effects.some(effect => effect.is(refresh)) ? 1 : 0)
    const next = (open: Open | null, dismissed: number) => open === value.open && dismissed === value.dismissed && completing === value.completing && version === value.version ? value : { open, dismissed, completing, version }
    let dismissed = tr.docChanged ? tr.changes.mapPos(value.dismissed, -1) : value.dismissed
    for (const effect of tr.effects) if (effect.is(dismiss)) return next(null, effect.value)
    let open = value.open
    for (const effect of tr.effects) if (effect.is(moveTo) && open) open = { ...open, index: effect.value, moved: true }
    if (!tr.docChanged && !tr.selection) return next(open, dismissed)
    // Opens only on typing; stays open while the person keeps typing or deleting inside the query.
    // Never opens while an input method is composing (input.type.compose).
    const typed = (tr.isUserEvent('input.type') && !tr.isUserEvent('input.type.compose')) || (open && tr.isUserEvent('delete'))
    const found = queryAt(tr.state)
    if (!found || found.from === dismissed || (!open && !typed)) return next(null, found ? dismissed : -1)
    const same = open && open.from === found.from
    return next({ ...found, index: same && open.query === found.query ? open.index : 0, moved: Boolean(same && open.moved) }, dismissed)
  },
  provide: f => showTooltip.compute([f], state => tooltip(state)),
})

function rows(state: EditorState) {
  const open = state.field(field).open
  return open ? filterCommands(open.query, { write: !state.readOnly, agent: can.agent, points: false }) : []
}

function tooltip(state: EditorState): Tooltip | null {
  const open = state.field(field).open
  if (!open || completionStatus(state) === 'active') return null
  const list = rows(state)
  if (!list.length) return null
  return {
    pos: open.from, above: false, strictSide: false,
    create: view => {
      const dom = document.createElement('div')
      dom.className = 'lt-slash-menu'
      const box = document.createElement('ul')
      box.setAttribute('role', 'listbox'); box.setAttribute('aria-label', 'Insert')
      box.id = 'lt-slash-list'
      let group = ''
      list.forEach((command, index) => {
        if (command.group !== group) {
          group = command.group
          const head = document.createElement('li'); head.className = 'lt-slash-group'; head.setAttribute('role', 'presentation'); head.textContent = group
          box.append(head)
        }
        const row = document.createElement('li')
        row.className = 'lt-slash-row' + (index === open.index ? ' lt-slash-active' : '')
        row.id = 'lt-slash-row-' + index
        row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(index === open.index))
        row.textContent = command.title
        row.addEventListener('mousedown', event => { event.preventDefault(); run(view, index) })
        box.append(row)
      })
      dom.append(box)
      return { dom }
    },
  }
}

// Runs row `index`: replaces "/query" with the command's text (one transaction, one Undo), or for the Agent row
// removes "/query", makes the current line the passage and shows the Agent.
function run(view: EditorView, index: number): boolean {
  const open = view.state.field(field).open, command = rows(view.state)[index]
  if (!open || !command) return false
  const template = slashTemplate(command.id)
  if (template) {
    view.dispatch({
      changes: { from: open.from, to: open.to, insert: template.text },
      selection: EditorSelection.cursor(open.from + template.cursor),
      userEvent: 'input.slash', scrollIntoView: true,
    })
    if (command.id === 'cite') startCompletion(view)
    return true
  }
  view.dispatch({ changes: { from: open.from, to: open.to, insert: '' }, userEvent: 'delete.slash' })
  if (command.id === 'ask-agent') {
    if (!showPhonePane('agent')) window.dispatchEvent(new CustomEvent(SHOW_PANEL, { detail: { panel: 'agent' } }))
  }
  return true
}

function step(view: EditorView, by: number): boolean {
  const open = view.state.field(field).open, count = rows(view.state).length
  if (!open || !count || completionStatus(view.state) === 'active') return false
  view.dispatch({ effects: moveTo.of((open.index + by + count) % count) })
  return true
}
const active = (view: EditorView) => Boolean(view.state.field(field).open && rows(view.state).length && completionStatus(view.state) !== 'active' && !view.composing)

export function slashMenu(): any[] {
  if (getMeta('ol-litralibShell') === 'stock') return []
  const projectId = getMeta('ol-project_id')
  const known = projectId ? agentAccess(projectId).then(access => { can.agent = Boolean(access?.allowed) }).catch(() => {}) : Promise.resolve()
  return [
    field,
    ViewPlugin.define(view => { let live = true; void known.then(() => { if (live) view.dispatch({ effects: refresh.of(null) }) }); return { destroy: () => { live = false } } }),
    Prec.highest(keymap.of([
      { key: 'ArrowDown', run: view => active(view) && step(view, 1) },
      { key: 'ArrowUp', run: view => active(view) && step(view, -1) },
      { key: 'Enter', run: view => { const open = view.state.field(field).open; return Boolean(open && (open.lineStart || open.moved) && active(view) && run(view, open.index)) } },
      { key: 'Tab', run: view => active(view) && run(view, view.state.field(field).open!.index) },
    ])),
    // Escape is caught before any keymap (another highest-precedence Escape binding would otherwise win).
    ViewPlugin.define(view => {
      const onKey = (event: KeyboardEvent) => {
        const open = view.state.field(field).open
        if (event.key !== 'Escape' || !open || !active(view)) return
        event.preventDefault(); event.stopPropagation()
        view.dispatch({ effects: dismiss.of(open.from) })
      }
      view.contentDOM.addEventListener('keydown', onKey, true)
      return { destroy: () => view.contentDOM.removeEventListener('keydown', onKey, true) }
    }),
    EditorView.baseTheme({
      '.cm-tooltip.lt-slash-tip, .lt-slash-menu': { fontFamily: 'var(--lt-font-ui, system-ui, sans-serif)', fontSize: '13px' },
      '.lt-slash-menu ul': { listStyle: 'none', margin: 0, padding: '4px', minWidth: '220px', maxHeight: '320px', overflowY: 'auto' },
      '.lt-slash-group': { padding: '6px 10px 2px', fontSize: '11px', fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', opacity: 0.6 },
      '.lt-slash-row': { padding: '6px 10px', borderRadius: '6px', cursor: 'pointer', whiteSpace: 'nowrap' },
      '&light .lt-slash-row.lt-slash-active, &light .lt-slash-row:hover': { background: 'rgb(0 0 0 / 7%)' },
      '&dark .lt-slash-row.lt-slash-active, &dark .lt-slash-row:hover': { background: 'rgb(255 255 255 / 12%)' },
      '@media (max-width: 760px)': { '.lt-slash-row': { minHeight: '44px', display: 'flex', alignItems: 'center', fontSize: '16px' } },
    }),
  ]
}
