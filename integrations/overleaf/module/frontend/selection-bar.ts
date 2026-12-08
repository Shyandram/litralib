// SPDX-License-Identifier: AGPL-3.0-only
// The selection bar (Release 5, calm editor): a small "Format" toolbar above a non-empty selection with Bold, Italic,
// Math, Link, Comment and Ask the Agent, each only when the person may do it. Hidden while the pointer is down (it
// appears on release), over an Agent review place (Keep / Revert stay uncovered), and at phone width (the key bar
// serves a touch selection). Wrapping is one transaction, so one Undo takes it back. Labels are text, never HTML.
import { StateEffect, StateField, EditorSelection, type EditorState } from '@codemirror/state'
import { EditorView, ViewPlugin, showTooltip, type Tooltip } from '@codemirror/view'
import getMeta from '@/utils/meta'
import { agentAccess } from './agent-requests.mjs'
import { SHOW_PANEL } from './agent-prepared.mjs'
import { showPhonePane } from './phone-pane.mjs'
import { reviewCovers } from './agent-review-extension'

const PHONE = '(max-width: 760px)'
const pointer = StateEffect.define<boolean>()
const can = { agent: false, comment: false }
// The shell says whether this person may comment here (comments on, the right access): Comment shows only then.
export function allowComments(on: boolean) {
  if (can.comment === on) return
  can.comment = on
  for (const view of views) view.dispatch({ effects: refresh.of(null) })
}
const views = new Set<EditorView>()
const refresh = StateEffect.define<null>() // access or the window width changed: recompute the bar
const refreshField = StateField.define<number>({
  create: () => 0,
  update(count, tr) { return count + tr.effects.filter(effect => effect.is(refresh)).length },
})
const pointerField = StateField.define<boolean>({
  create: () => false,
  update(down, tr) { for (const effect of tr.effects) if (effect.is(pointer)) down = effect.value; return down },
})

// Wraps the selection in before…after (one transaction); `inside` puts the cursor in the first empty braces instead
// of keeping the selection (Link: \href{|}{text}).
function wrap(view: EditorView, before: string, after: string, cursorAt?: number) {
  const { from, to } = view.state.selection.main
  const text = view.state.sliceDoc(from, to)
  view.dispatch({
    changes: { from, to, insert: before + text + after },
    selection: cursorAt === undefined ? EditorSelection.range(from + before.length, from + before.length + text.length) : EditorSelection.cursor(from + cursorAt),
    userEvent: 'input.format', scrollIntoView: true,
  })
  view.focus()
}

type Action = { label: string, run: (view: EditorView) => void, needs?: 'agent' | 'comment' }
// Also the phone Insert sheet's Format tab (shell/insert-sheet.jsx).
export const FORMATS: Action[] = [
  { label: 'Bold', run: view => wrap(view, '\\textbf{', '}') },
  { label: 'Italic', run: view => wrap(view, '\\textit{', '}') },
  { label: 'Math', run: view => wrap(view, '\\(', '\\)') },
  { label: 'Link', run: view => wrap(view, '\\href{}{', '}', '\\href{'.length) },
]
const ACTIONS: Action[] = [
  ...FORMATS,
  { label: 'Comment', needs: 'comment', run: () => window.dispatchEvent(new Event('add-new-review-comment')) },
  // The editor selection is already the Agent's passage (agent-focus); this only shows the Agent.
  { label: 'Ask the Agent', needs: 'agent', run: () => { if (!showPhonePane('agent')) window.dispatchEvent(new CustomEvent(SHOW_PANEL, { detail: { panel: 'agent' } })) } },
]

