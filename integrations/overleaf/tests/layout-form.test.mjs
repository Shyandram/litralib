import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LAYOUT, LAYOUT_STORE, normalizeLayout, changeLayout, layoutKey, panelGroupIds, readLayout, writeLayout } from '../module/frontend/shell/layout-form.mjs'

// A small in-memory stand-in for localStorage; `broken` makes every call throw (private windows, blocked storage).
function memory(initial = {}, broken = false) {
  const items = new Map(Object.entries(initial))
  const check = () => { if (broken) throw new Error('storage blocked') }
  return {
    items,
    getItem: key => { check(); return items.has(key) ? items.get(key) : null },
    setItem: (key, value) => { check(); items.set(key, String(value)) },
    removeItem: key => { check(); items.delete(key) },
  }
}

test('the default: editor first, side by side, panels on the left, not in focus', () => {
  assert.deepEqual(DEFAULT_LAYOUT, { order: 'editor-first', split: 'columns', column: 'left', focus: false })
  assert.equal(LAYOUT_STORE, 'litralib-shell-layout')
  assert.ok(Object.isFrozen(DEFAULT_LAYOUT))
})

test('normalize keeps valid fields and replaces each invalid or missing one with its default', () => {
  assert.deepEqual(normalizeLayout({ order: 'pdf-first', split: 'rows', column: 'right', focus: true }), { order: 'pdf-first', split: 'rows', column: 'right', focus: true })
  assert.deepEqual(normalizeLayout({ order: 'pdf-first', split: 'diagonal', column: 7, focus: 'yes' }), { order: 'pdf-first', split: 'columns', column: 'left', focus: false })
  assert.deepEqual(normalizeLayout({ column: 'right' }), { ...DEFAULT_LAYOUT, column: 'right' })
  for (const junk of [undefined, null, 'rows', 42, true, [], ['pdf-first'], () => {}]) assert.deepEqual(normalizeLayout(junk), DEFAULT_LAYOUT, String(junk))
  // Inherited or odd properties do not count, and a getter that throws does not escape.
  assert.deepEqual(normalizeLayout(Object.create({ order: 'pdf-first' })), DEFAULT_LAYOUT)
  assert.deepEqual(normalizeLayout({ get order() { throw new Error('no') }, split: 'rows' }), DEFAULT_LAYOUT)
  assert.deepEqual(normalizeLayout({ ...DEFAULT_LAYOUT, extra: 'x' }), DEFAULT_LAYOUT)
  // A fresh object, never the frozen default itself.
  assert.notEqual(normalizeLayout(null), DEFAULT_LAYOUT)
})

test('change sets one field at a time; reset returns to the default', () => {
  const start = normalizeLayout(null)
  const pdf = changeLayout(start, { order: 'pdf-first' })
  assert.deepEqual(pdf, { ...DEFAULT_LAYOUT, order: 'pdf-first' })
  const rows = changeLayout(pdf, { split: 'rows' })
  assert.deepEqual(rows, { ...DEFAULT_LAYOUT, order: 'pdf-first', split: 'rows' })
  const right = changeLayout(rows, { column: 'right' })
  const focus = changeLayout(right, { focus: true })
  assert.deepEqual(focus, { order: 'pdf-first', split: 'rows', column: 'right', focus: true })
  assert.deepEqual(changeLayout(focus, { focus: false }), { order: 'pdf-first', split: 'rows', column: 'right', focus: false })
  assert.deepEqual(changeLayout(focus, 'reset'), DEFAULT_LAYOUT)
  assert.notEqual(changeLayout(focus, 'reset'), DEFAULT_LAYOUT)
  // The input is not changed.
  assert.deepEqual(start, DEFAULT_LAYOUT)
})

test('change ignores invalid changes and returns the same object when nothing changes', () => {
  const layout = changeLayout(normalizeLayout(null), { column: 'right' })
  for (const change of [{ order: 'sideways' }, { split: 'grid' }, { column: 'middle' }, { focus: 'true' }, {}, null, undefined, 'nonsense', 3, { order: 'pdf-first', split: 'rows' }, { colour: 'red' }]) {
    assert.equal(changeLayout(layout, change), layout, JSON.stringify(change))
  }
  assert.equal(changeLayout(layout, { column: 'right' }), layout)
  const reset = normalizeLayout(null)
  assert.equal(changeLayout(reset, 'reset'), reset)
  // A stored value that is not valid still gives a valid layout.
  assert.deepEqual(changeLayout({ order: 'nope' }, { split: 'rows' }), { ...DEFAULT_LAYOUT, split: 'rows' })
  assert.deepEqual(changeLayout('junk', 'reset'), DEFAULT_LAYOUT)
})

