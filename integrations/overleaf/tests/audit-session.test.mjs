import test from 'node:test'
import assert from 'node:assert/strict'
import { createAuditSession } from '../module/frontend/audit-session.mjs'
const pid='a'.repeat(24),raw='@article{key,title={A Study},author={Alice Smith},year={2024},note={PRIVATE NOTE}}'
const entry=(index=0)=>({key:'key',definition:{id:index.toString(16).padStart(24,'0'),offset:0,text:raw,path:'refs.bib',version:1}})
const json=value=>({ok:true,status:200,redirected:false,json:async()=>value})
function record(selector,revision=1){return{id:selector.documentId.padStart(64,'0'),documentId:selector.documentId,from:selector.from,key:selector.key,sourceHash:selector.sourceHash,revision,decision:'review',result:{before:raw,status:'checked',changes:[]}}}
test('online checking requires consent and sends only native selectors with the current CSRF token',async()=>{
  const calls=[],session=createAuditSession({projectId:pid,flush:async()=>{},csrf:()=> 'synthetic-csrf',fetcher:async(path,options)=>{calls.push([path,options]);return json(record(JSON.parse(options.body).selector))}})
  await assert.rejects(session.checkBatch([entry()],{confirmed:false}),/confirm/i)
  assert.equal(calls.length,0)
  await session.checkBatch([entry()],{confirmed:true})
  assert.equal(calls.length,1);assert.match(calls[0][0],/litralib\/audit\/check$/)
  assert.equal(calls[0][1].headers['X-CSRF-Token'],'synthetic-csrf')
  const body=JSON.parse(calls[0][1].body)
  assert.equal(body.confirmed,true);assert.equal(body.consentVersion,2);assert.equal(body.selector.sourceHash.length,64);assert.equal(body.expectedRevision,0)
  assert.doesNotMatch(calls[0][1].body,/PRIVATE NOTE|A Study/)
})
test('saved report reload carries exact source-bound results and keep uses the reviewed revision',async()=>{
  let saved,kept
  const session=createAuditSession({projectId:pid,flush:async()=>{},csrf:()=>'',fetcher:async(path,options)=>{
    if(options.method==='GET')return json({entries:saved?[saved]:[],revision:1,capabilities:{apply:false}})
    const body=JSON.parse(options.body)
    if(path.endsWith('/keep')){kept=body;return json({...saved,revision:2,decision:'kept'})}
    saved=record(body.selector);return json(saved)
  }})
  await session.checkBatch([entry()],{confirmed:true});await session.load()
  const current=session.recordFor(entry());assert.equal(current.id,saved.id)
  assert.equal(session.recordFor({...entry(),definition:{...entry().definition,text:raw.replace('A Study','Changed')}}),null)
  await session.keep(current);assert.deepEqual(kept,{recordId:saved.id,expectedRevision:1});assert.equal(session.recordFor(entry()).decision,'kept')
})
test('batches cap selection at20 and pending requests at4 with explicit progress',async()=>{
  let active=0,max=0;const progress=[]
  const session=createAuditSession({projectId:pid,flush:async()=>{},csrf:()=>'',fetcher:async(_path,options)=>{
    active++;max=Math.max(max,active);await new Promise(resolve=>setTimeout(resolve,5));active--
    return json(record(JSON.parse(options.body).selector))
  }})
  await assert.rejects(session.checkBatch(Array.from({length:21},(_,i)=>entry(i)),{confirmed:true}),/20/)
  const result=await session.checkBatch(Array.from({length:8},(_,i)=>entry(i)),{confirmed:true,onProgress:value=>progress.push(value.completed)})
  assert.equal(result.completed,8);assert.equal(max,4);assert.equal(progress.at(-1),8)
})
test('cancel aborts active requests and a late response cannot revive saved state or callbacks',async()=>{
  let release,started;const ready=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve),progress=[]
  const session=createAuditSession({projectId:pid,flush:async()=>{},csrf:()=>'',fetcher:async(_path,options)=>{started();await gate;return json(record(JSON.parse(options.body).selector))}})
  const pending=session.checkBatch([entry()],{confirmed:true,onProgress:value=>progress.push(value.completed)})
  await ready;session.cancel();release();await assert.rejects(pending,error=>error.name==='AbortError')
  assert.equal(session.recordFor(entry()),null);assert.equal(progress.at(-1),0)
})
test('project disposal and lost project generation cannot write to a different project session',async()=>{
  let current=true,calls=0
  const session=createAuditSession({projectId:pid,current:()=>current,flush:async()=>{},csrf:()=>'',fetcher:async()=>{calls++;return json({entries:[],revision:0})}})
  current=false;await assert.rejects(session.load(),/project|closed/i);assert.equal(calls,0)
  current=true;session.dispose();await assert.rejects(session.load(),/project|closed/i)
})
test('reader/API errors preserve server conflicts without rendering HTML or starting retries',async()=>{
  let calls=0
  const session=createAuditSession({projectId:pid,flush:async()=>{},csrf:()=>'',fetcher:async()=>{calls++;return{ok:false,status:409,json:async()=>({error:'This review changed. Refresh.'})}}})
  const result=await session.checkBatch([entry()],{confirmed:true})
  assert.equal(result.errors.length,1);assert.match(result.errors[0].message,/review changed/);assert.equal(calls,1)
})
test('a slow report reload cannot erase a newer completed check',async()=>{
  let release,started;const ready=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve)
  const session=createAuditSession({projectId:pid,flush:async()=>{},csrf:()=>'',fetcher:async(_path,options)=>{
    if(options.method==='GET'){started();await gate;return json({entries:[],revision:0})}
    return json(record(JSON.parse(options.body).selector))
  }})
  const loading=session.load();await ready;await session.checkBatch([entry()],{confirmed:true});release();await loading
  assert.equal(session.recordFor(entry()).revision,1)
})

