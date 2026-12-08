import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {beginExpectedAuditUpdate,acknowledgeAuditUpdate} from '../module/frontend/audit-expected-update.mjs'
const projectId='a'.repeat(24),userId='b'.repeat(24),documentId='c'.repeat(24),origin={kind:'litralib-audit',historyClientId:'00000000-0000-4000-8000-000000000001'}
test.beforeEach(()=>{origin.historyClientId=randomUUID()})
const update=()=>({doc:documentId,v:7,meta:{user_id:userId,type:'external',origin:{...origin}}})
const result=()=>({decision:'applied',operation:{phase:'applied',expectedVersion:7,documentVersion:8,nativeOrigin:{...origin}}})
test('only the active project/document/actor and exact confirmed native origin/version can acknowledge an external event',async()=>{
  const ticket=beginExpectedAuditUpdate({projectId,userId,documentId})
  const pending=acknowledgeAuditUpdate(projectId,documentId,update())
  assert.equal(await acknowledgeAuditUpdate('d'.repeat(24),documentId,update()),false)
  assert.equal(await acknowledgeAuditUpdate(projectId,'d'.repeat(24),update()),false)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,{...update(),meta:{...update().meta,user_id:'d'.repeat(24)}}),false)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,{...update(),meta:{...update().meta,origin:{kind:'other'}}}),false)
  ticket.settle(result());assert.equal(await pending,true)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,update()),false)
})
test('failed/unknown/canceled, forged origin and wrong versions preserve the native warning',async()=>{
  for(const mode of ['unknown','cancel','origin','version','client']){
    origin.historyClientId=randomUUID()
    const ticket=beginExpectedAuditUpdate({projectId,userId,documentId}),event=update()
    if(mode==='origin')event.meta.origin={...origin,historyClientId:'00000000-0000-4000-8000-000000000002'}
    if(mode==='version')event.v++
    if(mode==='client')event.meta.source='real-time-client'
    const pending=acknowledgeAuditUpdate(projectId,documentId,event)
    if(mode==='cancel')ticket.dispose();else ticket.settle(mode==='unknown'?{decision:'unknown'}:result())
    assert.equal(await pending,false)
  }
})

test('a confirmed response arriving before its realtime event is still acknowledged exactly once',async()=>{
  const ticket=beginExpectedAuditUpdate({projectId,userId,documentId});ticket.settle(result());ticket.dispose()
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,update()),true)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,update()),false)
})
test('a pull or push of ones own (source litralib-git) is expected only by that person, only in this paper, only for a while',async()=>{
  const {expectGitUpdates}=await import('../module/frontend/audit-expected-update.mjs')
  const git=(user=userId,extra={})=>({doc:documentId,v:3,meta:{type:'external',source:'litralib-git',user_id:user,...extra}})
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,git()),false,'not expected yet: Overleaf\'s notice stays')
  expectGitUpdates(projectId,userId,5000)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,git()),true)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,git('d'.repeat(24))),false,'a collaborator\'s pull still shows the notice')
  assert.equal(await acknowledgeAuditUpdate('e'.repeat(24),documentId,git()),false,'another project')
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,{...git(),meta:{...git().meta,source:'litralib-agent'}}),false,'not an agent window')
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,git(userId,{origin:{kind:'file-restore'}})),false,'only the plain external update')
  expectGitUpdates(projectId,'f'.repeat(24),0)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,git('f'.repeat(24))),false,'an expired window')
})
test('an Agent change and its Undo (their own sources) are expected only by the asker, only for a while',async()=>{
  const {expectAgentUpdates}=await import('../module/frontend/audit-expected-update.mjs')
  const agent=(source,user=userId)=>({doc:documentId,v:4,meta:{type:'external',source,user_id:user}})
  const asker='9'.repeat(24)
  for(const source of['litralib-agent','litralib-agent-undo'])assert.equal(await acknowledgeAuditUpdate(projectId,documentId,agent(source,asker)),false,'not expected yet')
  expectAgentUpdates(projectId,asker,5000)
  for(const source of['litralib-agent','litralib-agent-undo'])assert.equal(await acknowledgeAuditUpdate(projectId,documentId,agent(source,asker)),true,source)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,agent('litralib-agent-x',asker)),false,'only the exact sources')
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,agent('litralib-agent-undo','d'.repeat(24))),false,'a collaborator still sees the notice')
  const late='8'.repeat(24);expectAgentUpdates(projectId,late,0)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,agent('litralib-agent-undo',late)),false,'outside the window')
})
