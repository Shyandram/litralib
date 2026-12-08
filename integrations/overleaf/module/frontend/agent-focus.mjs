// SPDX-License-Identifier: AGPL-3.0-only
// The passage the author last selected, for the Agent panel: from the editor (agent-focus-bridge.jsx) or from the PDF
// (shell/pdf-comments.jsx, traced to its source line). The panel shows it and sends it with the request.
const state = new Map(), watchers = new Map()
const tell = projectId => { for (const watcher of watchers.get(projectId) || []) watcher() }

export const agentFocus = projectId => state.get(projectId) ?? null
export function setAgentFocus(projectId, focus) {
  if (focus) state.set(projectId, focus); else state.delete(projectId)
  tell(projectId)
}
// Clears only a selection that came from `source` (a click in the editor must not drop a PDF selection).
export function clearAgentFocus(projectId, source) {
  if (!state.has(projectId) || (source && state.get(projectId).source !== source)) return
  state.delete(projectId); tell(projectId)
}
export function watchAgentFocus(projectId, watcher) {
  if (!watchers.has(projectId)) watchers.set(projectId, new Set())
  watchers.get(projectId).add(watcher)
  return () => watchers.get(projectId)?.delete(watcher)
}

// Edits not yet sent to the server (Overleaf holds them up to 2s): the editor bridge registers how to send them now,
// so a request starts from what the author sees, new comments and just-typed text included.
const flushers = new Map()
export function registerEditFlush(projectId, flush) {
  flushers.set(projectId, flush)
  return () => { if (flushers.get(projectId) === flush) flushers.delete(projectId) }
}
export async function flushEdits(projectId) {
  try { await flushers.get(projectId)?.() } catch {}
}
