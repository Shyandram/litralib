// Actual pinned Mongo driver/server with a disposable loopback database; no Writer service needed.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { randomUUID,createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createAuditStore } from '../module/audit/store.mjs'
const upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url),tools=new URL('../../../../writing-native-runtime/',import.meta.url)
const requireHere=createRequire(import.meta.url);requireHere(new URL('.pnp.cjs',upstream).pathname).setup()
const {MongoClient,BSON}=createRequire(new URL('services/web/package.json',upstream))('mongodb-legacy')
let child,client,collection,root
const readers=new Set(),writers=new Set()
const owner={userId:'a'.repeat(24),projectId:'b'.repeat(24)},other={...owner,userId:'c'.repeat(24)},elsewhere={...owner,projectId:'d'.repeat(24)}
const key=scope=>scope.userId+':'+scope.projectId
const store=()=>createAuditStore({collection,documentBytes:BSON.calculateObjectSize,authorize:async(scope,{write})=>(write?writers:readers).has(key(scope))})
const hash=value=>createHash('sha256').update(value).digest('hex')
const before='@article{key,title={A Study},author={Alice Smith},year={2024},journal={Old}}',after=before.replace('Old','New')
const entry=()=>({documentId:'e'.repeat(24),key:'key',from:0,sourceVersion:1,before})
const result=()=>({status:'update',before,after,message:'Review',changes:[{field:'journal',before:'Old',after:'New'}],sources:[]})
const nativeOrigin={kind:'litralib-audit',historyClientId:randomUUID()}
const binding={variant:'metadata',requestDigest:hash('request'),beforeDocumentHash:hash(before),afterDocumentHash:hash(after)}
const operation=()=>({...binding,id:randomUUID(),kind:'apply',expectedVersion:1,beforeHash:hash(before),afterHash:hash(after)})
test.before(async()=>{
  root=await fs.mkdtemp(path.join(os.tmpdir(),'writer-report-mongo-'))
  const reserve=net.createServer();await new Promise(resolve=>reserve.listen(0,'127.0.0.1',resolve));const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve))
  child=spawn(new URL('mongodb-linux-x86_64-ubuntu2404-8.0.17/bin/mongod',tools).pathname,['--bind_ip','127.0.0.1','--port',String(port),'--dbpath',root,'--logpath',path.join(root,'mongo.log'),'--wiredTigerCacheSizeGB','0.25'],{detached:true,stdio:'ignore',env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',LD_LIBRARY_PATH:new URL('system/usr/lib/x86_64-linux-gnu',tools).pathname}})
  child.on('error',()=>{})
  client=new MongoClient('mongodb://127.0.0.1:'+port,{serverSelectionTimeoutMS:2000,connectTimeoutMS:500})
  const end=Date.now()+10000
  while(true){try{await client.connect();break}catch(error){if(child.exitCode!==null||Date.now()>end)throw error;await delay(50)}}
  collection=client.db('writer_disposable_audit').collection('reports')
})
test.beforeEach(async()=>{await collection.deleteMany({});readers.clear();writers.clear();for(const scope of [owner,other,elsewhere]){readers.add(key(scope));writers.add(key(scope))}})
test.after(async()=>{
  await client?.close()
  if(child?.pid&&child.exitCode===null){const exit=new Promise(resolve=>child.once('exit',resolve));process.kill(-child.pid,'SIGTERM');await exit}
  if(root)await fs.rm(root,{recursive:true,force:true})
})
test('personal report persistence is isolated across native accounts and projects',async()=>{
  const first=store(),saved=await first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0})
  assert.equal(saved.revision,1);assert.equal(saved.decision,'review')
  const report=await store().getReport(owner);assert.equal(report.entries.length,1);assert.equal(report.entries[0].result.after,after)
  assert.equal((await first.getReport(other)).entries.length,0);assert.equal((await first.getReport(elsewhere)).entries.length,0)
})
test('revoked read permission blocks saved reports and late lookup writes',async()=>{
  const first=store();await first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0});readers.delete(key(owner))
  await assert.rejects(first.getReport(owner),error=>error.status===403)
  await assert.rejects(first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:1}),error=>error.status===403)
})
test('concurrent tabs cannot overwrite a newer keep decision with a stale check result',async()=>{
  const first=store(),saved=await first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0})
  const decisions=await Promise.allSettled([first.keep(owner,{recordId:saved.id,expectedRevision:1}),store().keep(owner,{recordId:saved.id,expectedRevision:1})])
  assert.equal(decisions.filter(row=>row.status==='fulfilled').length,1)
  assert.equal(decisions.filter(row=>row.status==='rejected'&&row.reason.status===409).length,1)
  await assert.rejects(first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:1}),error=>error.status===409)
  assert.equal((await first.getReport(owner)).entries[0].decision,'kept')
})
test('malformed scope, mismatched source and oversized result are rejected before persistence',async()=>{
  const first=store()
  await assert.rejects(first.getReport({...owner,userId:{$ne:null}}),error=>error.status===400)
  await assert.rejects(first.saveResult(owner,{entry:entry(),result:{...result(),before:'different'},expectedRevision:0}),error=>error.status===400)
  await assert.rejects(first.saveResult(owner,{entry:entry(),result:{...result(),message:'x'.repeat(48*1024)},expectedRevision:0}),error=>error.status===413)
  assert.equal(await collection.countDocuments({}),0)
})
test('durable operation intent requires native write permission and survives a process replacement',async()=>{
  const first=store(),saved=await first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0}),op=operation()
  writers.delete(key(owner));await assert.rejects(first.claimOperation(owner,{recordId:saved.id,expectedRevision:1,operation:op}),error=>error.status===403)
  writers.add(key(owner));const pending=await first.claimOperation(owner,{recordId:saved.id,expectedRevision:1,operation:op})
  assert.equal(pending.decision,'pending');assert.equal((await store().getReport(owner)).entries[0].operation.id,op.id)
  await assert.rejects(first.keep(owner,{recordId:saved.id,expectedRevision:pending.revision}),error=>error.status===409)
  await assert.rejects(first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:pending.revision}),error=>error.status===409)
  const unknown=await store().finishOperation(owner,{recordId:saved.id,expectedRevision:pending.revision,operationId:op.id,outcome:'unknown'})
  assert.equal(unknown.decision,'unknown')
  await assert.rejects(first.claimOperation(owner,{recordId:saved.id,expectedRevision:unknown.revision,operation:operation()}),error=>error.status===409)
})
test('only the matching intent can record a version and authorize an inverse intent',async()=>{
  const first=store(),saved=await first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0}),op=operation()
  const pending=await first.claimOperation(owner,{recordId:saved.id,expectedRevision:1,operation:op})
  await assert.rejects(first.finishOperation(owner,{recordId:saved.id,expectedRevision:pending.revision,operationId:randomUUID(),outcome:'applied',documentVersion:2,nativeOrigin}),error=>error.status===409)
  const applied=await first.finishOperation(owner,{recordId:saved.id,expectedRevision:pending.revision,operationId:op.id,outcome:'applied',documentVersion:2,nativeOrigin})
  assert.equal(applied.decision,'applied')
  const undo={...binding,id:randomUUID(),kind:'undo',expectedVersion:2,beforeHash:hash(after),afterHash:hash(before)}
  const undoPending=await first.claimOperation(owner,{recordId:saved.id,expectedRevision:applied.revision,operation:undo})
  assert.equal(undoPending.operation.kind,'undo');assert.equal(undoPending.previousOperation.id,op.id)
  assert.equal((await first.finishOperation(owner,{recordId:saved.id,expectedRevision:undoPending.revision,operationId:undo.id,outcome:'undone',documentVersion:3,nativeOrigin})).decision,'undone')
})
test('unrelated concurrent results are retained without overwriting one another',async()=>{
  const first=store()
  await Promise.all([first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0}),store().saveResult(owner,{entry:{...entry(),documentId:'f'.repeat(24)},result:result(),expectedRevision:0})])
  const report=await first.getReport(owner);assert.equal(report.entries.length,2);assert.equal(report.revision,2)
})
test('both row-count and full BSON/JSON report budgets are enforced atomically',async()=>{
  const first=store(),saved=await first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0})
  const report=await collection.findOne({})
  report.entries=Array.from({length:200},(_,i)=>({...saved,id:hash('seed'+i)}))
  await collection.replaceOne({_id:report._id},report)
  await assert.rejects(first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0}),error=>error.status===413)
  assert.equal((await first.getReport(owner)).entries.length,200)
  report.entries=[]
  const size=()=>Math.max(BSON.calculateObjectSize(report),Buffer.byteLength(JSON.stringify(report)))
  for(let i=0;;i++){
    const row={...saved,id:hash('large'+i),result:{...result(),message:'x'.repeat(40*1024)}}
    report.entries.push(row)
    if(size()>4*1024*1024-2000){report.entries.pop();break}
  }
  const padding={...saved,id:hash('padding'),result:{...result(),message:''}};report.entries.push(padding)
  padding.result.message='x'.repeat(4*1024*1024-128-size())
  assert.ok(Buffer.byteLength(JSON.stringify(padding.result))<=48*1024)
  await collection.replaceOne({_id:report._id},report)
  const originalCount=report.entries.length
  assert.equal((await first.getReport(owner)).entries.length,originalCount)
  await assert.rejects(first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0}),error=>error.status===413)
  assert.equal((await collection.findOne({_id:report._id})).entries.length,originalCount)
})
test('per-result limits cover BSON overhead as well as the JSON response',async()=>{
  const payload={...result(),diagnostic:Array(8000).fill(1)}
  assert.ok(Buffer.byteLength(JSON.stringify(payload))<48*1024);assert.ok(BSON.calculateObjectSize(payload)>48*1024)
  await assert.rejects(store().saveResult(owner,{entry:entry(),result:payload,expectedRevision:0}),error=>error.status===413)
})

