import test from 'node:test'
import assert from 'node:assert/strict'
import { DOCK_PANELS, PLACES, migrateDock, defaultDock, normalizeDock, moveDockPanel, stepDockPanel, activateDockPanel, MAX_GROUPS } from '../module/frontend/shell/dock-layout.mjs'

const shape = groups => groups.map(group => group.tabs.join('+') + (group.tabs.length > 1 ? '@' + group.active : ''))

// The moves below use the panels without Chat (it joins only when the project has chat).
const NO_CHAT = ['files', 'outline', 'search', 'agent', 'sources']

test('default: two cards, Project (files, outline, search) and the three places with Agent and Chat; unavailable panels drop out', () => {
  assert.deepEqual(shape(defaultDock()), ['files+outline+search@files', 'sources+argument+review+agent+chat@sources'])
  assert.deepEqual(DOCK_PANELS, ['files', 'outline', 'search', 'agent', 'chat', 'sources', 'argument', 'review'])
  assert.deepEqual(PLACES, ['sources', 'argument', 'review'])
  assert.deepEqual(shape(defaultDock(NO_CHAT)), ['files+outline+search@files', 'sources+agent@sources'])
  assert.deepEqual(shape(defaultDock(['files', 'outline', 'agent', 'sources'])), ['files+outline@files', 'sources+agent@sources'])
})

// The moves below start from three cards (the earlier default), which exercises more of them.
const three = () => normalizeDock([
  { id: 'project', tabs: ['files', 'search', 'agent'], active: 'files' },
  { id: 'outline', tabs: ['outline'], active: 'outline' },
  { id: 'papers', tabs: ['sources'], active: 'sources' },
], NO_CHAT)

test('a panel dragged up into a card can be dragged back out as its own card', () => {
  const joined = moveDockPanel(defaultDock(NO_CHAT), 'agent', 'project', 'tab')
  assert.deepEqual(shape(joined), ['files+outline+search+agent@agent', 'sources'])
  assert.deepEqual(shape(moveDockPanel(joined, 'agent', 'papers', 'below')), ['files+outline+search@files', 'sources', 'agent'])
  assert.deepEqual(shape(moveDockPanel(defaultDock(NO_CHAT), 'sources', 'papers', 'below')), ['files+outline+search@files', 'agent', 'sources'])
})

test('normalize repairs stored layouts', () => {
  assert.deepEqual(shape(normalizeDock('nonsense', NO_CHAT)), ['files+outline+search+agent+sources@files'])
  assert.deepEqual(shape(normalizeDock('nonsense')), ['files+outline+search+agent+chat+sources+argument+review@files'])
  assert.deepEqual(shape(normalizeDock([{ id: 'a', tabs: ['sources', 'sources', 'bogus', 'chat'], active: 'x' }, { id: 'a', tabs: [] }, { tabs: ['outline'] }], NO_CHAT)),
    ['sources+files+search+agent@sources', 'outline'])
  const ids = normalizeDock([{ id: 'a', tabs: ['sources'] }, { id: 'a', tabs: ['outline'] }, { id: '../x', tabs: ['files'] }]).map(group => group.id)
  assert.equal(new Set(ids).size, 3)
  const many = normalizeDock(DOCK_PANELS.map((key, i) => ({ id: 'g' + i, tabs: [key] })).concat([{ id: 'g9', tabs: ['x'] }]))
  assert.equal(many.length, MAX_GROUPS)
})

test('drag a tab onto another card joins it, at a position or the end', () => {
  const dock = three()
  assert.deepEqual(shape(moveDockPanel(dock, 'sources', 'project', 'tab')), ['files+search+agent+sources@sources', 'outline'])
  assert.deepEqual(shape(moveDockPanel(dock, 'outline', 'project', 'tab', 'search')), ['files+outline+search+agent@outline', 'sources'])
  assert.deepEqual(shape(moveDockPanel(dock, 'agent', 'papers', 'tab')), ['files+search@files', 'outline', 'sources+agent@agent'])
})

