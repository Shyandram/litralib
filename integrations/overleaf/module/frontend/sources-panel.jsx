// SPDX-License-Identifier: AGPL-3.0-only
// Sources, the place for what the author has read: the paper's references, adding from the library, quotes, reading
// notes and highlights. It is the library panel without the Argument section, which is a place of its own.
import { useSyncExternalStore } from 'react'
import LibraryPanel from './library-panel'
import WelcomeCard from './welcome-card'
import { librarySession } from './library-session.mjs'

export function useLibrarySession(projectId) {
  const session = librarySession(projectId)
  return useSyncExternalStore(session.subscribe, session.get)
}

export default function SourcesPanel() {
  return <LibraryPanel place before={<WelcomeCard />} />
}