test('claim reserves final receipt space so an otherwise full report cannot strand a committed edit',async()=>{
  const first=store(),saved=await first.saveResult(owner,{entry:entry(),result:result(),expectedRevision:0}),report=await collection.findOne({}),op=operation()
  const measure=value=>Math.max(BSON.calculateObjectSize(value),Buffer.byteLength(JSON.stringify(value)))
  while(measure(report)<4*1024*1024-40000)report.entries.push({...saved,id:hash('reserve'+report.entries.length),result:{...result(),message:'x'.repeat(40000)}})
  report.entries.push({...saved,id:hash('padding'),result:{...result(),message:''}})
  const proposed=structuredClone(report)
  proposed.entries[0].decision='pending';proposed.entries[0].revision++
  proposed.entries[0].operation={...op,phase:'pending',createdAt:new Date().toISOString()};proposed.revision++
  // Leave only 100 bytes beyond the prepared intent's actual serialized size.
  report.entries.at(-1).result.message='x'.repeat(4*1024*1024-100-measure(proposed))
  assert.ok(report.entries.every(row=>Buffer.byteLength(JSON.stringify(row.result))<48*1024))
  await collection.replaceOne({_id:report._id},report)
  await assert.rejects(first.claimOperation(owner,{recordId:saved.id,expectedRevision:1,operation:op}),error=>error.status===413)
  assert.equal((await collection.findOne({_id:report._id})).entries[0].decision,'review')
})

