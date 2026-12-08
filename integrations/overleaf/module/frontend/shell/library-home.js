// SPDX-License-Identifier: AGPL-3.0-only
// LitraLib's public origin (from Writer's /litralib/config), for links back to the library.
import { useEffect, useState } from 'react'

let cached = null
export default function useLibraryHome() {
  const [home, setHome] = useState(cached || '')
  useEffect(() => {
    if (cached) return
    let live = true
    fetch('/litralib/config', { headers: { Accept: 'application/json' } })
      .then(r => (r.ok ? r.json() : null))
      .then(c => { if (c?.origin) { cached = c.origin + '/'; if (live) setHome(cached) } })
      .catch(() => {})
    return () => { live = false }
  }, [])
  return home
}
