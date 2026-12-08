// SPDX-License-Identifier: AGPL-3.0-only
// The build chip in the editor's tab strip: build now, with the last build's time or what went wrong.
import { useEffect, useRef, useState } from 'react'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { useLayoutContext } from '@/shared/context/layout-context'
import Icon from './icon'

// onShowErrors: the shell leaves focus mode first, so the log has a Preview card to show in. On phones (narrow) the chip
// also says Recompile, since there is no room for the PDF toolbar's own button beside the text.
export default function BuildChip({ onShowErrors, narrow = false }) {
  const { compiling, startCompile, stopCompile, deliveryLatencies, logEntries, error, hasChanges, setAnimateCompileDropdownArrow, setShowLogs } = useDetachCompileContext()
  const { view, pdfLayout, changeLayout } = useLayoutContext()
  const start = useRef(null), [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!compiling) { start.current = null; return }
    start.current = performance.now(); setElapsed(0)
    const id = setInterval(() => setElapsed(performance.now() - start.current), 100)
    return () => clearInterval(id)
  }, [compiling])
  const errors = logEntries?.errors?.length || 0
  const ms = compiling ? elapsed : deliveryLatencies?.compileTimeClientE2E
  const time = ms == null ? '' : (ms / 1000).toFixed(1) + ' s'
  const state = compiling ? 'building' : error || errors ? 'failed' : time ? 'built' : 'idle'
  // After a failed build the chip opens the log (errors and warnings) in the Preview card; Recompile is beside it.
  const label = compiling ? 'Stop build' : state === 'failed' ? 'Show build errors' : 'Build' + (hasChanges ? ' (changes since the last build)' : '')
  const showErrors = () => { onShowErrors?.(); if (pdfLayout !== 'sideBySide' && view !== 'pdf') changeLayout('sideBySide', 'editor'); setShowLogs?.(true) }
  return (
    <button type="button" className={'lt-chip lt-chip-' + state} aria-label={label} title={label}
      onClick={() => compiling ? stopCompile() : state === 'failed' ? showErrors() : (setAnimateCompileDropdownArrow?.(false), startCompile())}>
      <Icon name={compiling ? 'spinner' : state === 'failed' ? 'warning' : state === 'built' ? 'check' : 'play'} />
      {narrow && !compiling && state !== 'failed' && <span className="lt-chip-word">Update preview</span>}
      <span>{compiling ? time : state === 'failed' ? (errors ? errors + (errors === 1 ? ' error' : ' errors') : 'Failed') : time || (narrow ? '' : 'Build')}</span>
    </button>
  )
}
