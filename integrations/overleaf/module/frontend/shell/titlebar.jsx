// SPDX-License-Identifier: AGPL-3.0-only
// The 40px titlebar, fewest buttons: LitraLib, the panels toggle, the project (name and menu), search, then people,
// Comments, the Editor / Both / Preview switch, More ▾ and Share. More (more-menu.jsx) holds History, Git (when Git is
// on: module/frontend/git; not in History view, not at phone width), Layout… (not on phones) and Settings. History view
// shows "Back to editor" in the row. Overleaf's own controls (title menu, menus, share, online users) are reused.
// In focus mode only the editor shows: the controls for what is hidden (panels, comments, the PDF switch) step aside
// and "Exit focus" is always there instead.
// Phones: Comments opens Writer's Comments sheet (comments-sheet.jsx) and shows how many threads are open.
import { useLayoutContext } from '@/shared/context/layout-context'
import { useEditorContext } from '@/shared/context/editor-context'
import { useProjectContext } from '@/shared/context/project-context'
import { useRailContext } from '@/features/ide-react/context/rail-context'
import { ToolbarProjectTitle } from '@/features/ide-react/components/toolbar/project-title'
import { ToolbarMenuBar } from '@/features/ide-react/components/toolbar/menu-bar'
import { OnlineUsers } from '@/features/ide-react/components/toolbar/online-users'
import ShareProjectButton from '@/features/ide-react/components/toolbar/share-project-button'
import RequestAccessButton from '@/features/ide-react/components/toolbar/request-access-button'
import useIsNetworkStalled from '@/features/ide-react/hooks/use-is-network-stalled'
import { useState } from 'react'
import GitPanel from '../git/git-panel'
import { gitEnabled } from '../git/git-requests.mjs'
import Icon from './icon'
import useLibraryHome from './library-home'
import MoreMenu from './more-menu'
// LitraLib's own mark (the library's brand/litralib-bookmark-v1), not a generic book glyph.
import litralibMark from './litralib-mark.png'

function Tool({ icon, label, onClick, pressed, disabled, className }) {
  return <button type="button" className={'lt-icon-button' + (className ? ' ' + className : '')} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon} /></button>
}

export default function Titlebar({ leftOpen, onToggleLeft, onSearch, narrow, form, onForm, commentCount = 0 }) {
  const { view, setView, restoreView, pdfLayout, changeLayout, setSettingsShown } = useLayoutContext()
  const { isRestrictedTokenMember } = useEditorContext()
  const stalled = useIsNetworkStalled()
  const home = useLibraryHome()
  const { features } = useProjectContext(), rail = useRailContext()
  // Comments: Overleaf's review panel sits beside the text and follows the rail's review tab (tracked changes are off).
  const reviewOpen = rail.isOpen && rail.selectedTab === 'review-panel'
  const history = view === 'history'
  // Editor only, both side by side, or Preview only (Overleaf's flat layout showing the editor or the PDF).
  const mode = pdfLayout === 'sideBySide' ? 'both' : view === 'pdf' ? 'pdf' : 'tex'
  // Phones ignore the layout form (one card at a time).
  const focus = !narrow && !!form?.focus
  const [gitOpen, setGitOpen] = useState(false)
  const git = gitEnabled() && !narrow && !isRestrictedTokenMember
  return (
    <nav className="lt-titlebar ide-redesign-toolbar" aria-label="Paper actions">
      <div className="lt-titlebar-start">
        <a className="lt-mark" href={home || '/'} aria-label="LitraLib library" title="LitraLib library"><img src={litralibMark} alt="" width="22" height="22" /></a>
        {!focus && <Tool className="lt-panels-toggle" icon="sidebar" label={leftOpen ? 'Hide panels' : 'Show panels'} pressed={leftOpen} onClick={onToggleLeft} />}
        <div className="lt-project-title"><ToolbarProjectTitle /></div>
        <div className="lt-menubar"><ToolbarMenuBar /></div>
      </div>
      <button type="button" className="lt-search" onClick={onSearch} aria-label="Search this paper">
        <Icon name="search" /><span>Search</span>
      </button>
      <div className="lt-titlebar-end">
        {!stalled && <OnlineUsers />}
        <RequestAccessButton />
        {focus && <button type="button" className="lt-button lt-exit-focus" onClick={() => onForm({ focus: false })}><Icon name="close" /><span>Exit focus</span></button>}
        {history && <button type="button" className="lt-button" onClick={restoreView}><Icon name="back" /><span>Back to editor</span></button>}
        {!history && !focus && !narrow && features?.trackChangesVisible && !isRestrictedTokenMember && <Tool icon="review" label={reviewOpen ? 'Hide comments' : 'Comments'} pressed={reviewOpen} onClick={() => window.dispatchEvent(new CustomEvent('ui.toggle-review-panel'))} />}
        {!history && narrow && features?.trackChangesVisible && !isRestrictedTokenMember && (
          <button type="button" className="lt-icon-button lt-comments-button" aria-haspopup="dialog" aria-label={commentCount ? `Comments, ${commentCount} open` : 'Comments'} title="Comments"
            onClick={() => window.dispatchEvent(new CustomEvent('litralib:comments-sheet', { detail: {} }))}>
            <Icon name="review" />{commentCount > 0 && <span className="lt-comments-count">{commentCount}</span>}
          </button>
        )}
        {!history && !focus && (
          <div className="lt-segmented" role="group" aria-label="Layout">
            <Tool icon="code" label="Editor only" pressed={mode === 'tex'} onClick={() => changeLayout('flat', 'editor')} />
            <Tool icon="columns" label="Editor and preview" pressed={mode === 'both'} onClick={() => changeLayout('sideBySide', 'editor')} />
            <Tool icon="picture_as_pdf" label="Preview only" pressed={mode === 'pdf'} onClick={() => changeLayout('flat', 'pdf')} />
          </div>
        )}
        <MoreMenu
          items={[
            !history && !isRestrictedTokenMember && { label: 'History', icon: 'history', disabled: stalled, onChoose: () => setView('history') },
            !history && git && { label: 'Git', onChoose: () => setGitOpen(true) },
            { label: 'Settings', icon: 'settings', onChoose: () => setSettingsShown(true) },
          ]}
          layout={!history && !narrow ? form : null}
          onLayout={onForm}
        />
        <div className="lt-share"><ShareProjectButton /></div>
      </div>
      {gitOpen && <GitPanel onHide={() => setGitOpen(false)} />}
    </nav>
  )
}
