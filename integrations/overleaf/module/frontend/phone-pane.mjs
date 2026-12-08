// SPDX-License-Identifier: AGPL-3.0-only
// Which pane a phone shows (Write, PDF, Library, Files or Agent: the view bar in workspace-controls.jsx). The view bar
// registers while the window is phone-width; code outside the shell (Back after a jump, the key bar, the PDF tap bar,
// the Comments sheet) reads and changes the pane only through here. Nothing is registered on a computer.
let registered = null

// pane: 'editor' | 'pdf' | 'library' | 'files' | 'agent'
export function registerPhonePane(handlers) {
  registered = handlers
  return () => { if (registered === handlers) registered = null }
}
export const phonePane = () => registered?.current() ?? null
export function showPhonePane(pane) {
  if (!registered) return false
  registered.show(pane)
  return true
}
