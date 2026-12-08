import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createAuditStore } from '../module/audit/store.mjs'
import { createAuditOperations } from '../module/audit/operations.mjs'
import { selectBibliographyManifest } from '../module/project-sources.mjs'
import { cleanupBibliography } from '../module/audit/proposal.mjs'
import { transactionRequestDigest } from '../module/audit/transaction-identity.mjs'
const id=n=>n.toString(16).padStart(24,'0'),scope={userId:id(1),projectId:id(2)},hash=s=>createHash('sha256').update(s).digest('hex')
const before='@article{key,title={A Study},author={Alice Smith},year={2024},journal={Old},note={PRIVATE}}',after=before.replace('journal={Old}','journal={New}')
async function fixture({local=false}={}){
  let report=null,write=true,failFinish=false,text=before,version=2,mode='applied',nativeCalls=0,recoverCalls=0,lastRequest
  const copy=x=>x==null?null:structuredClone(x)
  const collection={findOne:async()=>copy(report),insertOne:async next=>{report=copy(next)},replaceOne:async(filter,next)=>{if(failFinish&&next.entries[0].operation?.phase==='applied')throw Error('database outage');if(report.revision!==filter.revision)return{matchedCount:0};report=copy(next);return{matchedCount:1}}}
  const api=createAuditStore({collection,authorize:async(_scope,{write:needsWrite})=>!needsWrite||write})
  const original=local?before.replace('A Study','A GPU Study'):before,localAfter=cleanupBibliography(original).after
  if(local)text=original
  const result=local?{status:'checked',before:original,changes:[],localRepair:{before:original,after:localAfter,changes:[{field:'title'}]}}:{status:'update',before,after,changes:[{field:'journal'}]}
  const row=await api.saveResult(scope,{entry:{documentId:id(3),key:'key',from:0,sourceVersion:2,before:original},result,expectedRevision:0})
  const manifest=selectBibliographyManifest({_id:scope.projectId,rootFolder:[{_id:id(4),docs:[{_id:id(3),name:'refs.bib'}]}]},scope.projectId)
  const snapshot=()=>({...manifest,manifestRevision:manifest.revision,documents:[{id:id(3),path:'refs.bib',text,version}]})
  const response=request=>({schema:1,operationId:request.operationId,phase:mode,kind:request.kind,variant:request.entry.variant,documentId:request.documentId,requestDigest:transactionRequestDigest(scope.projectId,request),expectedVersion:request.documents[0].version,beforeDocumentHash:hash(text),afterDocumentHash:hash(text.slice(0,request.entry.from)+(request.kind==='apply'?request.entry.after:request.entry.before)+text.slice(request.entry.from+(request.kind==='apply'?request.entry.before:request.entry.after).length)),documentVersion:request.documents[0].version+1,nativeOrigin:{kind:'litralib-audit',historyClientId:'00000000-0000-4000-8000-000000000001'}})
  let lastResponse
  const native={transact:async(_project,request)=>{nativeCalls++;lastRequest=request;assert.equal(report.entries[0].decision,'pending');assert.equal(report.entries[0].operation.requestDigest,transactionRequestDigest(scope.projectId,request));lastResponse=response(request);if(mode==='throw-after-edit'){lastResponse.phase='applied';throw Error('response lost')}return lastResponse},recover:async()=>{recoverCalls++;return lastResponse}}
  const operations=createAuditOperations({readBibliography:async()=>snapshot(),native})
  return{api,row,operations,native,get calls(){return nativeCalls},get recoverCalls(){return recoverCalls},get lastRequest(){return lastRequest},set mode(value){mode=value},set text(value){text=value;version++},set writable(value){write=value},set failFinish(value){failFinish=value},get current(){return copy(report.entries[0])},original,localAfter}
}
test('only server-saved proposals produce durable bound intents before native apply, with exact inverse undo',async()=>{
  const f=await fixture(),applied=await f.operations.apply(scope,{recordId:f.row.id,expectedRevision:1,variant:'metadata'},{api:f.api})
  assert.equal(applied.decision,'applied');assert.equal(applied.operation.variant,'metadata');assert.equal(f.calls,1)
  f.text=after
  const undone=await f.operations.undo(scope,{recordId:f.row.id,expectedRevision:applied.revision},{api:f.api})
  assert.equal(undone.decision,'undone');assert.equal(f.lastRequest.kind,'undo');assert.equal(f.lastRequest.entry.before,before);assert.equal(f.lastRequest.entry.after,after)
})
test('stale revisions, caller replacement text, changed source and revoked writer rights cause no native call',async()=>{
  for(const mode of ['revision','replacement','source','permission']){
    const f=await fixture(),input={recordId:f.row.id,expectedRevision:mode==='revision'?0:1,variant:'metadata'}
    if(mode==='replacement')input.after='arbitrary';if(mode==='source')f.text=before.replace('PRIVATE','CHANGED');if(mode==='permission')f.writable=false
    await assert.rejects(f.operations.apply(scope,input,{api:f.api}),error=>[400,403,409].includes(error.status));assert.equal(f.calls,0);assert.equal(f.current.decision,'review')
  }
})
test('a shifted but exact top-level source entry can be applied without replacing adjacent text',async()=>{
  const f=await fixture();f.text='% moved\n'+before
  const row=await f.operations.apply(scope,{recordId:f.row.id,expectedRevision:1,variant:'metadata'},{api:f.api})
  assert.equal(row.decision,'applied');assert.equal(f.lastRequest.entry.from,8)
})
test('lost native responses persist unknown and recover with status only, never another native edit',async()=>{
  const f=await fixture();f.mode='throw-after-edit'
  const unknown=await f.operations.apply(scope,{recordId:f.row.id,expectedRevision:1,variant:'metadata'},{api:f.api})
  assert.equal(unknown.decision,'unknown');assert.equal(f.calls,1)
  const recovered=await f.operations.recover(scope,{recordId:f.row.id,expectedRevision:unknown.revision},{api:f.api})
  assert.equal(recovered.decision,'applied');assert.equal(f.calls,1);assert.equal(f.recoverCalls,1)
})
test('failed final report persistence leaves an intent that a replacement process can reconcile',async()=>{
  const f=await fixture();f.failFinish=true
  await assert.rejects(f.operations.apply(scope,{recordId:f.row.id,expectedRevision:1,variant:'metadata'},{api:f.api}),error=>error.status===502)
  assert.equal(f.current.decision,'pending');f.failFinish=false
  const row=await f.operations.recover(scope,{recordId:f.row.id,expectedRevision:f.current.revision},{api:f.api})
  assert.equal(row.decision,'applied');assert.equal(f.calls,1)
})
test('a mismatched native outcome stays unknown instead of authorizing undo',async()=>{
  for(const change of [{requestDigest:'f'.repeat(64)},{documentId:id(9)},{variant:'local'},{expectedVersion:999},{documentVersion:999}]){
    const f=await fixture(),transact=f.native.transact;f.native.transact=async(...args)=>({...await transact(...args),...change})
    const row=await f.operations.apply(scope,{recordId:f.row.id,expectedRevision:1,variant:'metadata'},{api:f.api})
    assert.equal(row.decision,'unknown');await assert.rejects(f.operations.undo(scope,{recordId:row.id,expectedRevision:row.revision},{api:f.api}),error=>error.status===409)
  }
})
test('native refusal does not edit and a refused undo retains the applied variant for a deliberate retry',async()=>{
  const f=await fixture(),applied=await f.operations.apply(scope,{recordId:f.row.id,expectedRevision:1,variant:'metadata'},{api:f.api})
  f.text=after;f.mode='not_applied'
  const refused=await f.operations.undo(scope,{recordId:f.row.id,expectedRevision:applied.revision},{api:f.api})
  assert.equal(refused.decision,'applied');assert.equal(refused.operation.phase,'conflict');assert.equal(refused.appliedVariant,'metadata')
})

