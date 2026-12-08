// SPDX-License-Identifier: AGPL-3.0-only
// "How Writer works", shown once at the top of Sources: one line each for the three places and the Agent. Part of the
// panel, never a dialog; "Got it" hides it in this browser, and Review's "How Writer works" brings it back.
import { useEffect, useMemo, useState } from 'react'
import { welcomeState, WELCOME_EVENT, WELCOME_LINES } from './welcome.mjs'
import { showPlace } from './library-session.mjs'

const storage = () => { try { return window.localStorage } catch { return null } }

export default function WelcomeCard() {
  const welcome = useMemo(() => welcomeState(storage()), [])
  const [shown, setShown] = useState(() => !welcome.seen())
  useEffect(() => {
    const reopen = () => { welcome.reopen(); setShown(true); showPlace('sources') }
    window.addEventListener(WELCOME_EVENT, reopen)
    return () => window.removeEventListener(WELCOME_EVENT, reopen)
  }, [welcome])
  if (!shown) return null
  return <section className="litralib-welcome" aria-label="How Writer works">
    <h3>How Writer works</h3>
    <ul>{WELCOME_LINES.map(line => <li key={line.name}><strong>{line.name}:</strong> {line.text}</li>)}</ul>
    <button type="button" onClick={() => { welcome.dismiss(); setShown(false) }}>Got it</button>
  </section>
}
