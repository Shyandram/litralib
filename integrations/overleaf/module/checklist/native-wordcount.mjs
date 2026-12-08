// SPDX-License-Identifier: AGPL-3.0-only
import Settings from '@overleaf/settings'
import ProjectGetter from '../../../app/src/Features/Project/ProjectGetter.mjs'
import ProjectEntityHandler from '../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import DocumentUpdaterHandler from '../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import CompileManager from '../../../app/src/Features/Compile/CompileManager.mjs'
import ClsiManager from '../../../app/src/Features/Compile/ClsiManager.mjs'
import CompileController from '../../../app/src/Features/Compile/CompileController.mjs'
import SessionManager from '../../../app/src/Features/Authentication/SessionManager.mjs'
import {createWordMeasurement} from './measurement.mjs'
import {ChecklistError} from './model.mjs'
export function createNativeWordBudgetHandler({store,authorize}){
  return async(req,res)=>{
    res.set('Cache-Control','private, no-store')
    const canceled=new AbortController(),signal=AbortSignal.any([canceled.signal,AbortSignal.timeout(90000)]),close=()=>{if(!res.writableEnded)canceled.abort()};res.once('close',close)
    try{
      if(!req.body||Array.isArray(req.body)||Object.keys(req.body).length)throw new ChecklistError(400,'Choose Check word budget without resource overrides.')
      const scope={projectId:String(req.params.Project_id).toLowerCase(),userId:String(SessionManager.getLoggedInUserId(req.session)||'').toLowerCase()},compileUser=CompileController._getUserIdForCompile(req)
      const measure=createWordMeasurement({authorize:scope=>authorize(req,scope),build:async scope=>{
        await DocumentUpdaterHandler.promises.flushProjectToMongo(scope.projectId)
        const [project,docs,files,limits]=await Promise.all([ProjectGetter.promises.getProject(scope.projectId,{compiler:1,imageName:1,rootDoc_id:1,'overleaf.history.id':1}),ProjectEntityHandler.promises.getAllDocs(scope.projectId),ProjectEntityHandler.promises.getAllFiles(scope.projectId),CompileManager.promises.getProjectCompileLimits(scope.projectId)])
        signal.throwIfAborted()
        if(!project?.rootDoc_id||!Object.entries(docs).some(([path,doc])=>String(doc._id)===String(project.rootDoc_id)&&/\.tex$/i.test(path)))throw new ChecklistError(409,'Choose an editable TeX main document before checking its word budget.')
        return ClsiManager._finaliseRequest(scope.projectId,{...limits,syncType:'full',compileFromClsiCache:false,metricsPath:'writer-word-budget'},project,docs,files)
      },count:async(body,scope,signal)=>{
        const url=new URL(Settings.apis.clsi.url);url.pathname='/project/'+scope.projectId+(compileUser?'/user/'+compileUser:'')+'/wordcount';url.searchParams.set('writerProof','1');url.searchParams.set('file',body.compile.rootResourcePath)
        for(const key of['compileGroup','compileBackendClass'])if(typeof body.compile.options[key]==='string')url.searchParams.set(key,body.compile.options[key])
        const response=await fetch(url,{method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body)})
        if(!response.ok)throw new ChecklistError(409,'Word counting is unavailable. If a compile is running, wait and check again.')
        const text=await response.text();if(text.length>65536)throw Error('Native word count response exceeds its limit.');return JSON.parse(text)
      }})
      const result=await measure(scope,signal),settings=await(await store(req)).settings(scope);signal.throwIfAborted()
      if(!res.destroyed)res.json({...result,wordBudget:settings.settings.wordBudget,checklistRevision:settings.revision})
    }catch(error){if(!res.destroyed&&!canceled.signal.aborted)res.status(error instanceof ChecklistError?error.status:502).json({error:signal.aborted?'Word counting took too long. Check again.':error instanceof ChecklistError?error.message:'Word counting is unavailable. Check again shortly.'})}
    finally{res.off('close',close)}
  }
}
