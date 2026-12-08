// SPDX-License-Identifier: AGPL-3.0-only
import {getCollectionInternal} from '../../../app/src/infrastructure/mongodb.mjs'
import AuthorizationManager from '../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import TokenAccessHandler from '../../../app/src/Features/TokenAccess/TokenAccessHandler.mjs'
import SessionManager from '../../../app/src/Features/Authentication/SessionManager.mjs'
import {createChecklistStore} from './store.mjs'
import {createChecklistHandlers} from './handlers.mjs'
import {createNativeWordBudgetHandler} from './native-wordcount.mjs'
export function createNativeChecklistHandlers({readSources}){
  const store=async req=>createChecklistStore({
    collection:await getCollectionInternal('litralibSubmissionChecklists'),readSources,
    authorize:async(scope,{write})=>{
      const user=SessionManager.getLoggedInUserId(req.session)
      if(String(user||'')!==scope.userId)return false
      const check=write?AuthorizationManager.promises.canUserWriteProjectContent:AuthorizationManager.promises.canUserReadProject
      return check(user,scope.projectId,TokenAccessHandler.getRequestToken(req,scope.projectId))
    },
  })
  return {...createChecklistHandlers({userId:req=>SessionManager.getLoggedInUserId(req.session),store}),measure:createNativeWordBudgetHandler({store,authorize:async(req,scope)=>{
    const user=SessionManager.getLoggedInUserId(req.session)
    if(String(user||'')!==scope.userId)return false
    return AuthorizationManager.promises.canUserReadProject(user,scope.projectId,TokenAccessHandler.getRequestToken(req,scope.projectId))
  }})}
}
