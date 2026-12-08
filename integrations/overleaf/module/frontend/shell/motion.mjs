// SPDX-License-Identifier: AGPL-3.0-only
// Writer's motion, the same as the library's (web/public/workspace-motion.js): things arrive from where they live and
// leave the way they came. The panels column slides in from its side of the window and back out to it; the phone
// sheets rise from the bottom; menus, cards and popovers drop or grow in under what opened them; dropdowns too;
// our dialogs (which React removes without Bootstrap's exit) shrink away over a fading backdrop.
//
// React removes most of these at once (conditional rendering), so the exit is played on a copy: inside a closed
// shadow root (the page, its selectors, form groups, assistive technology and automation never find it), in an
// inert frame, with its former ancestors repeated around it as boxless stand-ins so styles that depend on where it
// sat still apply. Motion uses the separate translate and scale properties, so an element's own transform (Popper's
// placement of a dropdown) is kept. Durations and curves are the Lattice tokens. With reduced motion nothing moves.

const TARGETS = [
  { selector: '[data-panel-id="litralib-shell-left"]', edge: 'side' },
  { selector: '.lt-sheet', edge: 'bottom' },
  { selector: '.lt-insert-sheet', edge: 'bottom' },
  { selector: '.lt-sheet-backdrop', edge: 'fade' },
  { selector: '.lt-menu', edge: 'drop', quick: true },
  { selector: '.lt-hand-dialog', edge: 'drop', quick: true },
  { selector: '.lt-cite-card, .lt-pdf-comment-offer, .lt-pdf-composer', edge: 'grow', quick: true },
  { selector: '.writer-source-notice', edge: 'lift' },
  // Bootstrap dropdowns open and close by their "show" class.
  { selector: '.dropdown-menu', edge: 'drop', quick: true, shownBy: 'show' },
  // Our dialogs: React unmounts them while still shown (Bootstrap's own exit never runs). Dialogs Bootstrap closes
  // itself lose "show" first and play their own exit; those are left alone.
  { selector: '.modal.show .modal-dialog', edge: 'grow', removalOnly: true },
  { selector: '.modal-backdrop.show', edge: 'fade', removalOnly: true },
]

const ALL = TARGETS.map(target => target.selector).join(', ')
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const token = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
const ms = value => { const number = parseFloat(value); return /ms$/.test(value) ? number : number * 1000 }

// The keyframe a target starts at (arriving) or ends at (leaving).
export function offset(edge, rect, viewportWidth) {
  switch (edge) {
    case 'side': return { translate: rect && rect.left + rect.width / 2 > viewportWidth / 2 ? '100% 0' : '-100% 0' }
    case 'bottom': return { translate: '0 100%' }
    case 'drop': return { translate: '0 -6px' }
    case 'lift': return { translate: '0 8px' }
    case 'grow': return { scale: '0.97' }
    default: return {}
  }
}
const rest = frame => Object.fromEntries(Object.keys(frame).map(name => [name, 'none']))

// Which target (if any) an element is. `within` is where it sits (its parent, once React has removed it). On a phone
// the panels column is one of the views the view bar switches between, not a side column: it only fades in
// (shell/motion.scss) and is not slid.
export function targetOf(element, within = element) {
  if (!element?.matches) return null
  const target = TARGETS.find(item => element.matches(item.selector)) ?? null
  if (target?.edge === 'side' && within?.closest?.('.lt-narrow')) return null
  return target
}

const shown = element => element.isConnected && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden'
// The targets on screen and where each was last seen (an exit starts from there).
const open = new Set(), rects = new WeakMap()
function remember() {
  // Our dialogs never "arrive" here (Bootstrap shows them); they are measured while shown.
  for (const element of document.querySelectorAll('.modal.show .modal-dialog, .modal-backdrop.show')) open.add(element)
  for (const element of open) {
    if (!element.isConnected) { open.delete(element); continue }
    if (shown(element)) rects.set(element, element.getBoundingClientRect())
  }
}
let pending = 0
const rememberSoon = () => { if (open.size && !pending) pending = requestAnimationFrame(() => { pending = 0; remember() }) }

function arrive(element, target) {
  if (!element.isConnected) return
  open.add(element)
  if (reduced() || !shown(element)) return
  const rect = element.getBoundingClientRect()
  rects.set(element, rect)
  const duration = ms(token(target.quick ? '--lt-duration-moderate' : '--lt-duration-slow', target.quick ? '160ms' : '240ms'))
  const easing = token(target.quick ? '--lt-ease-moderate' : '--lt-ease-slow', 'cubic-bezier(.2,.8,.2,1)')
  const from = offset(target.edge, rect, innerWidth)
  element.animate([{ ...from, opacity: 0 }, { ...rest(from), opacity: 1 }], { duration, easing })
}

// The page's styles, for copies drawn inside a closed shadow root (rebuilt when the page's stylesheets change).
let sheets = null, sheetKey = ''
function pageSheets() {
  const list = [...document.styleSheets], key = list.map(sheet => sheet.href || sheet.ownerNode?.textContent?.length || 0).join('|')
  if (sheets && key === sheetKey) return sheets
  sheets = []
  for (const sheet of list) {
    try {
      const copy = new CSSStyleSheet({ media: sheet.media.mediaText || undefined })
      copy.replaceSync([...sheet.cssRules].map(rule => rule.cssText).filter(text => !text.startsWith('@import')).join('\n'))
      sheets.push(copy)
    } catch {}
  }
  sheetKey = key
  return sheets
}

