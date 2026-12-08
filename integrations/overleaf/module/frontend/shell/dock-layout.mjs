// SPDX-License-Identifier: AGPL-3.0-only
// The left column's arrangement: a vertical stack of cards, each holding one or more panels as tabs. Panels move by
// dragging a tab onto another card's tab strip (join it as a tab) or onto a card's upper or lower part (a new card
// above or below, or onto the "new panel" box shown at the bottom while dragging). By default two cards: Files with
// Outline and Search, and the paper's three places (Sources, Argument, Review) with Agent and Chat. Lattice does this with Trellis docking; this is Writer's own, smaller model of the same idea.
export const PLACES = ['sources', 'argument', 'review']
export const DOCK_PANELS = ['files', 'outline', 'search', 'agent', 'chat', ...PLACES]
export const MAX_GROUPS = 5

export function defaultDock(available = DOCK_PANELS) {
  return normalizeDock([
    { id: 'project', tabs: ['files', 'outline', 'search'], active: 'files' },
    { id: 'papers', tabs: [...PLACES, 'agent', 'chat'], active: 'sources' },
  ], available)
}

// An arrangement saved before the Papers panel became three places: each `papers` tab is replaced where it stood by
// Sources, Argument and Review, and a card that showed Papers shows Sources. Anything else is returned as it is.
export function migrateDock(value) {
  if (!Array.isArray(value) || !value.some(group => group && Array.isArray(group.tabs) && group.tabs.includes('papers'))) return value
  return value.map(group => {
    if (!group || !Array.isArray(group.tabs) || !group.tabs.includes('papers')) return group
    const tabs = group.tabs.flatMap(key => (key === 'papers' ? PLACES : [key]))
    return { ...group, tabs, ...(group.active === 'papers' ? { active: 'sources' } : {}) }
  })
}

// Any stored value becomes a valid layout: known, available panels only, each once; empty cards dropped; panels that
// are missing join the first card; at most MAX_GROUPS cards; a valid active tab in each.
export function normalizeDock(value, available = DOCK_PANELS) {
  const allowed = new Set(available.filter(key => DOCK_PANELS.includes(key)))
  const seen = new Set(), ids = new Set(), groups = []
  for (const group of Array.isArray(value) ? value : []) {
    if (!group || typeof group !== 'object' || !Array.isArray(group.tabs)) continue
    const tabs = []
    for (const key of group.tabs) if (typeof key === 'string' && allowed.has(key) && !seen.has(key)) { seen.add(key); tabs.push(key) }
    if (!tabs.length) continue
    let id = typeof group.id === 'string' && /^[a-z0-9-]{1,40}$/.test(group.id) && !ids.has(group.id) ? group.id : ''
    for (let n = groups.length; !id || ids.has(id); n++) id = 'card-' + n
    ids.add(id)
    groups.push({ id, tabs, active: tabs.includes(group.active) ? group.active : tabs[0] })
  }
  while (groups.length > MAX_GROUPS) { const extra = groups.pop(); groups[groups.length - 1].tabs.push(...extra.tabs) }
  const missing = DOCK_PANELS.filter(key => allowed.has(key) && !seen.has(key))
  if (missing.length) {
    if (groups.length) groups[0] = { ...groups[0], tabs: [...groups[0].tabs, ...missing] }
    else groups.push({ id: 'project', tabs: missing, active: missing[0] })
  }
  return groups
}

const freshId = groups => { for (let n = 0; ; n++) if (!groups.some(group => group.id === 'card-' + n)) return 'card-' + n }

// Move a panel. zone: 'tab' (join the target card, before `beforeKey` or at the end), 'above' or 'below' (its own
// new card next to the target). Returns the same layout object when nothing changes.
export function moveDockPanel(groups, key, targetId, zone, beforeKey = null) {
  const source = groups.find(group => group.tabs.includes(key)), target = groups.find(group => group.id === targetId)
  if (!source || !target || !['tab', 'above', 'below'].includes(zone)) return groups
  if (zone !== 'tab' && source === target && source.tabs.length === 1) return groups
  if (zone !== 'tab' && groups.length >= MAX_GROUPS && source.tabs.length > 1) return groups
  if (zone === 'tab' && source === target && (beforeKey === key || (beforeKey === null && source.tabs.at(-1) === key))) {
    return source.active === key ? groups : groups.map(group => (group === source ? { ...group, active: key } : group))
  }
  let next = groups.map(group => {
    if (group !== source) return group
    const tabs = group.tabs.filter(tab => tab !== key)
    return { ...group, tabs, active: group.active === key ? tabs[0] : group.active }
  })
  if (zone === 'tab') {
    next = next.map(group => {
      if (group.id !== targetId) return group
      const tabs = [...group.tabs], at = beforeKey && tabs.includes(beforeKey) ? tabs.indexOf(beforeKey) : tabs.length
      tabs.splice(at, 0, key)
      return { ...group, tabs, active: key }
    })
  } else {
    const at = next.findIndex(group => group.id === targetId) + (zone === 'below' ? 1 : 0)
    next.splice(at, 0, { id: freshId(next), tabs: [key], active: key })
  }
  return next.filter(group => group.tabs.length)
}

// Keyboard moves (Alt+Up / Alt+Down on a tab): into the card above or below as a tab; past the ends, its own card.
export function stepDockPanel(groups, key, direction) {
  const index = groups.findIndex(group => group.tabs.includes(key))
  if (index < 0) return groups
  const neighbour = groups[index + (direction < 0 ? -1 : 1)]
  if (neighbour) return moveDockPanel(groups, key, neighbour.id, 'tab')
  return moveDockPanel(groups, key, groups[index].id, direction < 0 ? 'above' : 'below')
}

export function activateDockPanel(groups, key) {
  return groups.map(group => (group.tabs.includes(key) && group.active !== key ? { ...group, active: key } : group))
}

export const sameDock = (a, b) => JSON.stringify(a) === JSON.stringify(b)
