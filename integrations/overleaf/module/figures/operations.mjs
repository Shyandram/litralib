// SPDX-License-Identifier: AGPL-3.0-only
// Save immutable private intents before each native write; recover proof instead of reapplying.
import {randomBytes,randomUUID} from 'node:crypto'
import {figureUndoRecord,figureRequestDigest} from './planner.mjs'
import {runFigurePlanner} from './bounded-planner.mjs'
import {fail,unresolved,FigureStoreError} from './store.mjs'
const uuid=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value)
const planOf=(row,id)=>{const plan=row.plans.find(plan=>plan.id===id);if(!plan)fail(404,'The saved replacement was not found. Refresh.');return plan}
const fileOf=(plan,id)=>{const file=plan.files.find(file=>file.documentId===id);if(!file)fail(409);return file}
const clear=row=>{if(unresolved(row))fail(409,'Recover the pending figure change before starting another operation.')}
function inputOf(input,preview=false){if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!(preview?['revision','selector','target']:['revision','planId']).includes(key))||!Number.isSafeInteger(input.revision)||input.revision<0||!preview&&(typeof input.planId!=='string'||!/^[a-f0-9]{32}$/.test(input.planId)))fail(400)}
export function createFigureOperations({store,readSources,native,planner=runFigurePlanner,now=Date.now}){
  async function initial(scope,input,preview=false){inputOf(input,preview);await store.check(scope,true);const row=await store.read(scope);if(row.revision!==input.revision)fail(409);return row}
  async function sources(scope){const snapshot=await readSources(scope.projectId);if(snapshot.limited.length)fail(422,'Complete figure source coverage is required.');return{manifest:snapshot.manifest,snapshots:snapshot.documents}}
  async function settle(scope,planId,documentId,operationId,result){
    for(let attempt=0;attempt<3;attempt++){
      const row=await store.read(scope),plan=planOf(row,planId),file=fileOf(plan,documentId),op=file.operation
      if(op?.id!==operationId)fail(409)
      if(!['pending','unknown'].includes(op.phase))return row
      const request=op.request,bound=result?.schema===1&&result.operationId===op.id&&result.documentId===documentId&&result.kind===op.kind&&result.variant==='figure'&&result.requestDigest===op.requestDigest&&result.expectedVersion===op.expectedVersion&&result.beforeDocumentHash===op.beforeDocumentHash
      const applied=bound&&result.phase==='applied'&&result.afterDocumentHash===op.afterDocumentHash&&result.documentVersion===op.expectedVersion+1&&result.nativeOrigin?.kind==='litralib-figure'&&uuid(result.nativeOrigin.historyClientId),refused=bound&&result.phase==='not_applied'
      try{return await store.mutate(scope,row.revision,next=>{
        const targetPlan=planOf(next,planId),target=fileOf(targetPlan,documentId),operation=target.operation
        if(operation?.id!==operationId||!['pending','unknown'].includes(operation.phase))fail(409)
        if(applied){target.state=op.kind==='apply'?'applied':'undone';operation.phase=target.state;operation.documentVersion=result.documentVersion;operation.nativeOrigin=result.nativeOrigin;targetPlan.vector=targetPlan.vector.map(doc=>doc.id===documentId?{...doc,version:result.documentVersion,hash:op.afterDocumentHash}:doc);target.message=''}
        else if(refused){target.state=op.kind==='apply'?'conflict':'applied';operation.phase='conflict';target.message='Source or figure files changed. Review a fresh preview or use native History.'}
        else{operation.phase='unknown';target.message='Outcome uncertain. Recover this change; do not apply it again.'}
      })}catch(error){if(error.status!==409||attempt===2)throw error}
    }
  }
  async function change(scope,input,kind,{signal}={}){
    let row=await initial(scope,input);clear(row)
    const first=planOf(row,input.planId)
    if(kind==='apply'&&first.files.some(file=>file.state==='conflict'))fail(409,'Create a fresh preview for remaining files.')
    const ids=first.files.filter(file=>file.state===(kind==='apply'?'preview':'applied')).map(file=>file.documentId);if(kind==='undo')ids.reverse()
    if(!ids.length)fail(400,'No matching files are ready for this action.')
    for(const documentId of ids){
      signal?.throwIfAborted();await store.check(scope,true)
      const plan=planOf(row,input.planId),file=fileOf(plan,documentId)
      let manifestRevision=plan.manifestRevision,documents=plan.vector
      if(kind==='undo'){
        const fresh=await sources(scope);manifestRevision=fresh.manifest.revision
        const {createHash}=await import('node:crypto');documents=fresh.snapshots.map(doc=>({id:doc.id,version:doc.version,hash:createHash('sha256').update(doc.text).digest('hex')}))
        try{await planner('prepare',{...fresh,request:{operationId:randomUUID(),userId:scope.userId,documentId,kind,variant:'figure',manifestRevision,documents,saved:figureUndoRecord(file),expectedAfterHash:file.beforeDocumentHash}},{signal})}
        catch(error){if(signal?.aborted)throw error;return store.mutate(scope,row.revision,next=>{fileOf(planOf(next,input.planId),documentId).message='Source changed or coverage is incomplete. Nothing else was undone; inspect native History.'})}
      }
      const request={operationId:randomUUID(),userId:scope.userId,documentId,kind,variant:'figure',manifestRevision,documents,expectedAfterHash:kind==='apply'?file.afterDocumentHash:file.beforeDocumentHash,...(kind==='apply'?{selector:plan.selector,target:plan.target}:{saved:figureUndoRecord(file)})},expected=documents.find(doc=>doc.id===documentId)
      if(!expected)fail(409)
      const operation={id:request.operationId,kind,phase:'pending',expectedVersion:expected.version,beforeDocumentHash:kind==='apply'?file.beforeDocumentHash:file.afterDocumentHash,afterDocumentHash:request.expectedAfterHash,requestDigest:figureRequestDigest(scope.projectId,request),request}
      if(Buffer.byteLength(JSON.stringify(request))>2*1024*1024)fail(413)
      row=await store.mutate(scope,row.revision,next=>{clear(next);fileOf(planOf(next,input.planId),documentId).operation=operation})
      let result;try{signal?.throwIfAborted();result=await native.transact(scope.projectId,request,{signal})}catch{result=null}
      row=await settle(scope,input.planId,documentId,operation.id,result)
      const settled=fileOf(planOf(row,input.planId),documentId)
      if(!['applied','undone'].includes(settled.operation.phase)||signal?.aborted)break
    }
    return row
  }
  return{
    async preview(scope,input,{signal}={}){
      let row=await initial(scope,input,true);clear(row);signal?.throwIfAborted()
      const data=await sources(scope),plan=await planner('plan',{...data,selector:input.selector,target:input.target},{signal});signal?.throwIfAborted()
      return store.mutate(scope,row.revision,next=>{
        clear(next)
        next.plans=next.plans.filter(plan=>plan.files.some(file=>file.state==='applied'||['pending','unknown'].includes(file.operation?.phase)))
        if(next.plans.length>=5)fail(413)
        next.plans.unshift({id:randomBytes(16).toString('hex'),createdAt:new Date(now()).toISOString(),manifestRevision:plan.manifestRevision,selector:plan.selector,target:plan.target,vector:plan.documents,files:plan.files.map(file=>({...figureUndoRecord(file),state:'preview'}))})
      })
    },
    apply:(scope,input,options)=>change(scope,input,'apply',options),
    undo:(scope,input,options)=>change(scope,input,'undo',options),
    async recover(scope,input,{signal}={}){
      let row=await initial(scope,input),plan=planOf(row,input.planId)
      for(const file of plan.files.filter(file=>['pending','unknown'].includes(file.operation?.phase))){
        signal?.throwIfAborted();let result
        try{result=await native.recover(scope.projectId,{operationId:file.operation.id,userId:scope.userId,documentId:file.documentId},{signal})}catch{result=null}
        row=await settle(scope,input.planId,file.documentId,file.operation.id,result)
      }
      return row
    },
  }
}
