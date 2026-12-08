// SPDX-License-Identifier: AGPL-3.0-only
// Whether this person is signed in to the library, as last reported for a paper. Sources asks the server; Argument and
// anything else that needs the answer reads it here, so the places agree without asking twice or reloading.
const sessions = new Map()
const UNKNOWN = Object.freeze({ known: false, signedIn: false })

export function librarySession(projectId) {
  const key = String(projectId)
  let session = sessions.get(key)
  if (session) return session
  let value = UNKNOWN
  const listeners = new Set()
  session = {
    get: () => value,
    set(signedIn) {
      const next = Boolean(signedIn)
      if (value.known && !value.failed && value.signedIn === next) return
      value = Object.freeze({ known: true, signedIn: next })
      for (const listener of [...listeners]) listener()
    },
    // The first read failed: the places stop waiting, and can say so. An answer already held is kept.
    fail() {
      if (value.known) return
      value = Object.freeze({ known: true, signedIn: false, failed: true })
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
  sessions.set(key, session)
  return session
}

// Ask the left column to show one of the paper's places (Sources, Argument, Review).
// Ask Sources to read the library again (Argument's Retry).
export const LIBRARY_RETRY = 'litralib:library-retry'
export const SHOW_PLACE = 'litralib:show-place'
export const showPlace = (place, target = globalThis) => { target.dispatchEvent?.(new CustomEvent(SHOW_PLACE, { detail: { place } })) }
