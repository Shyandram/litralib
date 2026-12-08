import test from 'node:test'
import assert from 'node:assert/strict'
import { createGuardedTransaction } from '../project-transaction/guard.mjs'
import { prepareGuardedReplacement,validateTransactionRequest } from '../module/audit/project-guard.mjs'
import { selectBibliographyManifest } from '../module/project-sources.mjs'
import { createHash,randomUUID } from 'node:crypto'
const id=n=>n.toString(16).padStart(24,'0'),hash=text=>createHash('sha256').update(text).digest('hex'),projectId=id(1)
const before='@article{mine,title={A Study},author={Alice Smith},year={2024},doi={10.1234/x},journal={Old}}',after=before.replace('Old','New')
function fixture(){
  const events=[],tree={_id:projectId,rootFolder:[{_id:id(2),docs:[{_id:id(3),name:'a.bib'},{_id:id(4),name:'b.bib'}]}]},state=new Map([[id(3),{text:before,version:7,alreadyLoaded:true}],[id(4),{text:'@misc{other,title={Other}}',version:2,alreadyLoaded:false}]])
  let held=false,lost=false,manifestReads=0,wrote=false
  const deps={validateRequest:validateTransactionRequest,prepare:prepareGuardedReplacement,
    withProjectLock:async(_project,operation)=>{held=true;events.push('lock');try{return await operation({verify:async()=>{events.push('verify');if(lost)throw Error('lease lost')}})}finally{held=false;events.push('release')}},
    drain:async()=>events.push('drain'),
    readManifest:async()=>{assert.equal(held,true);manifestReads++;events.push('manifest');return selectBibliographyManifest(tree,projectId)},
    readDocument:async(_project,docId)=>{assert.equal(held,true);events.push('read:'+docId);return{...state.get(docId)}},
    evictDocument:async(_project,docId)=>{assert.equal(held,true);events.push('evict:'+docId)},
    commit:async plan=>{assert.equal(held,true);events.push('commit');wrote=true;state.set(plan.documentId,{text:plan.newLines.join('\n'),version:8,alreadyLoaded:true});return{phase:'applied',documentVersion:8,cleanupTarget:true}},
  }
  const manifest=selectBibliographyManifest(tree,projectId),request={userId:id(5),operationId:randomUUID(),documentId:id(3),kind:'apply',manifestRevision:manifest.revision,documents:[...state].map(([docId,value])=>({id:docId,version:value.version,hash:hash(value.text)})),entry:{before,after,key:'mine',from:0,variant:'metadata'}}
  return{deps,events,request,state,tree,get wrote(){return wrote},get manifestReads(){return manifestReads},lose(){lost=true}}
}
test('the actual guard drains and validates all documents and fresh metadata before committing under one lock',async()=>{
  const f=fixture(),result=await createGuardedTransaction(f.deps)(projectId,f.request)
  assert.equal(result.phase,'applied');assert.equal(f.manifestReads,2)
  assert.ok(f.events.indexOf('drain')<f.events.indexOf('manifest'));assert.ok(f.events.indexOf('commit')<f.events.indexOf('release'))
  assert.ok(f.events.includes('evict:'+id(4)));assert.ok(!f.events.includes('evict:'+id(3)))
})
test('earlier queued edits drain first and cause a stale project precondition with no audit write',async()=>{
  const f=fixture();f.deps.drain=async()=>{f.events.push('drain');f.state.get(id(4)).version++}
  await assert.rejects(createGuardedTransaction(f.deps)(projectId,f.request),error=>error.status===409)
  assert.equal(f.wrote,false);assert.equal(f.events.at(-1),'release')
})
test('later queued edits are left for native processing after this locked validation/write',async()=>{
  const f=fixture(),base=f.deps.withProjectLock;let queued=false
  f.deps.readDocument=async(_project,docId)=>{queued=true;return{...f.state.get(docId)}}
  f.deps.withProjectLock=async(project,operation)=>{const value=await base(project,operation);if(queued){f.events.push('later-update');f.state.get(id(3)).version++}return value}
  await createGuardedTransaction(f.deps)(projectId,f.request)
  assert.ok(f.events.indexOf('commit')<f.events.indexOf('later-update'));assert.equal(f.state.get(id(3)).version,9)
})
test('tree changes during document reads reject the write at the second metadata validation',async()=>{
  const f=fixture();f.deps.readDocument=async(_project,docId)=>{if(!f.tree.rootFolder[0].docs.some(doc=>doc._id===id(9)))f.tree.rootFolder[0].docs.push({_id:id(9),name:'new.bib'});return{...f.state.get(docId)}}
  await assert.rejects(createGuardedTransaction(f.deps)(projectId,f.request),error=>error.status===409)
  assert.equal(f.wrote,false)
})
test('lost lease during a cold read prevents writing and eviction under another worker lock',async()=>{
  const f=fixture();f.deps.readDocument=async(_project,docId)=>{f.lose();return{...f.state.get(docId)}}
  await assert.rejects(createGuardedTransaction(f.deps)(projectId,f.request),error=>error.status===409)
  assert.equal(f.wrote,false);assert.equal(f.events.some(value=>value.startsWith('evict:')),false)
})
test('a write/flush error does not evict the potentially modified cold target',async()=>{
  const f=fixture();f.state.get(id(3)).alreadyLoaded=false;f.deps.commit=async()=>{throw Error('native flush failed after OT')}
  await assert.rejects(createGuardedTransaction(f.deps)(projectId,f.request),/native flush failed/)
  assert.equal(f.events.includes('evict:'+id(3)),false);assert.equal(f.events.includes('evict:'+id(4)),true)
})
test('an oversized cold document stops further reads before allocating the rest of the bibliography',async()=>{
  const f=fixture();f.tree.rootFolder[0].docs.push({_id:id(6),name:'c.bib'});f.request.manifestRevision=selectBibliographyManifest(f.tree,projectId).revision
  f.deps.readDocument=async(_project,docId)=>{if(docId===id(6))assert.fail('Read past the oversized document');return docId===id(4)?{text:'x'.repeat(512*1024+1),version:2,alreadyLoaded:false}:{...f.state.get(docId)}}
  await assert.rejects(createGuardedTransaction(f.deps)(projectId,f.request),error=>error.status===413)
  assert.equal(f.wrote,false)
})
