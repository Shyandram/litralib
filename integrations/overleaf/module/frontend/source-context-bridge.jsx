// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { openNativeDefinition } from './source-navigation'
import { createSourceSession } from './source-session'
import { registerSourceBridge, sourceView } from './source-registry'
import getMeta from '@/utils/meta'
import { createAuditSession } from './audit-session.mjs'
import BibliographyReviewDialog from './bibliography-review-dialog'
import ProjectOutlineDialog from './project-outline-dialog'
import HighlightDialog from './highlight-dialog'
import ChecklistDialog from './checklist-dialog'
import {createChecklistClient} from './checklist-client.mjs'
import {createFigureClient} from './figure-client.mjs'
import {loadFigureAsset} from './figure-asset.mjs'
import PdfCommentBridge from './pdf-comment-bridge'
import AgentFocusBridge from './agent-focus-bridge'
import JumpBackBridge from './jump-back-bridge'
import KeyBar from './shell/key-bar'
import './source-reference.scss'
// After the dialogs' own files (imported with the dialogs above), so the shared look wins.
import './writer-dialogs.scss'
export default function SourceContextBridge() {
  const { projectId, project } = useProjectContext(), { fileTreeData } = useFileTreeData(), manager = useEditorManagerContext()
  const current = useRef({ projectId, manager }), session = useRef(null)
  current.current = { projectId, manager, rootDocumentId: project?.rootDocId || null }
  const [notice, setNotice] = useState(''), [reviewProject, setReviewProject] = useState(''), [outlineProject, setOutlineProject] = useState(''), [highlight, setHighlight] = useState(null), [checklistProject,setChecklistProject] = useState(''), [ownedSession, setOwnedSession] = useState(null)
  useEffect(() => {
    let disposed = false
    setNotice(''); setReviewProject(''); setOutlineProject(''); setHighlight(null); setChecklistProject('')
    const ownerId=getMeta('ol-user')?.id
    const check = signal => { signal.throwIfAborted(); if (disposed || current.current.projectId !== projectId || getMeta('ol-user')?.id !== ownerId) throw new Error('The paper or account changed.') }
    const context = createSourceSession({
      readAsset:async(asset,signal,navigationCurrent)=>{check(signal);return loadFigureAsset({projectId,asset,signal,current:()=>!disposed&&current.current.projectId===projectId&&getMeta('ol-user')?.id===ownerId&&navigationCurrent()})},
      flush: async signal => { check(signal); await current.current.manager.openDocs.awaitBufferedOps(signal); check(signal) },
      readSnapshot: async signal => {
        check(signal)
        const response = await fetch(`/project/${projectId}/litralib/sources`, { credentials: 'same-origin', headers: { Accept: 'application/json' }, signal })
        if (response.redirected || response.status === 401) throw new Error('Sign in to Writer again, then reopen reference help.')
        if (response.status === 403) throw new Error('Your access to this paper changed. Reopen the paper or ask its owner.')
        const body = await response.json().catch(() => null)
        if (!response.ok) throw new Error(body?.error || 'Source context is unavailable. Retry shortly.')
        if (!body || typeof body.revision !== 'string' || !Array.isArray(body.limited) || !body.limited.every(value => typeof value === 'string') ||
          !Array.isArray(body.documents) || body.documents.length > 80 || !body.documents.every(doc => doc && typeof doc.id === 'string' && typeof doc.path === 'string' && typeof doc.text === 'string' && Number.isSafeInteger(doc.version) && doc.version >= 0)) {
          throw new Error('The paper’s sources could not be read. Refresh or reopen this paper.')
        }
        if (body?.rootDocumentId != null && (typeof body.rootDocumentId !== 'string' || !Array.isArray(body.documents) || !body.documents.some(doc => doc.id === body.rootDocumentId && /\.tex$/i.test(doc.path)))) throw new Error('The main document is unavailable in project source context.')
        check(signal); return body
      },
      openDefinition: (entry, signal, navigationCurrent) => openNativeDefinition(entry, signal, {
        check: signal => { check(signal); if (!navigationCurrent()) throw new Error('The source view closed or changed. Reopen it before jumping.') },
        open: (id, options) => current.current.manager.openDocWithId(id, options),
        view: id => sourceView(projectId, id),
      }),
    })
    const audit = createAuditSession({
      projectId, userId: getMeta('ol-user').id, csrf: () => getMeta('ol-csrfToken'),
      current: () => !disposed && current.current.projectId === projectId,
      flush: async signal => { check(signal); await current.current.manager.openDocs.awaitBufferedOps(signal); check(signal) },
    })
    const checklistFactory=()=>createChecklistClient({projectId,userId:ownerId,csrf:()=>getMeta('ol-csrfToken'),current:()=>!disposed&&current.current.projectId===projectId&&getMeta('ol-user').id===ownerId,flush:async signal=>{check(signal);await current.current.manager.openDocs.awaitBufferedOps(signal);check(signal)}})
    const figureFactory=()=>createFigureClient({projectId,userId:ownerId,csrf:()=>getMeta('ol-csrfToken'),current:()=>!disposed&&current.current.projectId===projectId&&getMeta('ol-user').id===ownerId,flush:async signal=>{check(signal);await current.current.manager.openDocs.awaitBufferedOps(signal);check(signal)}})
    session.current = context
    setOwnedSession({ projectId, session: context, audit, checklistFactory, figureFactory })
    const unregister = registerSourceBridge(projectId, { session: context, openReview: () => { if (!disposed) { setChecklistProject(''); setHighlight(null); setOutlineProject(''); setReviewProject(projectId) } }, openOutline: () => { if (!disposed) { setChecklistProject(''); setHighlight(null); setReviewProject(''); setOutlineProject(projectId) } }, openChecklist:()=>{if(!disposed){setHighlight(null);setOutlineProject('');setReviewProject('');setChecklistProject(projectId)}}, rootDocumentId: () => current.current.rootDocumentId, openHighlights: capture => { if (!disposed && capture.identity.projectId === projectId) { setChecklistProject(''); setReviewProject(''); setOutlineProject(''); setHighlight(capture) } }, notify: message => { if (!disposed) setNotice(message) } })
    return () => { disposed = true; audit.dispose(); context.dispose(); unregister(); session.current = null }
  }, [projectId])
  useEffect(() => { session.current?.invalidate() }, [fileTreeData])
  return <><PdfCommentBridge /><AgentFocusBridge /><JumpBackBridge /><KeyBar />{checklistProject===projectId&&ownedSession?.projectId===projectId&&<ChecklistDialog key={projectId} createClient={ownedSession.checklistFactory} createFigureClient={ownedSession.figureFactory} session={ownedSession.session} onClose={()=>setChecklistProject('')} />}{highlight?.identity.projectId === projectId && ownedSession?.projectId === projectId && <HighlightDialog key={projectId} initial={highlight} session={ownedSession.session} onClose={() => setHighlight(null)} />}{outlineProject === projectId && ownedSession?.projectId === projectId && <ProjectOutlineDialog key={projectId} session={ownedSession.session} onClose={() => setOutlineProject('')} />}{reviewProject === projectId && ownedSession?.projectId === projectId && <BibliographyReviewDialog key={projectId} session={ownedSession.session} audit={ownedSession.audit} onClose={() => setReviewProject('')} />}
    {notice ? <div className="writer-source-notice" role="status"><span>{notice}</span><button type="button" aria-label="Dismiss reference notice" onClick={() => setNotice('')}>×</button></div> : null}</>
}
