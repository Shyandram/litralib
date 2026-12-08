// SPDX-License-Identifier: AGPL-3.0-only
// Argument, the place for what the author thinks: the research map's points for the section under the cursor, coverage,
// the storyline, and linking a section to a map. It reads the library sign-in that Sources reports.
import { useProjectContext } from '@/shared/context/project-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import MapSections from './library-maps'
import { useLibrarySession } from './sources-panel'
import { LIBRARY_RETRY } from './library-session.mjs'
import { pendingMap, clearPendingMap } from './map-handoff.mjs'
import { useEffect } from 'react'
import './library-panel.scss'

export default function ArgumentPanel() {
  const { projectId } = useProjectContext()
  const { write } = usePermissionsContext()
  const session = useLibrarySession(projectId)
  // Arrived from a research map but not signed in: nothing will take the map up, so the address stops asking for it.
  useEffect(() => { if (session.known && !session.failed && !session.signedIn && pendingMap()) clearPendingMap() }, [session])
  return <div className="litralib-panel litralib-place">
    {!session.known ? <p role="status" className="litralib-status">Loading...</p>
      : session.signedIn ? <MapSections key={projectId} projectId={projectId} write={write} heading={false} />
        : session.failed ? <><p className="litralib-hint">The library could not be reached, so your research maps are not shown.</p>
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(LIBRARY_RETRY))}>Retry</button></>
          : <p className="litralib-hint">Research maps are for people who sign in to Writer with their library account.</p>}
  </div>
}