test('layoutKey names each form distinctly, and invalid input names the default', () => {
  assert.equal(layoutKey(DEFAULT_LAYOUT), 'editor-first columns left')
  assert.equal(layoutKey({ order: 'pdf-first', split: 'rows', column: 'right', focus: true }), 'pdf-first rows right focus')
  assert.equal(layoutKey(null), layoutKey(DEFAULT_LAYOUT))
  const keys = new Set()
  for (const order of ['editor-first', 'pdf-first']) for (const split of ['columns', 'rows']) for (const column of ['left', 'right']) for (const focus of [false, true]) keys.add(layoutKey({ order, split, column, focus }))
  assert.equal(keys.size, 16)
})

test('panel groups save sizes per form: the default keeps the existing ids, other forms get their own', () => {
  assert.deepEqual(panelGroupIds(DEFAULT_LAYOUT), { columns: 'litralib-shell-columns', editorPdf: 'litralib-shell-editor-pdf' })
  // Focus mode and the panels' side do not change the editor/PDF split's sizes; order and direction do.
  assert.equal(panelGroupIds({ ...DEFAULT_LAYOUT, focus: true }).editorPdf, 'litralib-shell-editor-pdf')
  assert.equal(panelGroupIds({ ...DEFAULT_LAYOUT, column: 'right' }).editorPdf, 'litralib-shell-editor-pdf')
  const editorPdf = new Set()
  for (const order of ['editor-first', 'pdf-first']) for (const split of ['columns', 'rows']) editorPdf.add(panelGroupIds({ ...DEFAULT_LAYOUT, order, split }).editorPdf)
  assert.equal(editorPdf.size, 4)
  // The outer columns depend on the panels' side only.
  const right = panelGroupIds({ ...DEFAULT_LAYOUT, column: 'right' }).columns
  assert.notEqual(right, 'litralib-shell-columns')
  assert.equal(panelGroupIds({ order: 'pdf-first', split: 'rows', column: 'right', focus: true }).columns, right)
  assert.equal(panelGroupIds({ ...DEFAULT_LAYOUT, order: 'pdf-first', split: 'rows' }).columns, 'litralib-shell-columns')
  for (const id of [right, ...editorPdf]) assert.match(id, /^litralib-shell-[a-z0-9:-]+$/)
})

test('read: the stored layout, normalized; nothing stored, junk, or a storage error give the default', () => {
  assert.deepEqual(readLayout(memory()), DEFAULT_LAYOUT)
  assert.deepEqual(readLayout(memory({ [LAYOUT_STORE]: JSON.stringify({ order: 'pdf-first', split: 'rows', column: 'right', focus: true }) })), { order: 'pdf-first', split: 'rows', column: 'right', focus: true })
  assert.deepEqual(readLayout(memory({ [LAYOUT_STORE]: JSON.stringify({ split: 'rows', column: 'up' }) })), { ...DEFAULT_LAYOUT, split: 'rows' })
  assert.deepEqual(readLayout(memory({ [LAYOUT_STORE]: '{not json' })), DEFAULT_LAYOUT)
  assert.deepEqual(readLayout(memory({ [LAYOUT_STORE]: 'null' })), DEFAULT_LAYOUT)
  assert.deepEqual(readLayout(memory({}, true)), DEFAULT_LAYOUT)
  assert.deepEqual(readLayout(undefined), DEFAULT_LAYOUT)
  assert.deepEqual(readLayout(null), DEFAULT_LAYOUT)
})

test('write: the default removes the key; another layout is stored as JSON; storage errors are swallowed', () => {
  const storage = memory({ other: 'kept' })
  writeLayout(storage, { ...DEFAULT_LAYOUT, column: 'right' })
  assert.deepEqual(JSON.parse(storage.items.get(LAYOUT_STORE)), { ...DEFAULT_LAYOUT, column: 'right' })
  assert.deepEqual(readLayout(storage), { ...DEFAULT_LAYOUT, column: 'right' })
  writeLayout(storage, { order: 'pdf-first', bogus: 1 })
  assert.deepEqual(JSON.parse(storage.items.get(LAYOUT_STORE)), { ...DEFAULT_LAYOUT, order: 'pdf-first' })
  writeLayout(storage, DEFAULT_LAYOUT)
  assert.equal(storage.items.has(LAYOUT_STORE), false)
  writeLayout(storage, { column: 'right' }); writeLayout(storage, 'junk')
  assert.equal(storage.items.has(LAYOUT_STORE), false, 'junk is the default, so it removes the key')
  assert.equal(storage.items.get('other'), 'kept')
  assert.doesNotThrow(() => writeLayout(memory({}, true), { ...DEFAULT_LAYOUT, split: 'rows' }))
  assert.doesNotThrow(() => writeLayout(memory({}, true), DEFAULT_LAYOUT))
  assert.doesNotThrow(() => writeLayout(undefined, DEFAULT_LAYOUT))
})
