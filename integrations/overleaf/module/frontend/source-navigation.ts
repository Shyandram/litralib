// SPDX-License-Identifier: AGPL-3.0-only
import type { Definition } from './source-context'
import type { EditorView } from '@codemirror/view'
type NativeNavigation = {
  open: (id: string, options?: { gotoOffset: number }) => Promise<unknown>
  view: (id: string) => EditorView | undefined
  check: (signal: AbortSignal) => void
  frame?: () => Promise<unknown>
}
export async function openNativeDefinition(entry: Definition, signal: AbortSignal, native: NativeNavigation) {
  native.check(signal)
  await native.open(entry.id)
  native.check(signal)
  const deadline = performance.now() + 3000
  while (performance.now() < deadline) {
    native.check(signal)
    const view = native.view(entry.id)
    if (view) {
      if (view.state.doc.toString() !== entry.text) throw new Error('Source changed while opening. Open reference help again before jumping.')
      await native.open(entry.id, { gotoOffset: entry.offset })
      native.check(signal)
      view.focus(); return
    }
    await (native.frame ? native.frame() : new Promise(resolve => requestAnimationFrame(resolve)))
  }
  throw new Error('The source is still opening. Try reference help again.')
}
