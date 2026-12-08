// SPDX-License-Identifier: AGPL-3.0-only
// The window's layout form, chosen from the titlebar's Layout menu and remembered in this browser for every project:
// which of the editor and the PDF comes first, side by side or stacked, the panels column on the left or the right,
// and focus mode (the editor alone). The TeX / both / PDF switch is separate (Overleaf's own pdfLayout and view).
export const LAYOUT_STORE = 'litralib-shell-layout'
export const DEFAULT_LAYOUT = Object.freeze({ order: 'editor-first', split: 'columns', column: 'left', focus: false })

const CHOICES = { order: ['editor-first', 'pdf-first'], split: ['columns', 'rows'], column: ['left', 'right'], focus: [false, true] }
const FIELDS = Object.keys(CHOICES)

const own = (value, field) => Object.prototype.hasOwnProperty.call(value, field) ? value[field] : undefined

// Any value (a stored, parsed JSON value included) becomes a valid layout, field by field; it never throws.
export function normalizeLayout(value) {
  try {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    const layout = {}
    for (const field of FIELDS) {
      const chosen = own(source, field)
      layout[field] = CHOICES[field].includes(chosen) ? chosen : DEFAULT_LAYOUT[field]
    }
    return layout
  } catch {
    return { ...DEFAULT_LAYOUT }
  }
}

const sameLayout = (a, b) => FIELDS.every(field => a?.[field] === b?.[field])

// change: { order }, { split }, { column }, { focus } (one field, a valid value) or 'reset'. Anything else changes
// nothing; when nothing changes the same object comes back (so React can skip the update).
export function changeLayout(layout, change) {
  let next
  if (change === 'reset') next = { ...DEFAULT_LAYOUT }
  else {
    const keys = change && typeof change === 'object' && !Array.isArray(change) ? Object.keys(change) : []
    const field = keys.length === 1 && FIELDS.includes(keys[0]) ? keys[0] : null
    if (!field || !CHOICES[field].includes(change[field])) return layout
    next = { ...normalizeLayout(layout), [field]: change[field] }
  }
  return sameLayout(next, layout) ? layout : next
}

// A short name for the form, e.g. "pdf-first rows right focus"; `.lt-window[data-layout]` carries it.
export function layoutKey(layout) {
  const { order, split, column, focus } = normalizeLayout(layout)
  return [order, split, column, ...(focus ? ['focus'] : [])].join(' ')
}

// The resizable groups' autoSaveIds: sizes saved for one form are not applied to another (react-resizable-panels keys
// saved sizes by panel ids, not by their order or direction). The outer columns depend on the panels' side, the
// editor/PDF split on order and direction; the default form keeps the ids sizes were saved under before this menu.
const BASE_KEY = layoutKey(DEFAULT_LAYOUT)
const groupId = (base, layout) => { const key = layoutKey({ ...DEFAULT_LAYOUT, ...layout }); return key === BASE_KEY ? base : base + ':' + key.replaceAll(' ', '-') }
export function panelGroupIds(layout) {
  const { order, split, column } = normalizeLayout(layout)
  return { columns: groupId('litralib-shell-columns', { column }), editorPdf: groupId('litralib-shell-editor-pdf', { order, split }) }
}

export function readLayout(storage) {
  try {
    const value = storage?.getItem(LAYOUT_STORE)
    return normalizeLayout(value ? JSON.parse(value) : null)
  } catch {
    return { ...DEFAULT_LAYOUT }
  }
}

// The default is stored by removing the key.
export function writeLayout(storage, layout) {
  try {
    const next = normalizeLayout(layout)
    if (sameLayout(next, DEFAULT_LAYOUT)) storage?.removeItem(LAYOUT_STORE)
    else storage?.setItem(LAYOUT_STORE, JSON.stringify(next))
  } catch {}
}
