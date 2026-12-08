import {highlightPaint} from './lattice/highlights/latex-highlight-paint'
import {captureHighlight} from './highlight-edit'
// SPDX-License-Identifier: AGPL-3.0-only
import { StateEffect, StateField, Prec } from '@codemirror/state'
import { EditorView, ViewPlugin, hoverTooltip, closeHoverTooltips, hasHoverTooltips, keymap, showTooltip, type Tooltip } from '@codemirror/view'
import { slashMenu } from './slash-menu'
import { selectionBar } from './selection-bar'
import getMeta from '@/utils/meta'
import { sourceTargetAt, type SourceTarget } from './source-context'
import { registerSourceView, sourceBridge, sourceViewIdentity } from './source-registry'
import { agentReview } from './agent-review-extension'
import { moveSections } from './move-section-extension'
const setReference = StateEffect.define<Tooltip | null>()
const referenceField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, transaction) {
    if (transaction.docChanged || transaction.selection) value = null
    for (const effect of transaction.effects) if (effect.is(setReference)) value = effect.value
    return value
  },
  provide: field => showTooltip.from(field),
})
const texts = new WeakMap<EditorView, { doc: object; text: string }>()
function sourceText(view: EditorView) {
  const doc = view.state.doc, cached = texts.get(view)
  if (cached?.doc === doc) return cached.text
  const text = doc.length <= 512 * 1024 ? doc.toString() : ''
  texts.set(view, { doc, text })
  return text
}
function element(tag: string, text = '') { const node = document.createElement(tag); node.textContent = text; return node }
function close(view: EditorView) { view.dispatch({ effects: [setReference.of(null), closeHoverTooltips] }); view.focus() }
function card(view: EditorView, target: SourceTarget, keyboard: boolean): Tooltip {
  return {
    pos: target.from!, end: target.to, above: true, arrow: true,
    create() {
      const identity = sourceViewIdentity(view), bridge = identity && sourceBridge(identity.projectId)
      const dom = element('section'); dom.className = 'writer-source-card'; dom.tabIndex = -1
      dom.setAttribute('role', keyboard ? 'dialog' : 'tooltip'); dom.setAttribute('aria-label', 'Source reference')
      const originDoc = view.state.doc, originSelection = view.state.selection
      let disposed = false, generation = 0
      const current = () => !disposed && view.state.doc === originDoc && view.state.selection.eq(originSelection) && sourceViewIdentity(view)?.docId === identity?.docId
      const originCurrent = () => view.state.doc === originDoc && view.state.selection.eq(originSelection) && sourceViewIdentity(view)?.docId === identity?.docId
      const actions = element('div'); actions.className = 'writer-source-card-actions'
      const header = element('strong', `${target.kind === 'citation' ? 'Citation' : 'Reference'} · ${target.key}`)
      const content = element('div'); content.setAttribute('aria-live', 'polite')
      dom.append(header, content, actions)
      function button(label: string, action: () => void) { const node = element('button', label) as HTMLButtonElement; node.type = 'button'; node.addEventListener('click', action); return node }
      const refresh = button('Refresh source context', () => { void load(true) })
      actions.append(refresh)
      if (keyboard) actions.append(button('Close reference help', () => close(view)))
      dom.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); close(view) } })
      async function load(fresh = false) {
        const version = ++generation
        content.replaceChildren(element('p', 'Reading project source…')); refresh.disabled = true
        try {
          if (!bridge) throw new Error('Source context is still loading. Retry.')
          const result = await bridge.session.resolve(target, fresh)
          if (!current() || version !== generation) return
          content.replaceChildren()
          if (result.status === 'ambiguous') content.append(element('p', `${result.entries.length} definitions found. Choose the source to review.`))
          else if (result.status === 'missing') content.append(element('p', 'No literal definition found in indexed .tex/.bib source.'))
          if (result.limited.length) content.append(element('p', 'Coverage is incomplete. Other definitions may exist. ' + result.limited.slice(0, 3).join(' ')))
          for (const entry of result.entries.slice(0, 8)) {
            const section = element('div'); section.className = 'writer-source-definition'
            section.append(element('b', entry.title), element('p', entry.detail))
            const open = button(`Open source: ${entry.path}, line ${entry.line}`, () => {
              open.disabled = true
              void bridge.session.navigate(target, entry, originCurrent).catch(error => {
                const message = error instanceof Error ? error.message : 'The source could not be opened. Retry.'
                if (current()) content.append(element('p', message))
                bridge.notify(message)
              }).finally(() => { open.disabled = false })
            })
            section.append(open); content.append(section)
          }
          if (result.entries.length > 8) content.append(element('p', 'Showing the first 8 definitions. Narrow duplicate source keys before navigation.'))
          if (keyboard && dom.contains(document.activeElement)) (content.querySelector('button') || refresh).focus()
        } catch (error) {
          if (current() && version === generation) content.replaceChildren(element('p', error instanceof Error ? error.message : 'Source context is unavailable. Retry.'))
        } finally { if (current() && version === generation) refresh.disabled = false }
      }
      void load()
      if (keyboard) requestAnimationFrame(() => { if (!disposed) dom.focus() })
      return { dom, destroy() { disposed = true; generation++ } }
    },
  }
}
export function openSourceReference(view: EditorView): boolean {
  const identity = sourceViewIdentity(view)
  const target = identity?.tex ? sourceTargetAt(sourceText(view), view.state.selection.main.head) : null
  if (!target) { if (identity) sourceBridge(identity.projectId)?.notify('Place the caret in a citation or reference key in a .tex file, then open Source reference (Alt+Enter).'); return false }
  view.dispatch({ effects: setReference.of(card(view, target, true)) }); return true
}
export function openHighlights(view:EditorView) {
  const identity=sourceViewIdentity(view),bridge=identity&&sourceBridge(identity.projectId)
  if(!bridge)return false
  try{bridge.openHighlights(captureHighlight(view));return true}catch(error){bridge.notify(error instanceof Error?error.message:'Highlights are unavailable.');return true}
}
export function extension(options: Record<string, any>) {
  const projectId = getMeta('ol-project_id'), docId = options.currentDoc?.currentDoc?.doc_id
  if (!projectId || !docId) return []
  const tex = /\.tex$/i.test(options.docName || '')
  return [
    referenceField,
    // The Agent's changes for the person who asked: marked in the text with Keep / Revert (agent-review-extension.ts).
    agentReview(options),
    ...(tex ? [highlightPaint(), ...slashMenu(), ...selectionBar(), moveSections(options)] : []),
    Prec.high(keymap.of([{key:'Alt-Shift-h',run:openHighlights,preventDefault:true},{ key: 'Alt-Enter', run: openSourceReference, preventDefault: true }, { key: 'Escape', run: view => view.state.field(referenceField) || hasHoverTooltips(view.state) ? (close(view), true) : false }])),
    ViewPlugin.define(view => {
      const unregister = registerSourceView(view, projectId, docId, tex)
      return { update(update) { if (update.docChanged) sourceBridge(projectId)?.session.invalidate() }, destroy: unregister }
    }),
    hoverTooltip((view, position) => {
      if (!tex) return null
      const target = sourceTargetAt(sourceText(view), position)
      return target ? card(view, target, false) : null
    }, { hoverTime: 450 }),
    EditorView.baseTheme({
      '.writer-source-card': { maxWidth: 'min(390px, 85vw)', padding: '12px', fontFamily: 'system-ui, sans-serif', fontSize: '13px', lineHeight: '1.5', whiteSpace: 'normal', overflowWrap: 'anywhere', maxHeight: '60vh', overflow: 'auto' },
      '.writer-source-card p': { margin: '5px 0 8px' },
      '.writer-source-card button': { color: 'inherit', background: 'transparent', border: '1px solid currentColor', borderRadius: '5px', padding: '6px 9px', minHeight: '44px', cursor: 'pointer', whiteSpace: 'normal', textAlign: 'left' },
      '.writer-source-definition': { borderTop: '1px solid #8885', paddingTop: '8px', marginTop: '8px' },
      '.writer-source-card-actions': { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' },
      '.writer-source-card :focus-visible': { outline: '2px solid currentColor', outlineOffset: '2px' },
    }),
  ]
}
