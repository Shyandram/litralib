// SPDX-License-Identifier: AGPL-3.0-only
// Review, the place for "is it ready": one row per check, each with a one-line state and one button. A state is shown
// only when this browser already knows it (a count it holds, a check run in this session); nothing here starts a check.
const count = (n, one, many) => n + ' ' + (n === 1 ? one : many)

export function reviewRows({ bridge = false, comments = null, commentsVisible = false, warnings = null, errors = 0, failed = false, reading = false, results = {} } = {}) {
  const checked = key => (typeof results[key] === 'string' && results[key] ? results[key] : 'Not checked yet')
  // A preview that failed, or has errors, is never shown as "No warnings".
  const preview = () => {
    if (errors > 0) return count(errors, 'error', 'errors') + ', ' + (warnings ? count(warnings, 'warning', 'warnings') : 'no warnings')
    if (failed) return 'The last preview failed'
    if (warnings === null && reading) return 'Reading the log...'
    return warnings === null ? 'No preview yet' : warnings ? count(warnings, 'warning', 'warnings') : 'No warnings'
  }
  return [
    { key: 'checklist', title: 'Submission checklist', state: checked('checklist'), action: 'Open checklist', disabled: !bridge },
    { key: 'bibliography', title: 'Bibliography check', state: checked('bibliography'), action: 'Check bibliography', disabled: !bridge },
    ...(commentsVisible ? [{ key: 'comments', title: 'Comments', state: comments === null ? 'Not loaded yet' : comments ? comments + ' open' : 'None open', action: 'Show comments', disabled: false }] : []),
    { key: 'warnings', title: 'Preview warnings', state: preview(), action: 'Show the log', disabled: warnings === null && !failed && !reading },
    { key: 'outline', title: 'Whole-paper outline', state: '', action: 'Open outline', disabled: !bridge },
  ]
}

// What a check reported when it last ran in this browser session, per paper (the dialogs write, Review reads).
const KEYS = ['checklist', 'bibliography'], stores = new Map()
export function reviewResults(projectId) {
  const id = String(projectId)
  let store = stores.get(id)
  if (store) return store
  let value = Object.freeze({})
  const listeners = new Set()
  store = {
    get: () => value,
    set(key, text) {
      if (!KEYS.includes(key) || typeof text !== 'string' || value[key] === text) return
      value = Object.freeze({ ...value, [key]: text.slice(0, 120) })
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
  stores.set(id, store)
  return store
}
