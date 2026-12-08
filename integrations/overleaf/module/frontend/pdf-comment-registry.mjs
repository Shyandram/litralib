// SPDX-License-Identifier: AGPL-3.0-only
// Hands the editor's comment bridge (pdf-comment-bridge.jsx, inside Overleaf's comment providers) to the PDF
// comments in the Preview card, which sit outside those providers.
const bridges = new Map(), watchers = new Map()
const tell = projectId => { for (const watcher of watchers.get(projectId) || []) watcher() }

export function registerPdfComments(projectId, bridge) {
  bridges.set(projectId, bridge); tell(projectId)
  return () => { if (bridges.get(projectId) === bridge) { bridges.delete(projectId); tell(projectId) } }
}
export const pdfCommentBridge = projectId => bridges.get(projectId) || null
// Where each open comment's pin sits in the current build ({ threadId: { page, top } }, top in PDF points), for the
// phone Comments sheet's "Show in preview".
const pinPlaces = new Map()
export function publishPins(projectId, pins) { pinPlaces.set(projectId, pins || {}) }
export const pinFor = (projectId, threadId) => pinPlaces.get(projectId)?.[threadId] ?? null
export function watchPdfComments(projectId, watcher) {
  if (!watchers.has(projectId)) watchers.set(projectId, new Set())
  watchers.get(projectId).add(watcher)
  return () => watchers.get(projectId)?.delete(watcher)
}
