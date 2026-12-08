// SPDX-License-Identifier: AGPL-3.0-only
// What the comment reply box and the Agent panel share in the browser. The reply box says when it has asked the Agent
// (the panel then reloads its requests), and both read whether this person can ask the Agent here: once a minute at
// most, however many comment threads are open. No imports, so it also runs under node's test runner.
const watchers = new Map()

export function agentRequestsChanged(projectId) {
  for (const watcher of [...(watchers.get(projectId) || [])]) { try { watcher() } catch {} }
}
export function watchAgentRequests(projectId, fn) {
  if (!watchers.has(projectId)) watchers.set(projectId, new Set())
  watchers.get(projectId).add(fn)
  return () => { watchers.get(projectId)?.delete(fn) }
}

const KEEP_MS = 60_000
const known = new Map() // projectId -> { at, access (a promise) }
const last = new Map() // projectId -> the last answer that was read (kept when a later read fails)

// The `access` of GET .../litralib/agent, or null when this person may not use the Agent in this paper (kept, like
// an answer) or the request failed (asked again next time; the last answer read, if any, is given meanwhile).
export function agentAccess(projectId) {
  const kept = known.get(projectId)
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.access
  const entry = { at: Date.now(), access: null }
  entry.access = (async () => {
    try {
      const response = await fetch(`/project/${projectId}/litralib/agent`, { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30000) })
      if (response.status === 403) { last.set(projectId, null); return null }
      if (!response.ok) throw new Error('unavailable')
      const access = (await response.json())?.access
      const answer = access && typeof access === 'object' ? access : null
      if (!answer?.unavailable) last.set(projectId, answer)
      return answer?.unavailable && last.has(projectId) ? last.get(projectId) : answer
    } catch {
      if (known.get(projectId) === entry) known.delete(projectId)
      return last.get(projectId) ?? null
    }
  })()
  known.set(projectId, entry)
  return entry.access
}
// The panel loads the same answer with its requests; sharing it saves the reply boxes a request.
export function publishAgentAccess(projectId, access) {
  // The library did not answer this time: what is known stays.
  if (access?.unavailable && last.has(projectId)) return
  if (access && typeof access === 'object' && !access.unavailable) last.set(projectId, access)
  known.set(projectId, { at: Date.now(), access: Promise.resolve(access && typeof access === 'object' ? access : null) })
}
