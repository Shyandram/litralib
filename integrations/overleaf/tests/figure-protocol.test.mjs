import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createTransactionProtocol} from '../project-transaction/protocol.mjs'
import {selectFigureManifest} from '../module/project-sources.mjs'
import {createFigurePlan,prepareFigureTransaction,validateFigureRequest,figureRequestDigest} from '../module/figures/planner.mjs'
const id=n=>n.toString(16).padStart(24,'0'),projectId=id(1),userId=id(8),documentId=id(3)
function fixture(){
  const manifest=selectFigureManifest({_id:projectId,rootFolder:[{_id:id(2),docs:[{_id:documentId,name:'main.tex'}],fileRefs:[{_id:id(5),name:'old.png',hash:'a'.repeat(40),rev:0},{_id:id(6),name:'new.svg',hash:'b'.repeat(40),rev:0}]}]},projectId)
  let document={id:documentId,path:'main.tex',text:'\\includegraphics{old.png} % PRIVATE CAPTION',version:4,alreadyLoaded:true},writes=0,flushes=0
  const receipts=new Map(),operations=new Map(),plan=createFigurePlan({manifest,snapshots:[document],selector:{kind:'asset',value:'old.png'},target:'new.svg'}),request={operationId:randomUUID(),userId,documentId,kind:'apply',variant:'figure',manifestRevision:manifest.revision,documents:plan.documents,selector:plan.selector,target:plan.target}
  const lease={verify:async()=>{},readReceipt:async operationId=>receipts.get(operationId)||null,writeReceipt:async(operationId,raw,expected)=>{assert.equal(receipts.get(operationId)||null,expected);receipts.set(operationId,raw)}}
  const dependencies={originKind:'litralib-figure',variants:['figure'],variantOf:request=>request.variant,requestDigest:figureRequestDigest,secret:'synthetic-native-proof-key-that-is-long-enough',validateRequest:validateFigureRequest,prepare:prepareFigureTransaction,withProjectLock:async(_project,callback)=>callback(lease),drain:async()=>{},readManifest:async()=>manifest,readDocument:async()=>({...document}),evictDocument:async()=>{},
    writeDocument:async next=>{writes++;document={...document,text:next.newLines.join('\n'),version:document.version+1};operations.set(next.expectedVersion,{doc:documentId,v:next.expectedVersion,meta:{user_id:userId,type:'external',origin:next.origin}})},
    flushDocument:async()=>{flushes++},readOperation:async(_project,_doc,version)=>operations.get(version)||null}
  return{dependencies,request,receipts,operations,get writes(){return writes},get flushes(){return flushes}}
}
test('figure protocol commits the guarded source once with its own signed origin and metadata-only receipt',async()=>{
  const f=fixture(),protocol=createTransactionProtocol(f.dependencies),result=await protocol.transact(projectId,f.request)
  assert.equal(result.phase,'applied');assert.equal(result.variant,'figure');assert.equal(result.nativeOrigin.kind,'litralib-figure');assert.equal(result.documentVersion,5);assert.equal(f.writes,1)
  assert.equal((await protocol.transact(projectId,f.request)).phase,'applied');assert.equal(f.writes,1)
  assert.doesNotMatch(JSON.stringify([...f.receipts.values()]),/PRIVATE CAPTION|includegraphics|old.png/)
  const wrong=createTransactionProtocol({...f.dependencies,originKind:'litralib-audit',variants:['metadata','local']});assert.equal((await wrong.recover(projectId,{operationId:f.request.operationId,userId,documentId})).phase,'unknown')
})
test('a lost figure response recovers exact signed native evidence and flushes without repeating its edit',async()=>{
  const f=fixture(),write=f.dependencies.writeDocument;f.dependencies.writeDocument=async plan=>{await write(plan);throw Error('flush or response lost')}
  const protocol=createTransactionProtocol(f.dependencies),unknown=await protocol.transact(projectId,f.request);assert.equal(unknown.phase,'unknown');assert.equal(f.writes,1)
  const recovered=await protocol.recover(projectId,{operationId:f.request.operationId,userId,documentId});assert.equal(recovered.phase,'applied');assert.equal(recovered.nativeOrigin.kind,'litralib-figure');assert.equal(f.writes,1);assert.equal(f.flushes,1)
})
