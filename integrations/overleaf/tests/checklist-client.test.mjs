import test from 'node:test'
import assert from 'node:assert/strict'
import {createChecklistClient} from '../module/frontend/checklist-client.mjs'
process.env.LITRALIB_WRITING_BASE_PATH='/writer/'
const data=()=>({revision:'0',settings:{},items:[],documents:[],fileStats:{},limited:[],sourceRevision:'s'})
const options={projectId:'p',userId:'u',csrf:()=> 'csrf',flush:async()=>{},current:()=>true}
test('checklist client refuses a project/account change and drops an in-flight response after close',async()=>{
  let current=true,resolve;const api=createChecklistClient({...options,current:()=>current,fetch:()=>new Promise(done=>resolve=done)}),pending=api.read();await new Promise(done=>setImmediate(done));api.dispose();resolve({ok:true,json:async()=>data()});await assert.rejects(pending,/changed/);await assert.rejects(api.read(),/changed/)
  const scoped=createChecklistClient({...options,current:()=>current,fetch:async()=>assert.fail()});current=false;await assert.rejects(scoped.read(),/changed/)
})
test('an ambiguous write is never retried and disables further saves until an authoritative refresh',async()=>{
  let calls=0,mode='read';const api=createChecklistClient({...options,fetch:async(_url,request)=>{calls++;if(mode==='unknown')throw Error('connection closed');assert.equal(request.credentials,'same-origin');return{ok:true,json:async()=>data()}}})
  await api.read();mode='unknown';await assert.rejects(api.change({type:'add',title:'Once'}),/Refresh/);assert.equal(api.writable(),false);await assert.rejects(api.change({type:'add',title:'Once'}),/Refresh/);assert.equal(calls,2)
  mode='read';await api.read();assert.equal(api.writable(),true);api.dispose()
})
test('injected checklist transport preserves the configured Writer public mount',async()=>{
  process.env.LITRALIB_WRITING_BASE_PATH='/writer/'
  const api=createChecklistClient({...options,fetch:async url=>{assert.equal(url,'/writer/project/p/litralib/checklist');return{ok:true,json:async()=>data()}}});await api.read();api.dispose()
})
test('an expired login redirect asks for sign-in without parsing the HTML login page',async()=>{
  const api=createChecklistClient({...options,fetch:async()=>({redirected:true,status:200,json:async()=>{throw Error('parsed login HTML')}})})
  await assert.rejects(api.read(),/Sign in to Writer again/);api.dispose()
})
test('a definite validation refusal keeps the current base so the writer can correct their input',async()=>{
  let invalid=false;const api=createChecklistClient({...options,fetch:async()=>invalid?{ok:false,status:400,json:async()=>({error:'Choose a valid deadline.'})}:{ok:true,json:async()=>data()}})
  await api.read();invalid=true;await assert.rejects(api.change({type:'settings'}),/valid deadline/);assert.equal(api.writable(),true);api.dispose()
})
test('word measurement uses the protected mounted POST without renewing an uncertain metadata write',async()=>{
  let mode='read',seen;const measured={root:'main.tex',generation:'a'.repeat(64),words:{text:7,headers:2,captions:0,total:9,source:'texcount'},measuredAt:'2026-11-08T00:00:00.000Z',wordBudget:10,checklistRevision:'0'}
  const api=createChecklistClient({...options,fetch:async(url,request)=>{seen={url,request};if(mode==='write')throw Error('unknown write');return{ok:true,json:async()=>mode==='measure'?measured:data()}}})
  await api.read();mode='write';await assert.rejects(api.change({type:'add',title:'Once'}));mode='measure';assert.deepEqual(await api.measure(),measured);assert.equal(seen.url,'/writer/project/p/litralib/checklist/measure');assert.equal(seen.request.method,'POST');assert.equal(seen.request.headers['X-CSRF-Token'],'csrf');assert.equal(seen.request.body,'{}');assert.equal(api.writable(),false);api.dispose()
})
