// SPDX-License-Identifier: AGPL-3.0-only
import mongodb from 'mongodb-legacy'
import Settings from '@overleaf/settings'
import { createAuditOperations } from './operations.mjs'
import { createNativeTransactionClient } from './native-transactions.mjs'
import { getCollectionInternal } from '../../../app/src/infrastructure/mongodb.mjs'
import AuthorizationManager from '../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import TokenAccessHandler from '../../../app/src/Features/TokenAccess/TokenAccessHandler.mjs'
import SessionManager from '../../../app/src/Features/Authentication/SessionManager.mjs'
import { parseReq,z } from '../../../app/src/infrastructure/Validation.mjs'
import { createAuditStore } from './store.mjs'
import { createAuditHandlers } from './handlers.mjs'
import { createAuditRequestReader } from './request.mjs'
import ProjectGetter from '../../../app/src/Features/Project/ProjectGetter.mjs'
import { createManifestHandler } from './manifest-handler.mjs'
import { nativeAuditEngine } from './native-provider.mjs'
export function createNativeAuditHandlers({readSources,readBibliography}){
  return createAuditHandlers({
    readRequest:createAuditRequestReader({parseReq,z}),
    userId:req=>SessionManager.getLoggedInUserId(req.session),
    readSources,engine:nativeAuditEngine,
    canWrite:(req,scope)=>AuthorizationManager.promises.canUserWriteProjectContent(SessionManager.getLoggedInUserId(req.session),scope.projectId,TokenAccessHandler.getRequestToken(req,scope.projectId)),
    operations:createAuditOperations({readBibliography,native:createNativeTransactionClient({origin:Settings.apis.documentupdater.url})}),
    store:async req=>createAuditStore({
      collection:await getCollectionInternal('litralibAuditReports'),
      documentBytes:mongodb.BSON.calculateObjectSize,
      authorize:async(scope,{write})=>{
        const user=SessionManager.getLoggedInUserId(req.session)
        if(String(user||'')!==scope.userId)return false
        const token=TokenAccessHandler.getRequestToken(req,scope.projectId)
        const check=write?AuthorizationManager.promises.canUserWriteProjectContent:AuthorizationManager.promises.canUserReadProject
        return check(user,scope.projectId,token)
      },
    }),
  })
}

export function createNativeManifestHandler({selectManifest,label}={}){
  const schema=z.object({params:z.object({project_id:z.string().regex(/^[a-f0-9]{24}$/i)}),query:z.object({user_id:z.string().regex(/^[a-f0-9]{24}$/i)})})
  return createManifestHandler({selectManifest,label,
    readRequest:req=>parseReq(req,schema),
    getProject:projectId=>ProjectGetter.promises.getProject(projectId,{_id:1,rootFolder:1}),
    canWrite:(userId,projectId)=>AuthorizationManager.promises.canUserWriteProjectContent(new mongodb.ObjectId(userId),projectId),
  })
}
