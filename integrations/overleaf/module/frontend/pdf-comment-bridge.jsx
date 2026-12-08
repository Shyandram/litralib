// SPDX-License-Identifier: AGPL-3.0-only
// The editor side of comments on the PDF (shell/pdf-comments.jsx). Rendered inside the source editor, where Overleaf's
// comment providers live, it creates a comment on the passage SyncTeX found (Overleaf's own addComment, so the thread
// is the same one the Comments panel shows), opens a thread in the editor, and reports when threads change.
// The phone Comments sheet (shell/comments-sheet.jsx) also replies, resolves and comments on the editor selection
// through it, with the same thread actions Overleaf's own panel uses.
import { useEffect, useRef } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { useThreadsContext, useThreadsActionsContext } from '@/features/review-panel/context/threads-context'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { useCodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import { useRailContext } from '@/features/ide-react/context/rail-context'
import { addCommentRangesField, removeNewCommentRangeEffect } from '@/features/source-editor/extensions/add-comment'
import { registerPdfComments } from './pdf-comment-registry.mjs'
import { locateSelection, sourcePath } from './shell/pdf-comment-text.mjs'

// Messages meant for the author (the Preview shows them as they are).
export class PdfCommentError extends Error { constructor(message) { super(message); this.userFacing = true } }

const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()))
async function until(check, signal, timeout = 8000) {
  const started = Date.now()
  while (!check()) {
    if (signal?.aborted) throw new PdfCommentError('Cancelled.')
    if (Date.now() - started > timeout) throw new PdfCommentError('The file did not open. Try again.')
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

export default function PdfCommentBridge() {
  const { projectId, features } = useProjectContext()
  return features?.trackChangesVisible ? <Bridge projectId={projectId} /> : null
}

function Bridge({ projectId }) {
  const threads = useThreadsContext(), actions = useThreadsActionsContext()
  const manager = useEditorManagerContext(), openDoc = useEditorOpenDocContext(), paths = useFileTreePathContext()
  const view = useCodeMirrorViewContext(), rail = useRailContext()
  const live = useRef(null), listeners = useRef(new Set())
  live.current = { threads, actions, manager, openDoc, paths, view, rail }

  useEffect(() => registerPdfComments(projectId, {
    threads: () => live.current.threads,
    subscribe: listener => { listeners.current.add(listener); return () => listeners.current.delete(listener) },
    // Comment on the passage: open its file at the line, find the selected words there, add the comment.
    // stay: true (phones) keeps the pane that is showing and does not open the review panel.
    async add({ file, line, selected, content, signal, stay = false }) {
      const found = live.current.paths.findEntityByPath(sourcePath(file))
      if (!found || found.type !== 'doc') throw new PdfCommentError('This passage comes from a file that cannot hold comments.')
      const docId = found.entity._id
      if (live.current.openDoc.currentDocumentId !== docId) live.current.manager.openDocWithId(docId, { gotoLine: line, ...(stay ? { keepCurrentView: true } : {}) })
      await until(() => live.current.openDoc.currentDocumentId === docId && live.current.openDoc.currentDocument?.doc_id === docId, signal)
      await frame(); await frame()
      const { view: editor, actions: current } = live.current
      const text = editor.state.doc.toString(), range = locateSelection(text, line, selected)
      if (!range) throw new PdfCommentError('The passage could not be found in the source. Update the preview and try again.')
      editor.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      await current.addComment(range.from, text.slice(range.from, range.to), content)
      if (!stay) live.current.rail.openTab('review-panel')
      return { docId, exact: range.exact }
    },
    // Show a thread in the editor: its file at the commented text, with the Comments panel open (panel: false, on
    // phones, shows the editor pane only).
    reveal({ docId, offset }, { panel = true } = {}) {
      live.current.manager.openDocWithId(docId, { gotoOffset: offset })
      if (panel) live.current.rail.openTab('review-panel')
    },
    reply: (threadId, content) => live.current.actions.addMessage(threadId, content),
    resolve: (threadId, docId) => live.current.actions.resolveThread(threadId, docId),
    currentDocId: () => live.current.openDoc.currentDocumentId ?? null,
    pathOf: docId => live.current.paths.pathInFolder(docId) ?? '',
    // The editor's main selection, for a new comment on it.
    selection() {
      const { view: editor, openDoc } = live.current
      if (!editor || !openDoc.currentDocumentId) return null
      const { from, to } = editor.state.selection.main
      if (from === to) return null
      return { docId: openDoc.currentDocumentId, from, to, text: editor.state.sliceDoc(from, to) }
    },
    async addAtSelection(content, sel) {
      const { view: editor, openDoc, actions: current } = live.current
      if (!sel || !editor || openDoc.currentDocumentId !== sel.docId || editor.state.sliceDoc(sel.from, sel.to) !== sel.text) throw new PdfCommentError('The selected text changed. Select it again.')
      await current.addComment(sel.from, sel.text, content)
    },
    // Overleaf's own add-comment (Ctrl+Shift+C, the toolbar) marks the passage while its panel's box is open; on
    // phones the sheet takes over, so the mark is removed as that box's Cancel does.
    clearPendingComment() {
      const editor = live.current.view
      const ranges = editor?.state.field(addCommentRangesField, false)
      if (!ranges) return
      const ids = []
      ranges.between(0, editor.state.doc.length, (from, to, value) => { if (value.spec?.id) ids.push(value.spec.id) })
      if (ids.length) editor.dispatch({ effects: ids.map(id => removeNewCommentRangeEffect.of(id)) })
    },
  }), [projectId])

  useEffect(() => { for (const listener of listeners.current) listener() }, [threads])
  return null
}
