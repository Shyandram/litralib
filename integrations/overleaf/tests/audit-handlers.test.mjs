import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { createAuditHandlers } from '../module/audit/handlers.mjs'
import { AuditStoreError } from '../module/audit/store.mjs'
const raw='@article{key,title={A Study},author={Alice Smith},year={2024},journal={Old}}'
const hash=value=>createHash('sha256').update(value).digest('hex')
const project='a'.repeat(24),user='b'.repeat(24),documentId='c'.repeat(24)
const selector={documentId,key:'key',from:0,sourceHash:hash(raw)}
const snapshot=(text=raw)=>({documents:[{id:documentId,path:'refs.bib',text,version:7}],limited:[],revision:'source'})
function response(){return Object.assign(new EventEmitter(),{statusCode:200,destroyed:false,writableEnded:false,headers:{},set(key,value){this.headers[key]=value;return this},status(value){this.statusCode=value;return this},json(value){this.body=value;this.writableEnded=true;return this}})}
function fixture(overrides={}){
  const calls={checks:[],saved:[],kept:[]},saved={revision:0,entries:[]}
  const api={getReport:async()=>saved,saveResult:async(scope,value)=>{calls.saved.push([scope,value]);return{id:'d'.repeat(64),revision:1,...value}},keep:async(scope,value)=>{calls.kept.push([scope,value]);return{decision:'kept'}}}
  const handlers=createAuditHandlers({readRequest:req=>req.parsed,userId:()=>user,store:async()=>api,readSources:async()=>snapshot(),engine:()=>({check:async(before,{signal})=>{calls.checks.push([before,signal]);return{status:'checked',before,changes:[],coverage:{limitations:[]}}}}),...overrides})
  const request=(body={selector,confirmed:true,expectedRevision:0})=>{
    const req={parsed:{params:{Project_id:project},body}}
    Object.defineProperty(req,'body',{get(){throw Error('Native request body lockdown')}})
    Object.defineProperty(req,'params',{get(){throw Error('Native request params lockdown')}})
    return req
  }
  return{handlers,calls,request,api,saved}
}
test('GET only returns the current account report and never starts an external lookup',async()=>{
  const {handlers,calls,request}=fixture(),res=response();await handlers.report(request({}),res)
  assert.equal(res.statusCode,200);assert.equal(calls.checks.length,0);assert.deepEqual(res.body.entries,[])
  assert.equal(res.body.capabilities.apply,false);assert.equal(res.headers['Cache-Control'],'private, no-store')
})
test('explicit sharing and only a server-resolved source selector are accepted',async()=>{
  const {handlers,calls,request}=fixture()
  for(const body of [{selector,confirmed:false,expectedRevision:0},{selector,confirmed:true,expectedRevision:0,before:'PRIVATE OVERRIDE'}]){
    const res=response();await handlers.check(request(body),res);assert.equal(res.statusCode,400)
  }
  const res=response();await handlers.check(request(),res)
  assert.equal(res.statusCode,200);assert.equal(calls.checks[0][0],raw);assert.equal(calls.saved[0][0].userId,user);assert.equal(calls.saved[0][1].entry.sourceVersion,7)
})
test('stale source hashes, fake nested entries and non-bibliography documents never reach a provider',async()=>{
  for(const [body,readSources]of [
    [{selector:{...selector,sourceHash:'0'.repeat(64)},confirmed:true,expectedRevision:0},async()=>snapshot()],
    [{selector:{...selector,from:9},confirmed:true,expectedRevision:0},async()=>snapshot('@comment{'+raw+'}')],
    [{selector,confirmed:true,expectedRevision:0},async()=>({...snapshot(),documents:[{...snapshot().documents[0],path:'private.tex'}]})],
  ]){
    const {handlers,calls,request}=fixture({readSources}),res=response();await handlers.check(request(body),res)
    assert.ok([400,409].includes(res.statusCode));assert.equal(calls.checks.length,0)
  }
})
test('an entry changed during lookup is not saved as a current result',async()=>{
  let reads=0
  const {handlers,calls,request}=fixture({readSources:async()=>snapshot(reads++?raw.replace('Old','Changed'):raw)}),res=response()
  await handlers.check(request(),res);assert.equal(res.statusCode,409);assert.equal(calls.saved.length,0)
})
test('stale row revisions and unresolved operations reject a check before the provider runs',async()=>{
  const {handlers,calls,request,saved}=fixture()
  saved.entries.push({id:'d'.repeat(64),documentId,key:'key',from:0,sourceHash:hash(raw),revision:2,decision:'kept'})
  const res=response();await handlers.check(request(),res);assert.equal(res.statusCode,409);assert.equal(calls.checks.length,0)
})
test('keep acts on a saved revision and cannot accept a caller replacement',async()=>{
  const {handlers,calls,request}=fixture(),res=response()
  await handlers.keep(request({recordId:'d'.repeat(64),expectedRevision:2}),res)
  assert.equal(res.body.decision,'kept');assert.equal(calls.kept[0][1].expectedRevision,2)
  const invalid=response();await handlers.keep(request({recordId:'d'.repeat(64),expectedRevision:2,after:'injected'}),invalid)
  assert.equal(invalid.statusCode,400)
})
test('response close aborts the provider and prevents a late report write',async()=>{
  let started,signal
  const ready=new Promise(resolve=>started=resolve)
  const {handlers,calls,request}=fixture({engine:()=>({check:async(_before,options)=>{signal=options.signal;started();await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))}})})
  const res=response(),pending=handlers.check(request(),res);await ready;res.destroyed=true;res.emit('close');await pending
  assert.equal(signal.aborted,true);assert.equal(calls.saved.length,0);assert.equal(res.body,undefined)
})
test('native storage conflicts remain safe structured errors',async()=>{
  const {handlers,request,api}=fixture();api.saveResult=async()=>{throw new AuditStoreError(409)}
  const res=response();await handlers.check(request(),res);assert.equal(res.statusCode,409);assert.match(res.body.error,/review changed/i)
})