test('inline saved reports bind actual prose, remain account-private and can only keep a manual comparison',async()=>{
  const first=store(),sourceText='\\bibitem{key}Alice Smith.\\newblock A Study.\\newblock Old, 2024.'
  const inlineResult={status:'update',before,readOnly:true,reference:after,changes:[{field:'venue',before:'Old',after:'New'}]}
  const saved=await first.saveResult(owner,{entry:{...entry(),kind:'inline',sourceText},result:inlineResult,expectedRevision:0})
  assert.equal(saved.kind,'inline');assert.equal(saved.sourceText,sourceText);assert.equal(saved.sourceHash,hash(sourceText));assert.equal(saved.result.after,undefined)
  assert.equal((await first.getReport(other)).entries.length,0)
  const kept=await first.keep(owner,{recordId:saved.id,expectedRevision:saved.revision});assert.equal(kept.decision,'kept')
  await assert.rejects(first.claimOperation(owner,{recordId:saved.id,expectedRevision:kept.revision,operation:operation()}),error=>error.status===409)
})
test('inline results cannot store an applicable replacement, local cleanup or an unbounded source snapshot',async()=>{
  const first=store(),base={...entry(),kind:'inline',sourceText:'\\bibitem{key}Alice Smith. A Study. Old, 2024.'},value={status:'checked',before,readOnly:true,changes:[]}
  for(const resultValue of [{...result(),readOnly:true},{...value,localRepair:{after}},{...value,readOnly:false}])await assert.rejects(first.saveResult(owner,{entry:base,result:resultValue,expectedRevision:0}),error=>error.status===400)
  await assert.rejects(first.saveResult(owner,{entry:{...base,sourceText:'x'.repeat(16385)},result:value,expectedRevision:0}),error=>[400,413].includes(error.status))
})
