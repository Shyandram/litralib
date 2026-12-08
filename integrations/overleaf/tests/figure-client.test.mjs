import test from 'node:test'
import assert from 'node:assert/strict'
import {createFigureClient} from '../module/frontend/figure-client.mjs'
import {acknowledgeAuditUpdate} from '../module/frontend/audit-expected-update.mjs'
process.env.LITRALIB_WRITING_BASE_PATH='/writer/'
const projectId='a'.repeat(24),userId='b'.repeat(24),documentId='c'.repeat(24),planId='d'.repeat(32),origin={kind:'litralib-figure',historyClientId:'00000000-0000-4000-8000-000000000001'}
const data=(phase='preview')=>({revision:1,capabilities:{write:true},plans:[{id:planId,files:[{documentId,state:phase==='preview'?'preview':'applied',...(phase==='applied'?{operation:{phase:'applied',expectedVersion:2,documentVersion:3,nativeOrigin:origin}}:{})}]}]})
const options={projectId,userId,current:()=>true,flush:async()=>{},csrf:()=> 'csrf'}
test('mounted figure requests flush before mutation and acknowledge only the exact initiated signed update',async()=>{
  let posted=false,ack
  const api=createFigureClient({...options,fetch:async(url,request)=>{assert.ok(url.startsWith('/writer/project/'+projectId+'/litralib/figures'));if(request.method==='POST'){posted=true;assert.equal(request.headers['X-CSRF-Token'],'csrf');ack=acknowledgeAuditUpdate(projectId,documentId,{doc:documentId,v:2,meta:{type:'external',user_id:userId,origin}});return Response.json(data('applied'))}return Response.json(data())}})
  await api.read();await api.apply(planId);assert.equal(posted,true);assert.equal(await ack,true)
  assert.equal(await acknowledgeAuditUpdate(projectId,documentId,{doc:documentId,v:2,meta:{type:'external',user_id:userId,origin}}),false);api.dispose()
})
test('uncertain writes require an authoritative refresh; a close or account change drops late private results',async()=>{
  let mode='read',calls=0,current=true
  const api=createFigureClient({...options,current:()=>current,fetch:async()=>{calls++;if(mode==='lost')throw Error('connection lost');return Response.json(data())}})
  await api.read();mode='lost';await assert.rejects(api.preview({selector:{},target:'new.svg'}));assert.equal(api.writable(),false);await assert.rejects(api.apply(planId),/Refresh/);assert.equal(calls,2)
  mode='read';await api.read();assert.equal(api.writable(),true);current=false;await assert.rejects(api.read(),/account changed/);api.dispose()
  let resolve;const late=createFigureClient({...options,fetch:()=>new Promise(done=>resolve=done)}),pending=late.read();late.dispose();resolve(Response.json(data()));await assert.rejects(pending,/changed/)
})