test('write actions use locked native inputs, reject caller text, and preserve intent completion after response close',async()=>{
  let started,finish,calls=0
  const ready=new Promise(resolve=>started=resolve),wait=new Promise(resolve=>finish=resolve)
  const operations={apply:async(scope,body,{signal})=>{calls++;assert.equal(scope.userId,user);assert.equal(body.variant,'metadata');started();await wait;assert.equal(signal.aborted,true);return{id:body.recordId,decision:'applied'}},undo:async()=>{},recover:async()=>{}}
  const {handlers,request}=fixture({operations}),bad=response()
  await handlers.apply(request({recordId:'d'.repeat(64),expectedRevision:1,variant:'metadata',after:'caller text'}),bad);assert.equal(bad.statusCode,400);assert.equal(calls,0)
  const res=response(),pending=handlers.apply(request({recordId:'d'.repeat(64),expectedRevision:1,variant:'metadata'}),res)
  await ready;res.destroyed=true;res.emit('close');finish();await pending
  assert.equal(calls,1);assert.equal(res.body,undefined)
})

test('report write capabilities follow current native writer permission',async()=>{
  const operations={apply:async()=>{},undo:async()=>{},recover:async()=>{}}
  for(const writable of [false,true]){
    const {handlers,request}=fixture({operations,canWrite:async()=>writable}),res=response();await handlers.report(request({}),res)
    assert.equal(res.body.capabilities.apply,writable);assert.equal(res.body.capabilities.undo,writable)
  }
})

test('inline checks resolve native prose and stay read-only, while private comment edits during lookup refuse persistence',async()=>{
  for(const changed of [false,true]){
    const raw=String.raw`\bibitem{key}A. Smith et al.\newblock A Study.\newblock Old, 2024. DOI:10.1234/x % PRIVATE COMMENT`,text='\\begin{thebibliography}{9}\n'+raw+'\n\\end{thebibliography}',from=text.indexOf('\\bibitem')
    let reads=0,lookups=0
    const f=fixture({readSources:async()=>({documents:[{id:documentId,path:'main.tex',version:7,text:changed&&reads++?text.replace('PRIVATE COMMENT','EDITED PRIVATE COMMENT'):text}],limited:[]}),engine:()=>({check:async()=>{throw Error('Inline dispatch expected')},checkInline:async reference=>{lookups++;assert.equal(reference.truncated,true);return{status:'checked',before:reference.bibtex,readOnly:true,changes:[]}}})}),res=response()
    await f.handlers.check(f.request({selector:{kind:'inline',documentId,key:'key',from,sourceHash:hash(raw)},confirmed:true,expectedRevision:0}),res)
    assert.equal(lookups,1);assert.equal(res.statusCode,changed?409:200);assert.equal(f.calls.saved.length,changed?0:1)
    if(!changed){assert.equal(f.calls.saved[0][1].entry.sourceText,raw);assert.equal(f.calls.saved[0][1].result.readOnly,true)}
  }
})

test('arXiv checks require the expanded consent even from an already open legacy browser tab',async()=>{
  for(const inline of [false,true]){
    const prose=String.raw`\bibitem{key}A. Smith.\newblock A Study.\newblock arXiv, 2024. \url{https://arxiv.org/abs/2401.12345v2}`
    const bib='@misc{key,title={A Study},author={Alice Smith},year={2024},eprint={2401.12345v2},archiveprefix={arXiv}}'
    const text=inline?'\\begin{thebibliography}{9}\n'+prose+'\n\\end{thebibliography}':bib
    let checks=0
    const f=fixture({readSources:async()=>({documents:[{id:documentId,path:inline?'main.tex':'refs.bib',text,version:7}],limited:[]}),engine:()=>({check:async before=>{checks++;return{status:'checked',before,changes:[]}},checkInline:async reference=>{checks++;return{status:'checked',readOnly:true,before:reference.bibtex,changes:[]}}})})
    const selected={documentId,key:'key',from:inline?text.indexOf('\\bibitem'):0,sourceHash:hash(inline?prose:bib),...(inline?{kind:'inline'}:{})}
    const legacy=response();await f.handlers.check(f.request({selector:selected,confirmed:true,expectedRevision:0}),legacy)
    assert.equal(legacy.statusCode,400);assert.equal(checks,0);assert.match(legacy.body.error,/arXiv/)
    const accepted=response();await f.handlers.check(f.request({selector:selected,confirmed:true,consentVersion:2,expectedRevision:0}),accepted)
    assert.equal(accepted.statusCode,200);assert.equal(checks,1)
  }
})
