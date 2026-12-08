// SPDX-License-Identifier: AGPL-3.0-only
// Records the editor selection for the Agent panel (agent-focus.mjs): file, first line, offsets and text. A click that
// leaves no selection clears it. Also sends the open document's held edits when the Agent asks (registerEditFlush).
// On phones a touch selection is read on selectionchange (selection handles fire no pointerup) and when the editor
// loses focus (the key bar's Ask leaves for the Agent pane at once).
import { useEffect } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { useCodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import { setAgentFocus, clearAgentFocus, registerEditFlush } from './agent-focus.mjs'

const MAX_TEXT = 20_000, FLUSH_WAIT_MS = 3000

export default function AgentFocusBridge() {
  const { projectId } = useProjectContext(), view = useCodeMirrorViewContext()
  const { currentDocumentId, currentDocument } = useEditorOpenDocContext(), { pathInFolder } = useFileTreePathContext()
  useEffect(() => registerEditFlush(projectId, async () => {
    if (!currentDocument?.hasBufferedOps?.()) return
    currentDocument.flush()
    for (const started = Date.now(); currentDocument.hasBufferedOps() && Date.now() - started < FLUSH_WAIT_MS;) await new Promise(resolve => setTimeout(resolve, 100))
  }), [projectId, currentDocument])
  useEffect(() => {
    if (!view) return
    const read = () => {
      const { from, to } = view.state.selection.main
      const path = currentDocumentId ? pathInFolder(currentDocumentId) : null
      if (from === to || !path) { clearAgentFocus(projectId, 'editor'); return }
      const end = Math.min(to, from + MAX_TEXT), text = view.state.sliceDoc(from, end)
      if (!text.trim()) { clearAgentFocus(projectId, 'editor'); return }
      setAgentFocus(projectId, { source: 'editor', path, from, to: end, text, line: view.state.doc.lineAt(from).number, endLine: view.state.doc.lineAt(Math.max(from, end - 1)).number })
    }
    const later = () => setTimeout(read, 0)
    const phone = () => matchMedia('(max-width: 760px)').matches
    let timer = null
    const onSelection = () => {
      if (!phone()) return
      clearTimeout(timer)
      timer = setTimeout(() => { const node = window.getSelection()?.anchorNode; if (node && view.dom.contains(node)) read() }, 250)
    }
    const onBlur = () => { if (phone()) read() }
    view.dom.addEventListener('pointerup', later); view.dom.addEventListener('keyup', later)
    view.dom.addEventListener('focusout', onBlur); document.addEventListener('selectionchange', onSelection)
    return () => {
      clearTimeout(timer)
      view.dom.removeEventListener('pointerup', later); view.dom.removeEventListener('keyup', later)
      view.dom.removeEventListener('focusout', onBlur); document.removeEventListener('selectionchange', onSelection)
    }
  }, [view, currentDocumentId, pathInFolder, projectId])
  return null
}
