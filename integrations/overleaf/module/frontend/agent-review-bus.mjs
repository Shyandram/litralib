// SPDX-License-Identifier: AGPL-3.0-only
// Inline review in the browser (docs/superpowers/specs/2026-11-11-agent-inline-review-design.md): what the Agent panel
// (shell/agent-panel.jsx) and the editor (agent-review-extension.ts) share. "The review changed" (a turn applied or
// undone, a place decided) with the sender left out; a request to open a file at its first undecided place; and Keep /
// Revert decisions grouped per turn and file into one request. No imports, so it runs under node's test runner.
const watchers = new Map()

export function reviewChanged(projectId, source) {
  for (const [fn, owner] of [...(watchers.get(projectId) ?? [])]) if (!source || owner !== source) { try { fn() } catch {} }
}
export function watchReview(projectId, fn, owner) {
  if (!watchers.has(projectId)) watchers.set(projectId, new Map())
  watchers.get(projectId).set(fn, owner)
  return () => { watchers.get(projectId)?.delete(fn) }
}

const focus = new Map()
export function requestReviewFocus(projectId, docId) { focus.set(projectId, docId) }
export function takeReviewFocus(projectId, docId) {
  if (focus.get(projectId) !== docId) return false
  focus.delete(projectId)
  return true
}

// send(turn, file, [[place, word]]) -> promise. Decisions wait `delay` ms for more, so Keep on many places is one request.
// A flush first waits for the batch already being sent, so a Keep cannot be overtaken by a Revert all or Undo that
// flushes right after it. A batch that fails is offered to again(error, turn, file, decisions) -> the decisions to send
// once more after the next pause in `backoff` ([]: nothing left to send; null: do not retry); by default a failure
// that may pass (too many requests, a server error, offline) sends the same decisions again. One not retried, or
// still failing after the last pause, goes to onError(error, turn, file, decisions) once.
export const passingFailure = error => !Number.isInteger(error?.status) || error.status === 429 || error.status >= 500
const sameAgain = (error, turn, file, decisions) => (passingFailure(error) ? decisions : null)
export function createDecisionQueue({ send, delay = 400, schedule = (fn, ms) => setTimeout(fn, ms), onError = () => {}, again = sameAgain, backoff = [500, 1500, 4000], wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  let waiting = new Map(), timer = null, sending = Promise.resolve()
  async function deliver(turn, file, decisions, attempt = 0) {
    try { await send(turn, file, decisions) } catch (error) {
      let retry = null
      if (attempt < backoff.length) { try { retry = await again(error, turn, file, decisions) } catch { retry = null } }
      if (!Array.isArray(retry)) { onError(error, turn, file, decisions); return }
      if (!retry.length) return
      await wait(backoff[attempt])
      await deliver(turn, file, retry, attempt + 1)
    }
  }
  function flush() {
    timer = null
    const run = sending.then(async () => {
      const batch = waiting
      waiting = new Map()
      for (const { turn, file, decisions } of batch.values()) await deliver(turn, file, decisions)
    })
    sending = run.catch(() => {})
    return run
  }
  return {
    add(turn, file, place, word) {
      const key = turn + ':' + file
      if (!waiting.has(key)) waiting.set(key, { turn, file, decisions: [] })
      waiting.get(key).decisions.push([place, word])
      if (!timer) timer = schedule(() => flush(), delay) ?? true
    },
    flush,
    get size() { return waiting.size },
  }
}

// The panel sends the editor's waiting decisions before Keep all, Revert all or Undo.
const flushers = new Map()
export function registerReviewFlush(projectId, fn) {
  if (!flushers.has(projectId)) flushers.set(projectId, new Set())
  flushers.get(projectId).add(fn)
  return () => { flushers.get(projectId)?.delete(fn) }
}
export async function flushReviewDecisions(projectId) {
  for (const fn of [...(flushers.get(projectId) ?? [])]) { try { await fn() } catch {} }
}

// Before the panel's Undo (Revert all) the editor drops that turn's marks, so the Undo's own writes arriving in the
// editor are not taken for someone else's change to a place.
const releasers = new Map()
export function watchRelease(projectId, fn) {
  if (!releasers.has(projectId)) releasers.set(projectId, new Set())
  releasers.get(projectId).add(fn)
  return () => { releasers.get(projectId)?.delete(fn) }
}
export function releaseTurn(projectId, turnId) {
  for (const fn of [...(releasers.get(projectId) ?? [])]) { try { fn(turnId) } catch {} }
}
