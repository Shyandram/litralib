// SPDX-License-Identifier: AGPL-3.0-only
// Durable personal proposal ownership precedes every private native write.
import {createHash,randomUUID} from 'node:crypto'
import {AuditStoreError} from './store.mjs'
import {savedProposal} from './saved-proposal.mjs'
import {findAuditSelection} from './selection.mjs'
import {prepareGuardedReplacement,ProjectGuardError} from './project-guard.mjs'
import {transactionRequestDigest} from './transaction-identity.mjs'
const hash=value=>createHash('sha256').update(value).digest('hex')
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
const fail=status=>{throw new AuditStoreError(status)}
function validate(input,kind){
  const keys=kind==='apply'?['recordId','expectedRevision','variant']:['recordId','expectedRevision']
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!keys.includes(key))||typeof input.recordId!=='string'||!/^[a-f0-9]{64}$/.test(input.recordId)||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||kind==='apply'&&!['metadata','local'].includes(input.variant))fail(400)
}
export function createAuditOperations({readBibliography,native}={}){
  if(typeof readBibliography!=='function'||typeof native?.transact!=='function'||typeof native?.recover!=='function')throw Error('Complete native bibliography and transaction dependencies are required')
  async function rowFor(api,scope,input){
    const report=await api.getReport(scope),row=report.entries.find(row=>row.id===input.recordId)
    if(!row)fail(404)
    if(row.revision!==input.expectedRevision)fail(409)
    return row
  }
  async function settle(api,scope,row,result){
    const op=row.operation
    let outcome='unknown'
    const bound=result?.schema===1&&result.operationId===op.id&&result.documentId===row.documentId&&result.kind===op.kind&&result.variant===op.variant&&result.requestDigest===op.requestDigest&&result.expectedVersion===op.expectedVersion&&result.beforeDocumentHash===op.beforeDocumentHash
    if(bound&&result.phase==='not_applied')outcome='conflict'
    if(bound&&result.phase==='applied'&&result.afterDocumentHash===op.afterDocumentHash&&result.documentVersion===op.expectedVersion+1&&result.nativeOrigin?.kind==='litralib-audit'&&uuid(result.nativeOrigin.historyClientId))outcome=op.kind==='apply'?'applied':'undone'
    try{return await api.finishOperation(scope,{recordId:row.id,expectedRevision:row.revision,operationId:op.id,outcome,...(outcome==='applied'||outcome==='undone'?{documentVersion:result.documentVersion,nativeOrigin:result.nativeOrigin}:{})})}
    catch(error){
      if(error.status!==409)throw error
      const latest=(await api.getReport(scope)).entries.find(value=>value.id===row.id)
      if(latest?.operation?.id===op.id&&!['pending','unknown'].includes(latest.decision))return latest
      throw error
    }
  }
  async function change(kind,scope,input,{api,signal}={}){
    validate(input,kind);signal?.throwIfAborted()
    const row=await rowFor(api,scope,input),variant=kind==='undo'?row.appliedVariant:input.variant,pair=savedProposal(row,variant)
    if(!pair||kind==='undo'&&row.decision!=='applied'||kind==='apply'&&!['review','kept','undone','conflict'].includes(row.decision))fail(409)
    const snapshot=await readBibliography(scope.projectId);signal?.throwIfAborted()
    if(!snapshot||snapshot.limited?.length||!Array.isArray(snapshot.documents))throw new ProjectGuardError(422)
    const selection=findAuditSelection(snapshot,{documentId:row.documentId,key:row.key,before:kind==='undo'?pair.after:pair.before})
    const request={operationId:randomUUID(),userId:scope.userId,documentId:row.documentId,kind,manifestRevision:snapshot.manifestRevision,documents:snapshot.documents.map(doc=>({id:doc.id,version:doc.version,hash:hash(doc.text)})),entry:{key:row.key,from:selection.from,...pair,variant}}
    const manifest={projectId:scope.projectId,revision:snapshot.manifestRevision,documents:snapshot.documents.map(({id,path})=>({id,path})),limited:snapshot.limited}
    const plan=prepareGuardedReplacement({manifest,snapshots:snapshot.documents,request})
    signal?.throwIfAborted()
    // Do not abandon a possibly persisted claim or cancel the native edit after claiming.
    // A disconnected client reloads the same durable intent and uses recovery GET only.
    const pending=await api.claimOperation(scope,{recordId:row.id,expectedRevision:row.revision,operation:{id:request.operationId,kind,variant,expectedVersion:plan.expectedVersion,beforeHash:hash(kind==='apply'?pair.before:pair.after),afterHash:hash(kind==='apply'?pair.after:pair.before),requestDigest:transactionRequestDigest(scope.projectId,request),beforeDocumentHash:plan.beforeDocumentHash,afterDocumentHash:plan.afterDocumentHash}})
    let result
    try{result=await native.transact(scope.projectId,request)}catch{result=null}
    return settle(api,scope,pending,result)
  }
  return{
    apply:(scope,input,options)=>change('apply',scope,input,options),undo:(scope,input,options)=>change('undo',scope,input,options),
    async recover(scope,input,{api,signal}={}){
      validate(input,'recover');signal?.throwIfAborted()
      const row=await rowFor(api,scope,input)
      if(!['pending','unknown'].includes(row.decision)||!row.operation)return row
      let result
      try{result=await native.recover(scope.projectId,{operationId:row.operation.id,userId:scope.userId,documentId:row.documentId})}catch{result=null}
      return settle(api,scope,row,result)
    },
  }
}
