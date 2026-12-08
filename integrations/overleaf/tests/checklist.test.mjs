import test from 'node:test'
import assert from 'node:assert/strict'
import {createChecklistStore} from '../module/checklist/store.mjs'
const project='a'.repeat(24),user='b'.repeat(24),doc='c'.repeat(24)
const scope={projectId:project,userId:user},source=()=>({revision:'source-1',limited:[],documents:[{id:doc,path:'main.tex',text:'Original manuscript',version:1}]})
function fixture(){
  let row=null,snapshot=source(),writable=true,readable=true,afterWriteError=false,reads=0,writes=0
  const collection={async findOne(filter){reads++;return row?structuredClone(row):null},async insertOne(next){if(row)throw Object.assign(Error(),{code:11000});row=structuredClone(next);writes++;if(afterWriteError)throw Error('connection lost')},async replaceOne(filter,next){if(row?.revision!==filter.revision)return{matchedCount:0};row=structuredClone(next);writes++;if(afterWriteError)throw Error('connection lost');return{matchedCount:1}}}
  const api=createChecklistStore({collection,authorize:async(_scope,{write})=>write?writable:readable,readSources:async()=>structuredClone(snapshot)})
  return{api,setSource:value=>snapshot=value,permission:({read=true,write=true})=>{readable=read;writable=write},unknown:()=>afterWriteError=true,row:()=>row,counters:()=>({reads,writes})}
}
const add=title=>({type:'add',title}),settings=(patch={})=>({type:'settings',wordBudget:6000,pageBudget:9,deadline:{venue:'Example',kind:'paper',due:'2028-02-29T23:59'},...patch})
test('shared checklist persists server IDs with CAS and refuses a concurrent writer without losing settings',async()=>{
  const f=fixture(),empty=await f.api.read(scope);assert.equal(empty.revision,'0');assert.deepEqual(empty.items,[])
  const first=await f.api.change(scope,{revision:'0',action:add('<img src=x> Authors approved')});assert.match(first.items[0].id,/^[a-f0-9]{32}$/);assert.equal(first.items[0].status,'todo')
  await assert.rejects(f.api.change(scope,{revision:'0',action:settings()}),error=>error.status===409)
  const next=await f.api.change(scope,{revision:first.revision,action:settings()});assert.equal(next.settings.deadline.due,'2028-02-29T23:59');assert.equal(next.items.length,1)
  const attempts=await Promise.allSettled([f.api.change(scope,{revision:next.revision,action:add('One')}),f.api.change(scope,{revision:next.revision,action:add('Two')})]);assert.equal(attempts.filter(result=>result.status==='fulfilled').length,1);assert.equal((await f.api.read(scope)).items.length,2)
})
test('only explicit confirmation stamps current native source; unrelated saves preserve and edits clear sign-off',async()=>{
  const f=fixture();let report=await f.api.change(scope,{revision:'0',action:add('Manuscript approved')}),id=report.items[0].id
  report=await f.api.change(scope,{revision:report.revision,action:{type:'update',id,title:'Manuscript approved',file:doc,owner:'A. Writer',source:'https://example.org/cfp',status:'review'}})
  assert.equal(report.items[0].confirmedRevision,undefined)
  report=await f.api.change(scope,{revision:report.revision,action:{type:'confirm',id}});const stamp=report.items[0].confirmedRevision
  assert.equal(stamp,report.fileStats[doc].revision);assert.equal(report.items[0].status,'confirmed')
  f.setSource({...source(),revision:'source-2',documents:[{...source().documents[0],version:2,text:'Changed manuscript'}]})
  report=await f.api.change(scope,{revision:report.revision,action:settings()});assert.equal(report.items[0].confirmedRevision,stamp);assert.notEqual(report.fileStats[doc].revision,stamp)
  report=await f.api.change(scope,{revision:report.revision,action:{type:'confirm',id}});assert.notEqual(report.items[0].confirmedRevision,stamp)
  report=await f.api.change(scope,{revision:report.revision,action:{type:'update',id,title:'Edited requirement',file:doc,owner:'A',source:'Plain requirement note',status:'todo'}});assert.equal(report.items[0].confirmedRevision,undefined)
})
test('source missing versus limited coverage never confirms an unread linked file or confuses a recreated path',async()=>{
  const f=fixture();let report=await f.api.change(scope,{revision:'0',action:add('Check source')}),id=report.items[0].id
  report=await f.api.change(scope,{revision:report.revision,action:{type:'update',id,title:'Check source',file:doc,status:'review'}})
  f.setSource({revision:'empty',documents:[],limited:['Only first80 sources']});report=await f.api.read(scope);assert.equal(report.fileStats[doc],undefined)
  await assert.rejects(f.api.change(scope,{revision:report.revision,action:{type:'confirm',id}}),error=>error.status===409)
  f.setSource({revision:'gone',documents:[{...source().documents[0],id:'d'.repeat(24)}],limited:[]});report=await f.api.read(scope);assert.equal(report.fileStats[doc].exists,false)
  await assert.rejects(f.api.change(scope,{revision:report.revision,action:{type:'confirm',id}}),error=>error.status===409)
})
test('native read/write permissions are checked before data access and again before a write',async()=>{
  const f=fixture();f.permission({read:false,write:false});await assert.rejects(f.api.read(scope),error=>error.status===403);assert.equal(f.counters().reads,0)
  f.permission({write:false});await f.api.read(scope);await assert.rejects(f.api.change(scope,{revision:'0',action:add('No')}),error=>error.status===403);assert.equal(f.counters().writes,0)
  let checks=0;const guarded=createChecklistStore({collection:{findOne:async()=>null,insertOne:async()=>assert.fail('revoked permission wrote'),replaceOne:async()=>assert.fail()},readSources:async()=>source(),authorize:async()=>++checks===1});await assert.rejects(guarded.change(scope,{revision:'0',action:add('Revoked')}),error=>error.status===403)
})
test('payload limits, invalid dates/URLs, client confirmation fields and unknown writes fail without retry',async()=>{
  const f=fixture()
  for(const action of[settings({wordBudget:-1}),settings({pageBudget:1.5}),settings({deadline:{venue:'Example',kind:'paper',due:'2027-02-29T23:59'}}),settings({deadline:{venue:'Example',kind:'paper',due:'2028-02-29T24:00'}}),{...add('Claim'),id:'caller',status:'confirmed'},add('x'.repeat(161))])await assert.rejects(f.api.change(scope,{revision:'0',action}),error=>error.status===400)
  let report=await f.api.change(scope,{revision:'0',action:add('Material')}),id=report.items[0].id
  for(const source of['javascript:alert(1)','https://user:password@example.org'])await assert.rejects(f.api.change(scope,{revision:report.revision,action:{type:'update',id,title:'Material',source,status:'todo'}}),error=>error.status===400)
  f.unknown();await assert.rejects(f.api.change(scope,{revision:report.revision,action:add('Once')}),error=>error.status===502&&/Refresh/.test(error.message));assert.equal(f.row().items.filter(item=>item.title==='Once').length,1);assert.equal(f.counters().writes,2)
})
test('HTTP handlers scope to the logged-in account/project, bound bodies and avoid exposing internal errors',async()=>{
  const{createChecklistHandlers}=await import('../module/checklist/handlers.mjs');const f=fixture()
  const handlers=createChecklistHandlers({store:async()=>f.api,userId:()=>user}),response=()=>({code:200,headers:{},set(key,value){this.headers[key]=value},status(code){this.code=code;return this},json(body){this.body=body}})
  let res=response();await handlers.read({params:{Project_id:project}},res);assert.equal(res.code,200);assert.equal(res.headers['Cache-Control'],'private, no-store')
  res=response();await handlers.read({params:{Project_id:'invalid'}},res);assert.equal(res.code,400)
  res=response();await handlers.change({params:{Project_id:project},body:{action:{title:'x'.repeat(9000)}}},res);assert.equal(res.code,413)
  const unavailable=createChecklistHandlers({store:async()=>{throw Error('database secret')},userId:()=>user});res=response();await unavailable.read({params:{Project_id:project}},res);assert.equal(res.code,502);assert.doesNotMatch(JSON.stringify(res.body),/database secret/)
})
test('pinned original deadline/item logic and recorded host adaptations are reproduced exactly',async()=>{
  const fs=await import('node:fs/promises'),{createHash}=await import('node:crypto'),{stripTypeScriptTypes}=await import('node:module'),root=new URL('../module/checklist/lattice/',import.meta.url),manifest=JSON.parse(await fs.readFile(new URL('upstream.json',root),'utf8'))
  assert.equal(manifest.commit,'c8c19080c177c28439e1dc810c6e5201ad2fb431')
  for(const[name,record]of Object.entries(manifest.files)){
    const original=await fs.readFile(new URL('upstream-'+name.replace('.mjs','.ts'),root),'utf8'),runtime=await fs.readFile(new URL(name,root),'utf8');assert.equal(createHash('sha256').update(original).digest('hex'),record.sourceSha256)
    let adapted=original;for(const[kind,a,b]of record.adaptations)adapted=kind==='truncateAt'?adapted.slice(0,a):kind==='replaceAll'?adapted.replaceAll(a,b):adapted.replace(a,b)
    assert.equal(runtime,stripTypeScriptTypes(adapted).replace(/[ \t]+$/gm,'').trimEnd()+'\n');assert.equal(createHash('sha256').update(runtime).digest('hex'),record.sha256)
  }
  const{deadlineInstant,deadlineUrgency,durationParts}=await import('../module/checklist/lattice/deadline-time.mjs'),{itemCondition,itemPasses}=await import('../module/checklist/lattice/submission-item-state.mjs')
  assert.equal(deadlineInstant('2028-02-29T23:59'),Date.parse('2028-03-01T11:59Z'));assert.equal(deadlineInstant('2027-02-29T23:59'),null);assert.equal(deadlineUrgency(3600000),'urgent');assert.deepEqual(durationParts(90060000),{days:1,hours:1,minutes:0})
  const item={file:doc,status:'confirmed',confirmedRevision:'old'};assert.equal(itemCondition(item,undefined),'pending');assert.equal(itemCondition(item,{exists:false}),'missing');assert.equal(itemCondition(item,{exists:true,revision:'new'}),'changed');assert.equal(itemPasses('pending'),null)
})
test('a requirement note can start with a colon label while executable URLs remain refused',async()=>{
  const f=fixture();let report=await f.api.change(scope,{revision:'0',action:add('Policy')}),id=report.items[0].id
  report=await f.api.change(scope,{revision:report.revision,action:{type:'update',id,title:'Policy',source:'Policy: every coauthor reviews the draft',status:'todo'}})
  assert.equal(report.items[0].source,'Policy: every coauthor reviews the draft')
})
test('editable Markdown sign-offs use native source revisions and become outdated after note edits',async()=>{
  const f=fixture();f.setSource({...source(),documents:[{...source().documents[0],path:'notes.md',text:'A note to review'}]})
  let report=await f.api.change(scope,{revision:'0',action:add('Note reviewed')}),id=report.items[0].id
  report=await f.api.change(scope,{revision:report.revision,action:{type:'update',id,title:'Note reviewed',file:doc,status:'review'}})
  report=await f.api.change(scope,{revision:report.revision,action:{type:'confirm',id}});const confirmed=report.items[0].confirmedRevision;assert.equal(confirmed,report.fileStats[doc].revision)
  f.setSource({...source(),documents:[{...source().documents[0],path:'notes.md',text:'An edited note',version:2}]});report=await f.api.read(scope);assert.equal(report.items[0].confirmedRevision,confirmed);assert.notEqual(report.fileStats[doc].revision,confirmed)
})
test('legacy checklist rows load; the first edit upgrades schema so an old server cannot misconfirm unresolved template links',async()=>{
  let row={_id:project,schema:1,revision:'a'.repeat(32),settings:{wordBudget:null,pageBudget:null,deadline:null},items:[]}
  const api=createChecklistStore({collection:{findOne:async()=>structuredClone(row),replaceOne:async(_filter,next)=>{row=structuredClone(next);return{matchedCount:1}}},authorize:async()=>true,readSources:async()=>source()})
  assert.equal((await api.read(scope)).revision,row.revision)
  const next=await api.change(scope,{revision:row.revision,action:{type:'template',items:[{title:'Appendix',file:'missing.tex'}]}});assert.equal(row.schema,2);assert.equal((await api.read(scope)).items[0].requiredPath,'missing.tex');assert.equal(next.items[0].status,'todo')
})