test('apply flushes first, sends saved identity only, and follows the exact accepted source through undo',async()=>{
  const e=entry(),after=raw.replace('2024','2025'),saved={...record({documentId:e.definition.id,key:e.key,from:0,sourceHash:'a'.repeat(64)}),result:{before:raw,after,status:'update',changes:[{field:'year'}]}},events=[]
  const session=createAuditSession({projectId:pid,userId:'b'.repeat(24),flush:async()=>events.push('flush'),csrf:()=>'',fetcher:async(path,options)=>{
    if(options.method==='GET')return json({entries:[saved],capabilities:{apply:true,undo:true}})
    events.push(JSON.parse(options.body));return json({...saved,revision:path.endsWith('/undo')?3:2,decision:path.endsWith('/undo')?'undone':'applied',appliedVariant:'metadata'})
  }})
  await session.load();const applied=await session.apply(saved,'metadata');assert.equal(applied.decision,'applied');assert.equal(events[0],'flush');assert.deepEqual(events[1],{recordId:saved.id,expectedRevision:1,variant:'metadata'})
  const moved={...e,definition:{...e.definition,text:'% moved\n'+after,offset:8}}
  assert.equal(session.recordFor(moved).decision,'applied')
  await session.undo(session.recordFor(moved));assert.equal(session.recordFor(e).decision,'undone')
})
test('recovery uses only the saved record/revision and never starts apply again',async()=>{
  const e=entry(),saved={...record({documentId:e.definition.id,key:e.key,from:0}),decision:'unknown'},calls=[]
  const session=createAuditSession({projectId:pid,flush:async()=>{throw Error('Recovery must not start an edit')},csrf:()=>'',fetcher:async(path,options)=>{calls.push(path);if(options.method==='GET')return json({entries:[saved]});assert.deepEqual(JSON.parse(options.body),{recordId:saved.id,expectedRevision:1});return json({...saved,revision:2,decision:'conflict'})}})
  await session.load();assert.equal(session.unresolved().length,1);await session.recover({...saved,informational:true});assert.match(calls[1],/\/recover$/);assert.equal(session.unresolved().length,0)
})
test('semantic carry-over is informational and cannot replace a raw-reformatted saved proposal',async()=>{
  const e=entry(),saved={...record({documentId:e.definition.id,key:e.key,from:0}),result:{before:raw,after:raw.replace('2024','2025'),status:'update',changes:[{field:'year'}]}}
  const session=createAuditSession({projectId:pid,flush:async()=>{},csrf:()=>'',fetcher:async()=>json({entries:[saved]})});await session.load()
  const reformatted={...e,definition:{...e.definition,text:raw.replace('title={A Study}','TITLE = "A Study"')}}
  assert.equal(session.recordFor(reformatted),null)
  assert.equal(session.reviewFor(reformatted).informational,true)
  await assert.rejects(session.apply(session.reviewFor(reformatted),'metadata'),/reformat|current|Refresh/i)
})



test('inline checking sends only a native prose selector, reloads the exact source-bound review and never permits apply',async()=>{
  const e=entry(),rawInline='\\bibitem{key}A. Smith et al.\\newblock A Study.\\newblock Journal, 2024.',inline={raw:rawInline,bibtex:raw},value={...e,definition:{...e.definition,text:rawInline,inline}},calls=[]
  const saved={id:'d'.repeat(64),documentId:e.definition.id,key:'key',from:0,kind:'inline',sourceText:rawInline,revision:1,decision:'review',result:{before:raw,readOnly:true,status:'checked',changes:[]}}
  const session=createAuditSession({projectId:pid,flush:async()=>{},csrf:()=>'',fetcher:async(path,options)=>{calls.push([path,options]);return options.method==='GET'?json({entries:[saved]}):json(saved)}})
  await session.checkBatch([value],{confirmed:true});const body=JSON.parse(calls[0][1].body)
  assert.equal(body.selector.kind,'inline');assert.equal(body.selector.sourceHash.length,64);assert.doesNotMatch(calls[0][1].body,/bibitem|A Study|Alice|PRIVATE/)
  assert.equal(session.recordFor(value).kind,'inline');await session.load();assert.equal(session.recordFor(value).result.readOnly,true)
  await assert.rejects(session.apply(saved,'metadata'),/inline|prose|read.only/i);assert.equal(calls.length,2)
})