function tooltip(state: EditorState): Tooltip | null {
  const range = state.selection.main
  if (range.empty || state.field(pointerField)) return null
  if (typeof window !== 'undefined' && window.matchMedia?.(PHONE).matches) return null
  // The bar sits above the selection, so a review place on the line above counts too (its Keep / Revert stay clear).
  const above = Math.max(0, state.doc.lineAt(range.from).from - 1)
  if (reviewCovers(state, state.doc.lineAt(above).from, range.to)) return null
  // Someone who may not edit still gets Comment and Ask the Agent, never the formatting.
  const actions = ACTIONS.filter(action => (!action.needs || can[action.needs]) && !(state.readOnly && FORMATS.includes(action)))
  if (!actions.length) return null
  return {
    pos: range.from, above: true, strictSide: false, arrow: false,
    create: view => {
      const dom = document.createElement('div')
      dom.className = 'lt-selection-bar'
      dom.setAttribute('role', 'toolbar'); dom.setAttribute('aria-label', 'Format')
      for (const action of actions) {
        const button = document.createElement('button')
        button.type = 'button'; button.className = 'lt-selection-button'; button.textContent = action.label
        button.addEventListener('mousedown', event => event.preventDefault()) // keep the editor's selection
        button.addEventListener('click', () => action.run(view))
        dom.append(button)
      }
      return { dom }
    },
  }
}

export function selectionBar(): any[] {
  if (getMeta('ol-litralibShell') === 'stock') return []
  const projectId = getMeta('ol-project_id')
  const known = projectId ? agentAccess(projectId).then(access => { can.agent = Boolean(access?.allowed) }).catch(() => {}) : Promise.resolve()
  return [
    pointerField, refreshField,
    showTooltip.compute(['selection', pointerField, refreshField], tooltip),
    ViewPlugin.define(view => {
      let live = true
      views.add(view)
      const again = () => { if (live) view.dispatch({ effects: refresh.of(null) }) }
      void known.then(again)
      const down = (event: MouseEvent) => { if (event.button === 0) view.dispatch({ effects: pointer.of(true) }) }
      // Released anywhere, even outside the window (blur), the bar may show again.
      const up = () => { if (live && view.state.field(pointerField)) view.dispatch({ effects: pointer.of(false) }) }
      const phone = window.matchMedia(PHONE)
      view.contentDOM.addEventListener('mousedown', down)
      window.addEventListener('pointerup', up); window.addEventListener('mouseup', up); window.addEventListener('blur', up)
      phone.addEventListener('change', again)
      return { destroy: () => {
        live = false; views.delete(view)
        view.contentDOM.removeEventListener('mousedown', down)
        window.removeEventListener('pointerup', up); window.removeEventListener('mouseup', up); window.removeEventListener('blur', up)
        phone.removeEventListener('change', again)
      } }
    }),
    EditorView.baseTheme({
      '.cm-tooltip.cm-tooltip-above:has(> .lt-selection-bar), .cm-tooltip:has(> .lt-selection-bar)': { border: 'none', background: 'transparent' },
      '.lt-selection-bar': { display: 'flex', gap: '2px', padding: '3px', borderRadius: '8px', fontFamily: 'var(--lt-font-ui, system-ui, sans-serif)', fontSize: '12.5px', boxShadow: '0 4px 14px rgb(0 0 0 / 18%)', marginBottom: '6px' },
      '&light .lt-selection-bar': { background: '#fff', border: '1px solid rgb(0 0 0 / 12%)', color: '#1f2328' },
      '&dark .lt-selection-bar': { background: '#2b2d31', border: '1px solid rgb(255 255 255 / 14%)', color: '#e6e6e6' },
      '.lt-selection-button': { font: 'inherit', color: 'inherit', background: 'transparent', border: 'none', borderRadius: '5px', padding: '4px 8px', cursor: 'pointer', whiteSpace: 'nowrap' },
      '&light .lt-selection-button:hover': { background: 'rgb(0 0 0 / 7%)' },
      '&dark .lt-selection-button:hover': { background: 'rgb(255 255 255 / 12%)' },
      '.lt-selection-button:focus-visible': { outline: '2px solid currentColor', outlineOffset: '1px' },
    }),
  ]
}
