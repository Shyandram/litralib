// SPDX-License-Identifier: AGPL-3.0-only
// Writer's New project menu: "From a template…" (LitraLib's templates and copies of your own projects) and, when Git
// is on, "Import from Overleaf..." (Overleaf the only host, as in production) or "From Git..." (GitHub on too)
// (module/frontend/git). The hosts are asked once per page when the menu first mounts (git-requests.mjs loadHosts);
// until they are known the Overleaf wording is shown. Registered in Overleaf's importProjectFromGithubMenu slot, which
// shows only its first entry, so both items are here; each click notes its choice and opens the
// importProjectFromGithubModalWrapper slot (template-modal.jsx), which shows the matching dialog.
import { useEffect, useState } from 'react'
import { OLDropdownItem } from '@/shared/components/ol/ol-dropdown-menu'
import { cachedHosts, gitEnabled, loadHosts } from '../git/git-requests.mjs'
import { newProjectWords } from '../git/git-text.mjs'
import { chooseNewProject } from './new-project-choice.mjs'
import { installWriterMotion } from '../shell/motion.mjs'

// The project list moves like the editor (shell/motion.mjs): menus drop in, dialogs shrink away.
installWriterMotion()


export default function TemplateMenu({ onClick }) {
  const git = gitEnabled()
  const [hosts, setHosts] = useState(cachedHosts)
  useEffect(() => {
    if (!git) return
    let live = true
    void loadHosts().then(known => { if (live && known) setHosts(known) })
    return () => { live = false }
  }, [git])
  return (
    <>
      <OLDropdownItem onClick={event => { chooseNewProject('template'); onClick(event) }}>From a template…</OLDropdownItem>
      {git ? <OLDropdownItem onClick={event => { chooseNewProject('git'); onClick(event) }}>{newProjectWords(hosts).menu}</OLDropdownItem> : null}
    </>
  )
}
