// SPDX-License-Identifier: AGPL-3.0-only
// Reads and restores the editor's spot for "Back" (jump-back.mjs): the open file, the selection and the scroll.
// { focus: false } (Back on a phone) leaves the keyboard down and the pane as it is.
import { useEffect, useRef } from 'react'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useCodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import { registerEditorSpots } from './jump-back.mjs'

const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

export default function JumpBackBridge() {
  const view = useCodeMirrorViewContext()
  const { currentDocumentId } = useEditorOpenDocContext(), { openDocWithId } = useEditorManagerContext()
  const live = useRef({})
  live.current = { view, currentDocumentId, openDocWithId }
  useEffect(() => registerEditorSpots({
    read() {
      const { view, currentDocumentId } = live.current
      if (!view || !currentDocumentId) return null
      const { anchor, head } = view.state.selection.main
      return { docId: currentDocumentId, anchor, head, top: view.scrollDOM.scrollTop }
    },
    async restore(spot, { focus = true } = {}) {
      if (live.current.currentDocumentId !== spot.docId) {
        live.current.openDocWithId(spot.docId, { gotoOffset: spot.head, ...(focus ? {} : { keepCurrentView: true }) })
        for (let tries = 0; tries < 50 && live.current.currentDocumentId !== spot.docId; tries++) await new Promise(resolve => setTimeout(resolve, 100))
        await settle()
      }
      const { view } = live.current
      if (!view || live.current.currentDocumentId !== spot.docId) return
      const size = view.state.doc.length
      view.dispatch({ selection: { anchor: Math.min(spot.anchor, size), head: Math.min(spot.head, size) } })
      view.scrollDOM.scrollTop = spot.top
      if (focus) view.focus()
    },
  }), [])
  return null
}
