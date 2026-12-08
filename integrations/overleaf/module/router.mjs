// SPDX-License-Identifier: AGPL-3.0-only
import AuthenticationController from '../../app/src/Features/Authentication/AuthenticationController.mjs'
import AuthorizationMiddleware from '../../app/src/Features/Authorization/AuthorizationMiddleware.mjs'
import SessionManager from '../../app/src/Features/Authentication/SessionManager.mjs'
import EditorController from '../../app/src/Features/Editor/EditorController.mjs'
import ProjectGetter from '../../app/src/Features/Project/ProjectGetter.mjs'
import Settings from '@overleaf/settings'
import { fetchJson } from '@overleaf/fetch-utils'
import { RateLimiter } from '../../app/src/infrastructure/RateLimiter.mjs'
import RateLimiterMiddleware from '../../app/src/Features/Security/RateLimiterMiddleware.mjs'
import { createSourceReader, SourceContextError, selectFigureManifest } from './project-sources.mjs'
import { createLibraryClient } from './client.mjs'
import { createHandlers } from './handlers.mjs'
import { createNativeAuditHandlers, createNativeManifestHandler } from './audit/native.mjs'
import {createNativeChecklistHandlers} from './checklist/native.mjs'
import {nativeSsoBegin,nativeSsoCallback,nativeSsoGate} from './sso/native.mjs'
import {createNativeFigureHandlers} from './figures/native.mjs'
import {createNativeLibraryHandlers, accountFor, userForAccount} from './references/native.mjs'
import {createNativeAgentHandlers} from './agent/native.mjs'
import {createNativeCommentHandlers, commentsEnabled} from './comments/native.mjs'
import {createNativeGitHandlers, gitEnabled} from './git/native.mjs'
import {createNativePrivateGit} from './git/native.mjs'
import {accountRate} from './git/private.mjs'

const auditReadRateLimiter = new RateLimiter('litralib-audit-read', { points: 30, duration: 60 })
const auditCheckRateLimiter = new RateLimiter('litralib-audit-check', { points: 20, duration: 60 })
const auditKeepRateLimiter = new RateLimiter('litralib-audit-keep', { points: 60, duration: 60 })
const auditWriteRateLimiter = new RateLimiter('litralib-audit-write', { points: 20, duration: 60 })
const checklistMeasureLimiter = new RateLimiter('litralib-checklist-measure', {points:4,duration:60})
const checklistReadLimiter = new RateLimiter('litralib-checklist-read', {points:30,duration:60})
const checklistWriteLimiter = new RateLimiter('litralib-checklist-write', {points:60,duration:60})
const figureWriteLimiter=new RateLimiter('litralib-figure-write',{points:12,duration:60})
const figureReadLimiter=new RateLimiter('litralib-figure-read',{points:30,duration:60})
const referenceReadLimiter=new RateLimiter('litralib-reference-read',{points:60,duration:60})
const referenceWriteLimiter=new RateLimiter('litralib-reference-write',{points:30,duration:60})
const templateCreateLimiter=new RateLimiter('litralib-template-create',{points:10,duration:60})
const mapSectionsLimiter=new RateLimiter('litralib-map-sections',{points:60,duration:60})
// The library's Writing page acts on many projects at once (bulk archive, trash, ...); every private call comes from
// loopback, so this is one bucket for the whole library and must not be the 60 a minute the other private routes share.
const projectManageLimiter=new RateLimiter('litralib-project-manage',{points:600,duration:60})
// Typing in \cite{ asks at most a few times a second (the editor debounces and caches).
const completionLimiter=new RateLimiter('litralib-cite-completion',{points:240,duration:60})
const sourceRateLimiter = new RateLimiter('litralib-project-source-context', { points: 30, duration: 60 })
// The panel polls while a turn runs; starting a turn is also bounded by the library's weekly Pi allowance.
const agentReadLimiter=new RateLimiter('litralib-agent-read',{points:120,duration:60})
const agentWriteLimiter=new RateLimiter('litralib-agent-write',{points:20,duration:60})
// Keep and Revert on the Agent's changes in the editor: one request per decision batch (the editor groups them).
const agentReviewLimiter=new RateLimiter('litralib-agent-review',{points:120,duration:60})
// The review panel loads threads and ranges when the project opens; writing is one request per comment action.
const commentReadLimiter=new RateLimiter('litralib-comment-read',{points:120,duration:60})
const commentWriteLimiter=new RateLimiter('litralib-comment-write',{points:60,duration:60})
// Git: the panel polls a running job every 2 s; transfers are bounded again by the jobs (one per project, two in all).
const gitReadLimiter=new RateLimiter('litralib-git-read',{points:120,duration:60})
const gitWriteLimiter=new RateLimiter('litralib-git-write',{points:20,duration:60})
const gitCloneLimiter=new RateLimiter('litralib-git-clone',{points:5,duration:600})
// The library's Import from Overleaf: one loopback caller for every person, so each account has its own buckets (the
// page polls an import every 2 s) and the library as a whole a much larger safety bucket (module/git/private.mjs
// accountRate); each person's clones still count against gitCloneLimiter above, keyed as Writer's own route keys them.
const gitPrivateAccountReadLimiter=new RateLimiter('litralib-git-private-account-read',{points:300,duration:60})
const gitPrivateAccountWriteLimiter=new RateLimiter('litralib-git-private-account-write',{points:30,duration:60})
const gitPrivateReadLimiter=new RateLimiter('litralib-git-private-read',{points:3000,duration:60})
const gitPrivateWriteLimiter=new RateLimiter('litralib-git-private-write',{points:600,duration:60})

