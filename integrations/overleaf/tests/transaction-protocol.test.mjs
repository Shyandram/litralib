import {transactionRequestDigest} from '../module/audit/transaction-identity.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash,randomUUID } from 'node:crypto'
import { createTransactionProtocol } from '../project-transaction/protocol.mjs'
import { prepareGuardedReplacement,validateTransactionRequest } from '../module/audit/project-guard.mjs'
import { selectBibliographyManifest } from '../module/project-sources.mjs'
const id=n=>n.toString(16).padStart(24,'0'),projectId=id(1),userId=id(5),hash=text=>createHash('sha256').update(text).digest('hex')
const before='@article{mine,title={A Study},author={Alice Smith},year={2024},doi={10.1234/x},journal={Old},note={PRIVATE NOTE}}',after=before.replace('journal={Old}','journal={New}')
function fixture(){
  const documents=new Map([[id(3),{text:before,version:7,alreadyLoaded:true}]]),receipts=new Map(),operations=new Map(),events=[]
  const tree={_id:projectId,rootFolder:[{_id:id(2),docs:[{_id:id(3),name:'refs.bib'}]}]},manifest=()=>selectBibliographyManifest(tree,projectId)
  let writes=0,flushes=0,held=false
  const lease={verify:async()=>assert.equal(held,true),readReceipt:async operationId=>receipts.get(operationId)||null,writeReceipt:async(operationId,raw,expected)=>{assert.equal(held,true);assert.equal(receipts.get(operationId)||null,expected);receipts.set(operationId,raw)}}
  const dependencies={requestDigest:transactionRequestDigest,secret:'synthetic-native-proof-key-that-is-long-enough',validateRequest:validateTransactionRequest,prepare:prepareGuardedReplacement,
    withProjectLock:async(_project,callback)=>{assert.equal(held,false);held=true;try{return await callback(lease)}finally{held=false}},
    drain:async()=>events.push('drain'),readManifest:async()=>manifest(),
    readDocument:async(_project,docId)=>({...documents.get(docId)}),evictDocument:async()=>events.push('evict'),
    writeDocument:async(plan)=>{writes++;assert.equal(held,true);const doc=documents.get(plan.documentId);doc.text=plan.newLines.join('\n');doc.version++;operations.set(plan.expectedVersion,{doc:plan.documentId,v:plan.expectedVersion,meta:{user_id:plan.userId,type:'external',origin:plan.origin}})},
    flushDocument:async()=>{flushes++},readOperation:async(_project,_doc,version)=>operations.get(version)||null,
  }
  const request={operationId:randomUUID(),userId,documentId:id(3),kind:'apply',manifestRevision:manifest().revision,documents:[{id:id(3),version:7,hash:hash(before)}],entry:{key:'mine',from:0,before,after,variant:'metadata'}}
  return{dependencies,lease,receipts,operations,documents,events,request,get writes(){return writes},get flushes(){return flushes},protocol:()=>createTransactionProtocol(dependencies)}
}
test('native commit stores a signed operation receipt and never repeats an applied request',async()=>{
  const f=fixture(),protocol=f.protocol(),result=await protocol.transact(projectId,f.request)
  assert.equal(result.phase,'applied');assert.equal(result.documentVersion,8);assert.equal(f.writes,1)
  assert.equal(result.requestDigest,transactionRequestDigest(projectId,f.request));assert.equal(result.variant,'metadata')
  assert.equal(result.beforeDocumentHash,hash(before));assert.equal(result.afterDocumentHash,hash(after))
  assert.deepEqual(result.nativeOrigin,f.operations.get(7).meta.origin)
  assert.equal(f.operations.get(7).meta.origin.kind,'litralib-audit');assert.match(f.operations.get(7).meta.origin.historyClientId,/^[a-f0-9-]{36}$/)
  assert.equal((await protocol.transact(projectId,f.request)).phase,'applied');assert.equal(f.writes,1)
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE NOTE|A Study/)
  f.dependencies.secret='rotated-native-proof-key-that-is-long-enough'
  const restored=await f.protocol().recover(projectId,{operationId:f.request.operationId,userId,documentId:id(3)})
  assert.equal(restored.phase,'applied');assert.deepEqual(restored.nativeOrigin,result.nativeOrigin);assert.equal(f.writes,1)
})
test('a lost native response after OT stays unknown until marker/flush reconciliation, with no second edit',async()=>{
  const f=fixture(),write=f.dependencies.writeDocument
  f.dependencies.writeDocument=async plan=>{await write(plan);throw Error('native flush failed after OT')}
  const protocol=f.protocol(),first=await protocol.transact(projectId,f.request)
  assert.equal(first.phase,'unknown');assert.equal(f.documents.get(id(3)).text,after)
  const recovered=await protocol.recover(projectId,{operationId:f.request.operationId,userId,documentId:id(3)})
  assert.equal(recovered.phase,'applied');assert.equal(recovered.documentVersion,8);assert.equal(f.writes,1);assert.equal(f.flushes,1)
})
test('an uncertain pre-OT failure can settle as not applied and cannot later replay the write',async()=>{
  const f=fixture();f.dependencies.writeDocument=async()=>{throw Error('native service failed before OT')}
  const protocol=f.protocol();assert.equal((await protocol.transact(projectId,f.request)).phase,'unknown')
  assert.equal((await protocol.recover(projectId,{operationId:f.request.operationId,userId,documentId:id(3)})).phase,'not_applied')
  assert.equal((await protocol.transact(projectId,f.request)).phase,'not_applied');assert.equal(f.writes,0)
})
test('failed or lost receipt persistence after OT cannot downgrade proven applied state or cause a replay',async()=>{
  for(const afterStore of [false,true]){
    const f=fixture(),write=f.lease.writeReceipt;let fail=true
    f.lease.writeReceipt=async(op,raw,expected)=>{if(JSON.parse(raw).phase==='applied'&&fail){fail=false;if(afterStore)await write(op,raw,expected);throw Error('receipt response lost')}return write(op,raw,expected)}
    const protocol=f.protocol();assert.equal((await protocol.transact(projectId,f.request)).phase,'unknown')
    assert.equal((await protocol.recover(projectId,{operationId:f.request.operationId,userId,documentId:id(3)})).phase,'applied');assert.equal(f.writes,1)
  }
})
test('a matching text/version or forged client marker cannot substitute for a signed native operation',async()=>{
  for(const mode of ['proof','client-source']){
    const f=fixture(),write=f.dependencies.writeDocument
    f.dependencies.writeDocument=async plan=>{await write(plan);const op=f.operations.get(7);if(mode==='proof')op.meta.origin.historyClientId='00000000-0000-4000-8000-000000000000';else op.meta.source='real-time-client';throw Error('lost response')}
    const protocol=f.protocol();await protocol.transact(projectId,f.request)
    assert.equal((await protocol.recover(projectId,{operationId:f.request.operationId,userId,documentId:id(3)})).phase,'unknown');assert.equal(f.writes,1)
  }
})
test('another actor, document or request digest cannot reuse an existing operation receipt',async()=>{
  const f=fixture(),protocol=f.protocol();await protocol.transact(projectId,f.request)
  for(const changes of [{userId:id(6)},{documentId:id(7)}]){
    const result=await protocol.recover(projectId,{operationId:f.request.operationId,userId,documentId:id(3),...changes})
    assert.equal(result.phase,'unknown');assert.equal(result.documentVersion,undefined)
  }
  const changed=structuredClone(f.request);changed.documents[0].version=8
  assert.equal((await protocol.transact(projectId,changed)).phase,'unknown');assert.equal(f.writes,1)
})
test('guard rejection persists a terminal no-write receipt before telling the caller it did not apply',async()=>{
  const f=fixture();f.documents.get(id(3)).version=8
  const protocol=f.protocol();assert.equal((await protocol.transact(projectId,f.request)).phase,'not_applied');assert.equal(f.writes,0)
  f.documents.get(id(3)).version=7
  assert.equal((await protocol.transact(projectId,f.request)).phase,'not_applied');assert.equal(f.writes,0)
})
test('missing evidence or failed terminal rejection persistence stays unknown',async()=>{
  const f=fixture(),protocol=f.protocol()
  assert.equal((await protocol.recover(projectId,{operationId:f.request.operationId,userId,documentId:id(3)})).phase,'unknown')
  f.documents.get(id(3)).version=8;f.lease.writeReceipt=async()=>{throw Error('Redis unavailable')}
  assert.equal((await protocol.transact(projectId,f.request)).phase,'unknown');assert.equal(f.writes,0)
})
