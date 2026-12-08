// SPDX-License-Identifier: AGPL-3.0-only
import {FigureStoreError,fail} from './store.mjs'
export function createFigureHandlers({userId,dependencies}){
  const endpoint=action=>async(req,res)=>{
    res.set('Cache-Control','private, no-store')
    const controller=new AbortController(),close=()=>{if(!res.writableEnded)controller.abort()};res.once('close',close)
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(45000)])
    try{
      const scope={projectId:String(req.params?.Project_id||'').toLowerCase(),userId:String(userId(req)||'').toLowerCase()}
      if(action&&Buffer.byteLength(JSON.stringify(req.body??null))>8192)fail(413,'This figure request is too large.')
      const api=await dependencies(req,scope)
      const report=action?await api.operations[action](scope,req.body,{signal}):await api.store.read(scope)
      const writable=await api.authorize(scope,{write:true});signal.throwIfAborted()
      if(!res.destroyed)res.json({...report,capabilities:{write:writable}})
    }catch(error){if(!res.destroyed)res.status([400,403,404,409,413,422,503].includes(error.status)?error.status:502).json({error:error instanceof FigureStoreError||[400,409,413,422,503].includes(error.status)?error.message:'Figure operation did not finish. Refresh saved operations before continuing.'})}
    finally{res.off('close',close)}
  }
  return{read:endpoint(),...Object.fromEntries(['preview','apply','undo','recover'].map(action=>[action,endpoint(action)]))}
}