test('local cleanup is a separate server-owned variant and undo retains that exact pair',async()=>{
  const f=await fixture({local:true})
  const applied=await f.operations.apply(scope,{recordId:f.row.id,expectedRevision:1,variant:'local'},{api:f.api})
  assert.equal(applied.decision,'applied');assert.equal(applied.appliedVariant,'local');assert.equal(f.lastRequest.entry.after,f.localAfter)
  f.text=f.localAfter
  const undone=await f.operations.undo(scope,{recordId:f.row.id,expectedRevision:applied.revision},{api:f.api})
  assert.equal(undone.decision,'undone');assert.equal(f.lastRequest.entry.variant,'local');assert.equal(f.lastRequest.entry.before,f.original)
})

test('concurrent accepts can claim only one native write',async()=>{
  const f=await fixture(),input={recordId:f.row.id,expectedRevision:1,variant:'metadata'}
  const results=await Promise.allSettled([f.operations.apply(scope,input,{api:f.api}),f.operations.apply(scope,input,{api:f.api})])
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal(f.calls,1)
})
test('a proposal embedded inside a comment is not a relocated source target',async()=>{
  const f=await fixture();f.text='@comment{'+before+'}'
  await assert.rejects(f.operations.apply(scope,{recordId:f.row.id,expectedRevision:1,variant:'metadata'},{api:f.api}),error=>error.status===409);assert.equal(f.calls,0)
})
