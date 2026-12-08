// SPDX-License-Identifier: AGPL-3.0-only
// The editor's status bar: cursor position, connection, and the build's warnings.
import { useEffect, useState } from 'react'
import { useConnectionContext } from '@/features/ide-react/context/connection-context'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import Icon from './icon'

export default function StatusBar() {
  const [cursor, setCursor] = useState(null)
  const { isConnected } = useConnectionContext()
  const { logEntries } = useDetachCompileContext()
  useEffect(() => {
    const update = event => setCursor(event.detail)
    window.addEventListener('cursor:editor:update', update)
    return () => window.removeEventListener('cursor:editor:update', update)
  }, [])
  const warnings = logEntries?.warnings?.length || 0
  return (
    <footer className="lt-status" aria-label="Editor status">
      <span>{cursor ? `Ln ${cursor.row + 1}, Col ${cursor.column + 1}` : ''}</span>
      <span className={isConnected ? '' : 'lt-status-warn'}><Icon name={isConnected ? 'check' : 'offline'} size={12} />{isConnected ? 'Saved' : 'Offline'}</span>
      <span className="lt-status-spacer" />
      {warnings > 0 && <span><Icon name="warning" size={12} />{warnings} {warnings === 1 ? 'warning' : 'warnings'}</span>}
    </footer>
  )
}
