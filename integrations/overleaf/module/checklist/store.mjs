// SPDX-License-Identifier: AGPL-3.0-only
import {empty,validId,validRevision,validateStored,applyChecklistAction,checklistView,ChecklistError,fail} from './model.mjs'
export function createChecklistStore({collection,authorize,readSources}){
  const options={writeConcern:{w:'majority',j:true,wtimeoutMS:5000},maxTimeMS:5000}
  async function allowed(scope,write=false){if(!validId(scope?.projectId)||!validId(scope?.userId))fail(400);if(!await authorize(scope,{write}))fail(403,'Your Writer project access changed. Reopen the project.')}
  async function load(projectId){let row;try{row=await collection.findOne({_id:projectId},{maxTimeMS:5000})}catch{fail(502)}if(!row)return empty();if(row._id!==projectId||![1,2].includes(row.schema))fail(502);const{_id,schema,...data}=row;validateStored(data);return data}
  async function snapshot(scope){try{return await readSources(scope.projectId)}catch(error){throw error instanceof ChecklistError?error:new ChecklistError(502,'Linked source state is unavailable. Refresh before trying again.')}}
  return{
    async settings(scope){await allowed(scope);const row=await load(scope.projectId);await allowed(scope);return{revision:row.revision,settings:structuredClone(row.settings)}},
    async read(scope){await allowed(scope);const row=await load(scope.projectId),sources=await snapshot(scope);await allowed(scope);return checklistView(row,sources)},
    async change(scope,request){
      await allowed(scope,true)
      if(!request||Object.keys(request).some(key=>!['revision','action'].includes(key))||!validRevision(request.revision))fail(400)
      const current=await load(scope.projectId)
      if(current.revision!==request.revision)fail(409,'Another writer changed this checklist. Refresh before saving.')
      const sources=await snapshot(scope),next=applyChecklistAction(current,request.action,sources)
      const stored={_id:scope.projectId,schema:2,...next}
      if(Buffer.byteLength(JSON.stringify(stored))>384*1024)fail(413)
      const result=checklistView(next,sources)
      await allowed(scope,true)
      try{
        if(current.revision==='0')await collection.insertOne(stored,options)
        else{const saved=await collection.replaceOne({_id:scope.projectId,revision:current.revision},stored,options);if(saved.matchedCount!==1)fail(409,'Another writer changed this checklist. Refresh before saving.')}
      }catch(error){if(error instanceof ChecklistError)throw error;if(error.code===11000)fail(409,'Another writer changed this checklist. Refresh before saving.');fail(502,'Save outcome is unknown. Refresh before making another change.')}
      return result
    },
  }
}
