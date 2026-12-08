// SPDX-License-Identifier: AGPL-3.0-only
import {ChecklistError,validId} from './model.mjs'
export function createChecklistHandlers({store,userId}){
  const handler=write=>async(req,res)=>{
    res.set('Cache-Control','private, no-store')
    try{
      const projectId=String(req.params?.Project_id||'').toLowerCase(),owner=String(userId(req)||'').toLowerCase()
      if(!validId(projectId)||!validId(owner))throw new ChecklistError(400,'Choose a valid Writer project.')
      if(write&&Buffer.byteLength(JSON.stringify(req.body??null))>(req.body?.action?.type==='template'?256*1024:8192))throw new ChecklistError(413,'This checklist change is too large.')
      const api=await store(req),scope={projectId,userId:owner}
      const report=await(write?api.change(scope,req.body):api.read(scope))
      if(!res.destroyed)res.json(report)
    }catch(error){if(!res.destroyed)res.status(error instanceof ChecklistError?error.status:502).json({error:error instanceof ChecklistError?error.message:'The checklist is unavailable. Refresh before trying again.'})}
  }
  return{read:handler(false),change:handler(true)}
}