test('drag onto the upper or lower part makes a new card there', () => {
  const dock = three()
  assert.deepEqual(shape(moveDockPanel(dock, 'sources', 'project', 'above')), ['sources', 'files+search+agent@files', 'outline'])
  assert.deepEqual(shape(moveDockPanel(dock, 'outline', 'papers', 'below')), ['files+search+agent@files', 'sources', 'outline'])
  const split = moveDockPanel(dock, 'agent', 'project', 'below')
  assert.deepEqual(shape(split), ['files+search@files', 'agent', 'outline', 'sources'])
  assert.equal(new Set(split.map(group => group.id)).size, split.length)
})

test('no-op moves return the same layout; the card limit holds', () => {
  const dock = three()
  assert.equal(moveDockPanel(dock, 'sources', 'papers', 'above'), dock)
  assert.equal(moveDockPanel(dock, 'files', 'project', 'tab', 'files'), dock, 'dropping a tab on itself')
  assert.deepEqual(shape(moveDockPanel(dock, 'agent', 'project', 'tab')), ['files+search+agent@agent', 'outline', 'sources'], 'dropping on its own card end only selects it')
  assert.equal(moveDockPanel(dock, 'nope', 'project', 'tab'), dock)
  let full = dock
  for (const key of ['search', 'agent']) full = moveDockPanel(full, key, 'papers', 'below')
  assert.equal(full.length, MAX_GROUPS)
  assert.deepEqual(shape(full), ['files', 'outline', 'sources', 'agent', 'search'])
  assert.deepEqual(shape(moveDockPanel(full, 'files', full.at(-1).id, 'below')), ['outline', 'sources', 'agent', 'search', 'files'], 'a lone panel can still move')
  assert.equal(moveDockPanel(full, 'outline', 'papers', 'below').length, MAX_GROUPS, 'moving a lone panel keeps the count')
})

test('keyboard steps and activation', () => {
  const dock = three()
  assert.deepEqual(shape(stepDockPanel(dock, 'sources', -1)), ['files+search+agent@files', 'outline+sources@sources'])
  assert.deepEqual(shape(stepDockPanel(dock, 'files', -1)), ['files', 'search+agent@search', 'outline', 'sources'])
  assert.deepEqual(shape(stepDockPanel(dock, 'sources', 1)), ['files+search+agent@files', 'outline', 'sources'])
  assert.deepEqual(shape(activateDockPanel(dock, 'agent')), ['files+search+agent@agent', 'outline', 'sources'])
})

test('a stored arrangement with Papers gets the three places in that card, in order, Sources shown', () => {
  assert.deepEqual(migrateDock([{ id: 'a', tabs: ['files', 'papers'], active: 'papers' }]), [{ id: 'a', tabs: ['files', 'sources', 'argument', 'review'], active: 'sources' }])
  assert.deepEqual(migrateDock([{ id: 'a', tabs: ['papers', 'agent'], active: 'agent' }]), [{ id: 'a', tabs: ['sources', 'argument', 'review', 'agent'], active: 'agent' }])
  const five = [['files'], ['outline', 'search'], ['agent'], ['chat'], ['papers']].map((tabs, i) => ({ id: 'g' + i, tabs, active: tabs[0] }))
  const kept = normalizeDock(migrateDock(five))
  assert.deepEqual(shape(kept), ['files', 'outline+search@outline', 'agent', 'chat', 'sources+argument+review@sources'])
  assert.equal(kept.length, MAX_GROUPS)
  assert.deepEqual(kept.flatMap(group => group.tabs).sort(), [...DOCK_PANELS].sort())
})

test('migration leaves other values alone and never throws', () => {
  const plain = [{ id: 'a', tabs: ['files', 'agent'], active: 'files' }]
  assert.equal(migrateDock(plain), plain)
  assert.equal(migrateDock(null), null)
  assert.equal(migrateDock('nonsense'), 'nonsense')
  assert.deepEqual(migrateDock([null, { tabs: 'x' }, { id: 'b', tabs: ['papers'] }]), [null, { tabs: 'x' }, { id: 'b', tabs: ['sources', 'argument', 'review'] }])
})
