// SPDX-License-Identifier: AGPL-3.0-only
import type { EditorView } from '@codemirror/view'
import type {HighlightCapture} from './highlight-edit'
import type { SourceSession } from './source-session'
type Bridge = { session: SourceSession; notify: (message: string) => void; openReview: () => void; openOutline: () => void; openChecklist: () => void; openHighlights: (capture:HighlightCapture) => void; rootDocumentId: () => string | null }
const bridges = new Map<string, Bridge>()
const views = new Map<EditorView, { projectId: string; docId: string; tex: boolean }>()
export const sourceBridge = (projectId: string) => bridges.get(projectId)
export function registerSourceBridge(projectId: string, bridge: Bridge) {
  bridges.set(projectId, bridge)
  return () => { if (bridges.get(projectId) === bridge) bridges.delete(projectId); bridge.session.dispose() }
}
export function registerSourceView(view: EditorView, projectId: string, docId: string, tex: boolean) {
  views.set(view, { projectId, docId, tex })
  return () => views.delete(view)
}
export const sourceViewIdentity = (view: EditorView) => views.get(view)
export function sourceView(projectId: string, docId: string): EditorView | undefined {
  for (const [view, identity] of views) if (identity.projectId === projectId && identity.docId === docId && view.dom.isConnected) return view
}
// The editor the author is working in: the most recently opened, still-connected source view of this paper.
export function activeSourceView(projectId: string): { view: EditorView; docId: string; tex: boolean } | undefined {
  let found: { view: EditorView; docId: string; tex: boolean } | undefined
  for (const [view, identity] of views) if (identity.projectId === projectId && view.dom.isConnected) found = { view, docId: identity.docId, tex: identity.tex }
  return found
}
