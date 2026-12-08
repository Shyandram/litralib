// SPDX-License-Identifier: AGPL-3.0-only
import mongodb from 'mongodb-legacy'
import Settings from '@overleaf/settings'
import {getCollectionInternal} from '../../../app/src/infrastructure/mongodb.mjs'
import AuthorizationManager from '../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import TokenAccessHandler from '../../../app/src/Features/TokenAccess/TokenAccessHandler.mjs'
import SessionManager from '../../../app/src/Features/Authentication/SessionManager.mjs'
import {createFigureStore} from './store.mjs'
import {createFigureOperations} from './operations.mjs'
import {createFigureHandlers} from './handlers.mjs'
import {createFigureNativeClient} from './native-transactions.mjs'
export function createNativeFigureHandlers({readSources}){
  const native=createFigureNativeClient({origin:Settings.apis.documentupdater.url})
  return createFigureHandlers({userId:req=>SessionManager.getLoggedInUserId(req.session),dependencies:async req=>{
    const authorize=async(scope,{write})=>{
      const actor=SessionManager.getLoggedInUserId(req.session);if(String(actor||'')!==scope.userId)return false
      return write?AuthorizationManager.promises.canUserWriteProjectContent(actor,scope.projectId):AuthorizationManager.promises.canUserReadProject(actor,scope.projectId,TokenAccessHandler.getRequestToken(req,scope.projectId))
    }
    const store=createFigureStore({collection:await getCollectionInternal('litralibFigureEdits'),authorize,documentBytes:mongodb.BSON.calculateObjectSize})
    return{store,authorize,operations:createFigureOperations({store,readSources,native})}
  }})
}