// The ancestors `element` sat in, outermost first: its own (possibly detached) ones, then those of `parent`, where
// the detached part was attached before React removed it.
function ancestors(element, parent) {
  const chain = []
  let node = element.parentElement
  for (; node; node = node.parentElement) chain.unshift(node)
  const top = chain[0] ?? element
  if (!top.isConnected && parent?.isConnected) for (node = parent; node; node = node.parentElement) chain.unshift(node)
  return chain
}

// A copy of `element` at `rect` playing the exit; `parent` is where it was attached, if it has been removed.
function leave(element, target, rect, parent) {
  open.delete(element)
  if (reduced() || !rect || rect.width < 1 || rect.height < 1) return
  const frame = document.createElement('div')
  frame.className = 'motion-ghost'
  frame.setAttribute('aria-hidden', 'true')
  frame.inert = true
  Object.assign(frame.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, margin: '0', padding: '0', border: '0', background: 'none', pointerEvents: 'none', zIndex: '2000', overflow: 'visible' })
  const root = frame.attachShadow({ mode: 'closed' })
  try { root.adoptedStyleSheets = pageSheets() } catch {}
  let holder = root
  for (const ancestor of ancestors(element, parent)) {
    const shell = document.createElement(ancestor.localName)
    for (const { name, value } of ancestor.attributes) if (name !== 'style' && name !== 'hidden') shell.setAttribute(name, value)
    shell.classList.remove('lt-hidden')
    shell.style.display = 'contents'
    holder.append(shell)
    holder = shell
  }
  const copy = element.cloneNode(true)
  if (target.shownBy) copy.classList.add(target.shownBy)
  copy.classList.remove('lt-hidden')
  Object.assign(copy.style, { position: 'absolute', inset: 'auto', left: '0', top: '0', width: `${rect.width}px`, height: `${rect.height}px`, margin: '0', transform: 'none', translate: 'none', scale: 'none', animation: 'none', transition: 'none', display: copy.style.display === 'none' ? '' : copy.style.display })
  holder.append(copy)
  document.body.append(frame)
  const duration = ms(token(target.quick ? '--lt-duration-moderate-exit' : '--lt-duration-slow-exit', target.quick ? '120ms' : '160ms')) + (target.quick ? 0 : 40)
  const to = offset(target.edge, rect, innerWidth)
  const animation = frame.animate([{ ...rest(to), opacity: 1 }, { ...to, opacity: 0 }], { duration, easing: 'ease-in', fill: 'forwards' })
  animation.finished.catch(() => {}).then(() => frame.remove())
}

let installed = false
export function installWriterMotion() {
  if (installed || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
  installed = true
  for (const element of document.querySelectorAll(ALL)) if (targetOf(element) && shown(element)) open.add(element)
  // Where each open target is, refreshed before anything the person does could close it (only open targets are measured).
  for (const type of ['pointerdown', 'keydown', 'focusin']) document.addEventListener(type, remember, true)
  for (const type of ['pointerover', 'scroll']) document.addEventListener(type, rememberSoon, { capture: true, passive: true })
  addEventListener('resize', rememberSoon)
  const observer = new MutationObserver(records => {
    if (reduced()) return
    for (const record of records) {
      // The text and the PDF pages change on every keystroke and scroll; nothing to move there.
      if (record.target.closest?.('.cm-editor, .pdfViewer')) continue
      if (record.type === 'attributes') {
        if (!/\b(show|lt-hidden)\b/.test(`${record.oldValue || ''} ${record.target.className}`)) continue
        const element = record.target, target = targetOf(element)
        if (!target || target.removalOnly) continue
        const before = String(record.oldValue || '').split(/\s+/), after = element.classList
        const wasShown = target.shownBy ? before.includes(target.shownBy) : !before.includes('lt-hidden')
        const isShown = target.shownBy ? after.contains(target.shownBy) : !after.contains('lt-hidden')
        if (!wasShown && isShown) requestAnimationFrame(() => arrive(element, target))
        else if (wasShown && !isShown) leave(element, target, rects.get(element), null)
        continue
      }
      for (const node of record.removedNodes) {
        if (node.nodeType !== 1 || node.classList.contains('motion-ghost') || node.isConnected) continue
        const gone = []
        for (const element of [node, ...node.querySelectorAll(ALL)]) {
          // One copy for a leaving surface and everything open inside it.
          if (gone.some(outer => outer.contains(element))) continue
          const target = targetOf(element, record.target)
          if (!target || (target.shownBy && !element.classList.contains(target.shownBy))) continue
          gone.push(element)
          leave(element, target, rects.get(element), record.target)
        }
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || node.classList.contains('motion-ghost')) continue
        for (const element of [node, ...node.querySelectorAll(ALL)]) {
          const target = targetOf(element)
          if (!target || target.removalOnly || (target.shownBy && !element.classList.contains(target.shownBy))) continue
          requestAnimationFrame(() => arrive(element, target))
        }
      }
    }
  })
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true })
  remember()
}