export default {
  applyNonCsrfRouter(webRouter) {
    if (!Settings.litralibSsoEnabled) return
    const limit = new RateLimiter('litralib-sso-login', { points: 30, duration: 60 })
    AuthenticationController.addEndpointToLoginWhitelist('/litralib/signin')
    AuthenticationController.addEndpointToLoginWhitelist('/litralib/sso')
    webRouter.use('/litralib',(req,res,next)=>{res.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer');next()})
    webRouter.get('/litralib/signin', RateLimiterMiddleware.rateLimit(limit), nativeSsoBegin)
    webRouter.get('/litralib/sso', nativeSsoCallback)
    webRouter.use(nativeSsoGate)
  },
  apply(webRouter, privateApiRouter) {
    const handlers = createHandlers({
      client: () => createLibraryClient({ origin: process.env.LITRALIB_URL }),
      publicOrigin: () => process.env.LITRALIB_PUBLIC_URL,
      addDocument: (...args) => EditorController.promises.addDoc(...args),
      userId: req => SessionManager.getLoggedInUserId(req.session),
    })
    const sourceDependencies = {
      getProject: projectId => ProjectGetter.promises.getProject(projectId, { _id: 1, rootFolder: 1, rootDoc_id: 1 }),
      // Same native document-updater API as getDocument, with the snapshot's
      // AbortSignal so deadline expiry cancels running source HTTP reads.
      getDocument: (projectId, docId, signal) => fetchJson(
        Settings.apis.documentupdater.url.replace(/\/$/, '') +
          '/project/' + projectId + '/doc/' + docId + '?fromVersion=-1', { signal }),
    }
    const readSources = createSourceReader(sourceDependencies)
    const readBibliography = createSourceReader({ ...sourceDependencies, bibliography: true })
    const checklist = createNativeChecklistHandlers({readSources})
    const figures=createNativeFigureHandlers({readSources:createSourceReader({...sourceDependencies,figures:true})})
    const login = AuthenticationController.requireLogin()
    webRouter.post('/project/:Project_id/litralib/checklist/measure', login,
      AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(checklistMeasureLimiter, {params:['Project_id']}), checklist.measure)
    webRouter.get('/project/:Project_id/litralib/checklist', login,
      AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(checklistReadLimiter, {params:['Project_id']}), checklist.read)
    webRouter.post('/project/:Project_id/litralib/checklist', login,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,
      RateLimiterMiddleware.rateLimit(checklistWriteLimiter, {params:['Project_id']}), checklist.change)
    webRouter.get('/project/:Project_id/litralib/figures',login,AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(figureReadLimiter,{params:['Project_id']}),figures.read)
    for(const action of ['preview','apply','undo','recover'])webRouter.post('/project/:Project_id/litralib/figures/'+action,login,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,RateLimiterMiddleware.rateLimit(figureWriteLimiter,{params:['Project_id']}),figures[action])
    const {references,quotes,notes,maps,mapSections,signOut,projects,templates}=createNativeLibraryHandlers({readBibliography,readSources})
    webRouter.get('/project/:Project_id/litralib/references',login,AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(referenceReadLimiter,{params:['Project_id']}),references.list)
    webRouter.post('/project/:Project_id/litralib/references/search',login,AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(referenceReadLimiter,{params:['Project_id']}),references.search)
    // \cite{ completion suggests library papers only to people who can add them (the add itself rechecks write access).
    webRouter.post('/project/:Project_id/litralib/references/complete',login,AuthorizationMiddleware.ensureUserCanWriteProjectContent,
      RateLimiterMiddleware.rateLimit(completionLimiter,{params:['Project_id']}),references.complete)
    for(const action of ['plan','link','updated','unlink','add'])webRouter.post('/project/:Project_id/litralib/references/'+action,login,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,RateLimiterMiddleware.rateLimit(referenceWriteLimiter,{params:['Project_id']}),references[action])
    webRouter.get('/project/:Project_id/litralib/quotes',login,AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(referenceReadLimiter,{params:['Project_id']}),quotes.list)
    webRouter.post('/project/:Project_id/litralib/quotes/highlights',login,AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(referenceReadLimiter,{params:['Project_id']}),quotes.highlights)
    for(const action of ['plan','record','remove'])webRouter.post('/project/:Project_id/litralib/quotes/'+action,login,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,RateLimiterMiddleware.rateLimit(referenceWriteLimiter,{params:['Project_id']}),quotes[action])
    webRouter.post('/project/:Project_id/litralib/notes',login,AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(referenceReadLimiter,{params:['Project_id']}),notes.read)
    webRouter.get('/project/:Project_id/litralib/maps',login,AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(referenceReadLimiter,{params:['Project_id']}),maps.list)
    for(const action of ['maps','map'])webRouter.post('/project/:Project_id/litralib/maps/'+(action==='maps'?'list':'map'),login,AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(referenceReadLimiter,{params:['Project_id']}),maps[action])
    for(const action of ['plan','record','review','remove'])webRouter.post('/project/:Project_id/litralib/maps/'+action,login,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,RateLimiterMiddleware.rateLimit(referenceWriteLimiter,{params:['Project_id']}),maps[action])
    // The library's "Used in Writer": loopback + shared secret, no session or CSRF; the public gateway blocks /internal/.
    privateApiRouter.post('/internal/litralib/map-sections',RateLimiterMiddleware.rateLimit(mapSectionsLimiter),mapSections)
    // LitraLib sign-out ends the account's Writer sessions at once (same loopback + secret rule).
    privateApiRouter.post('/internal/litralib/signout',RateLimiterMiddleware.rateLimit(mapSectionsLimiter),signOut)
    // LitraLib's "Writing projects" page and "Write in Writer" (same loopback + secret rule).
    privateApiRouter.post('/internal/litralib/projects',RateLimiterMiddleware.rateLimit(mapSectionsLimiter),projects.list)
    privateApiRouter.post('/internal/litralib/projects/create',RateLimiterMiddleware.rateLimit(mapSectionsLimiter),projects.create)
    privateApiRouter.post('/internal/litralib/projects/add-paper',RateLimiterMiddleware.rateLimit(mapSectionsLimiter),projects.addPaper)
    // The library's paper page and Notes: which of the person's projects cite a paper or quote their highlights on it.
    privateApiRouter.post('/internal/litralib/projects/uses',RateLimiterMiddleware.rateLimit(mapSectionsLimiter),projects.uses)
    // The Writing page's rename, copy, archive, trash, delete and leave (projects/private.mjs checks role and state).
    privateApiRouter.post('/internal/litralib/projects/manage',RateLimiterMiddleware.rateLimit(projectManageLimiter),projects.manage)
    // Writer's New project -> From a template…: LitraLib's templates and the person's own projects to copy.
    webRouter.get('/litralib/templates',login,RateLimiterMiddleware.rateLimit(referenceReadLimiter),templates.choices)
    webRouter.post('/litralib/templates/create',login,RateLimiterMiddleware.rateLimit(templateCreateLimiter),templates.create)
    // Git (module/git/handlers.mjs): saved access and clones are personal; status needs read access, the rest write
    // access. LITRALIB_WRITING_GIT=off (or no usable vault secret) leaves the routes out, so they answer 404.
    let gitOperations=null
    if(gitEnabled()){
      const git=createNativeGitHandlers()
      gitOperations=git.operations
      const gitRead=RateLimiterMiddleware.rateLimit(gitReadLimiter),gitWrite=RateLimiterMiddleware.rateLimit(gitWriteLimiter),gitClone=RateLimiterMiddleware.rateLimit(gitCloneLimiter)
      webRouter.get('/litralib/git/credentials',login,gitRead,git.credentialsList)
      webRouter.post('/litralib/git/credentials',login,gitWrite,git.credentialsAdd)
      webRouter.post('/litralib/git/credentials/delete',login,gitWrite,git.credentialsDelete)
      webRouter.post('/litralib/git/clone',login,gitClone,git.cloneStart)
      webRouter.get('/litralib/git/clone/:job',login,gitRead,git.cloneState)
      webRouter.get('/project/:Project_id/litralib/git',login,AuthorizationMiddleware.ensureUserCanReadProject,gitRead,git.status)
      for(const action of ['connect','disconnect','pull','push','replace'])webRouter.post('/project/:Project_id/litralib/git/'+action,login,
        AuthorizationMiddleware.ensureUserCanWriteProjectContent,gitWrite,git[action])
      webRouter.post('/project/:Project_id/litralib/git/replace/preview',login,AuthorizationMiddleware.ensureUserCanWriteProjectContent,gitWrite,git.replacePreview)
    }
    // Import from Overleaf on the library's Writing page (module/git/private.mjs; loopback + shared secret, the same
    // operations as above). Registered with Git on or off (off: access says enabled:false, the rest answer 404). The
    // limits answer in JSON (the library reads a sentence), so they run inside the handlers, not as middleware.
    const gitPrivate=createNativePrivateGit({operations:gitOperations,userForAccount,
      limitClone:userId=>gitCloneLimiter.consume(String(userId),1,{method:'userId'}),
      rate:{read:accountRate({account:gitPrivateAccountReadLimiter,all:gitPrivateReadLimiter}),write:accountRate({account:gitPrivateAccountWriteLimiter,all:gitPrivateWriteLimiter})}})
    privateApiRouter.post('/internal/litralib/git/access',gitPrivate.access)
    privateApiRouter.post('/internal/litralib/git/access/add',gitPrivate.accessAdd)
    privateApiRouter.post('/internal/litralib/git/import',gitPrivate.import)
    privateApiRouter.post('/internal/litralib/git/import/state',gitPrivate.importState)
    // Agent turns are personal and edit the project, so every route needs write access.
    const agent=createNativeAgentHandlers({readSources,accountFor})
    webRouter.get('/project/:Project_id/litralib/agent',login,AuthorizationMiddleware.ensureUserCanWriteProjectContent,
      RateLimiterMiddleware.rateLimit(agentReadLimiter,{params:['Project_id']}),agent.read)
    // settings: the person's "When the Agent edits" (for all of their projects).
    for(const action of ['start','undo','cancel','dequeue','clear','comment','batch','apply','discard','settings'])webRouter.post('/project/:Project_id/litralib/agent/'+action,login,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,RateLimiterMiddleware.rateLimit(agentWriteLimiter,{params:['Project_id']}),agent[action])
    // Inline review: the undecided places of one document, Keep / Revert per place or Keep all, one file reverted.
    webRouter.get('/project/:Project_id/litralib/agent/review',login,AuthorizationMiddleware.ensureUserCanWriteProjectContent,
      RateLimiterMiddleware.rateLimit(agentReadLimiter,{params:['Project_id']}),agent.review)
    // Agent history: the person's chats (?q= searches), one chat's turns, and opening, renaming and deleting chats.
    for(const [action,handler] of [['chats','chats'],['chat','chat']])webRouter.get('/project/:Project_id/litralib/agent/'+action,login,AuthorizationMiddleware.ensureUserCanWriteProjectContent,
      RateLimiterMiddleware.rateLimit(agentReadLimiter,{params:['Project_id']}),agent[handler])
    for(const [action,handler] of [['open-chat','openChat'],['rename-chat','renameChat'],['delete-chat','deleteChat'],['forget','forget']])webRouter.post('/project/:Project_id/litralib/agent/'+action,login,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,RateLimiterMiddleware.rateLimit(agentWriteLimiter,{params:['Project_id']}),agent[handler])
    for(const [action,handler] of [['decide','decide'],['revert-file','revertFile']])webRouter.post('/project/:Project_id/litralib/agent/'+action,login,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,RateLimiterMiddleware.rateLimit(agentReviewLimiter,{params:['Project_id']}),agent[handler])
    // Comments (CE's review panel; tracked changes stay off). Viewers may comment, as realtime lets them add a comment
    // range; token-link users may not. Only editors resolve, reopen or delete threads, or delete others' messages.
    if(commentsEnabled()){
      const comments=createNativeCommentHandlers()
      const P='/project/:Project_id', read=[login,AuthorizationMiddleware.ensureUserCanReadProject]
      const readLimit=RateLimiterMiddleware.rateLimit(commentReadLimiter,{params:['Project_id']})
      const writeLimit=RateLimiterMiddleware.rateLimit(commentWriteLimiter,{params:['Project_id']})
      const speak=[...read,AuthorizationMiddleware.blockRestrictedUserFromProject,writeLimit]
      const decide=[login,AuthorizationMiddleware.ensureUserCanDeleteOrResolveThread,writeLimit]
      webRouter.get(P+'/threads',...read,readLimit,comments.threads)
      webRouter.get(P+'/ranges',...read,readLimit,comments.ranges)
      webRouter.get(P+'/changes/users',...read,readLimit,comments.changeUsers)
      webRouter.post(P+'/thread/:thread_id/messages',...speak,comments.addMessage)
      webRouter.post(P+'/thread/:thread_id/messages/:message_id/edit',...speak,comments.editMessage)
      webRouter.delete(P+'/thread/:thread_id/own-messages/:message_id',...speak,comments.deleteOwnMessage)
      webRouter.delete(P+'/thread/:thread_id/messages/:message_id',login,AuthorizationMiddleware.ensureUserCanWriteProjectContent,writeLimit,comments.deleteMessage)
      webRouter.post(P+'/doc/:doc_id/thread/:thread_id/resolve',...decide,comments.resolve)
      webRouter.post(P+'/doc/:doc_id/thread/:thread_id/reopen',...decide,comments.reopen)
      webRouter.delete(P+'/doc/:doc_id/thread/:thread_id',...decide,comments.deleteThread)
    }
    const audit = createNativeAuditHandlers({ readSources, readBibliography })
    privateApiRouter.get('/internal/litralib/project/:project_id/bibliography-manifest',
      AuthenticationController.requirePrivateApiAuth(), createNativeManifestHandler())
    privateApiRouter.get('/internal/litralib/project/:project_id/figure-manifest',
      AuthenticationController.requirePrivateApiAuth(), createNativeManifestHandler({selectManifest:selectFigureManifest,label:'figure'}))
    webRouter.get('/project/:Project_id/litralib/audit', login,
      AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(auditReadRateLimiter, { params: ['Project_id'] }), audit.report)
    webRouter.post('/project/:Project_id/litralib/audit/check', login,
      AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(auditCheckRateLimiter, { params: ['Project_id'] }), audit.check)
    webRouter.post('/project/:Project_id/litralib/audit/keep', login,
      AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(auditKeepRateLimiter, { params: ['Project_id'] }), audit.keep)
    for (const action of ['apply', 'undo', 'recover']) {
      webRouter.post('/project/:Project_id/litralib/audit/' + action, login,
        AuthorizationMiddleware.ensureUserCanWriteProjectContent,
        RateLimiterMiddleware.rateLimit(auditWriteRateLimiter, { params: ['Project_id'] }), audit[action])
    }
    webRouter.get('/project/:Project_id/litralib/sources', login,
      AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(sourceRateLimiter, { params: ['Project_id'] }),
      async (req, res) => {
        res.set('Cache-Control', 'private, no-store')
        try { res.json(await readSources(req.params.Project_id)) }
        catch (error) {
          res.status(error instanceof SourceContextError ? error.status : 502)
            .json({ error: error instanceof SourceContextError ? error.message : 'Project source context is unavailable. Retry.' })
        }
      })
    webRouter.get('/litralib/open', login, handlers.open)
    webRouter.get('/litralib/config', login, handlers.config)
    // Registered under Overleaf's normal CSRF middleware, not its public/private bypass routers.
    webRouter.post('/litralib/query', login, handlers.query)
    webRouter.post('/project/:Project_id/litralib/import', login,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent, handlers.importDocument)
  },
}
