// SPDX-License-Identifier: AGPL-3.0-only
// A request another panel prepares for the Agent (Argument's "Draft from these points"): held per paper until the
// Agent panel takes it into its composer. Nothing is sent from here; the author still presses Send.
const held = new Map(), watchers = new Map()

export const DRAFT_REQUEST = 'Draft this section from its points. Keep what is already written and cite only keys that exist.'
// window event asking the shell to show a dock panel: detail { panel: 'agent' }.
export const SHOW_PANEL = 'litralib:show-panel'

export function prepareRequest(projectId, text) {
  if (typeof text !== 'string' || !text.trim()) return
  held.set(projectId, text.trim())
  for (const watcher of [...(watchers.get(projectId) || [])]) watcher()
}
// Read once: the panel that takes it owns it.
export function takePrepared(projectId) {
  const text = held.get(projectId) ?? null
  held.delete(projectId)
  return text
}
export function watchPrepared(projectId, watcher) {
  if (!watchers.has(projectId)) watchers.set(projectId, new Set())
  watchers.get(projectId).add(watcher)
  return () => watchers.get(projectId)?.delete(watcher)
}
// What the composer holds after a prepared request arrives: what the author typed is never lost.
export function mergePrepared(current, prepared) {
  const typed = String(current ?? '').trim()
  if (!typed) return prepared
  if (typed.includes(prepared)) return current
  return typed + '\n\n' + prepared
}
