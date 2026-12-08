import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {watchSsoSocket,isSsoSocketCurrent} from '../module/sso/socket.mjs'
const userId='a'.repeat(24),issuer='https://library.test',authority='http://127.0.0.1:3210'
const session=()=>({passport:{user:{_id:userId}},nativeLibrarySso:{issuer,authority,userId,accountId:'admin',role:'admin',admin:true,verifiedAt:100}})
function socket(){const s=new EventEmitter();s.connected=true;s.disconnect=()=>{s.connected=false;s.emit('disconnect')};return s}
test('native realtime rejects unlinked/expired sockets and disconnects on role or session change',async()=>{
  let now=100,current=session(),role='admin',invalidated=0;const s=socket(),client={status:async()=>({admin:{allowed:true,role,admin:role==='admin',displayName:'Name'}})}
  const watch=await watchSsoSocket(s,current,{client,issuer,authority,ttlMs:1000,now:()=>now,readSession:async()=>current,invalidate:async()=>invalidated++,schedule:false})
  assert.ok(watch);assert.equal(isSsoSocketCurrent(s,{enabled:true,now:()=>now}),true)
  now=1200;assert.equal(isSsoSocketCurrent(s,{enabled:true,now:()=>now}),false)
  role='editor';await watch.refresh();assert.equal(s.connected,false);assert.equal(invalidated,1)
  const unlinked=socket();assert.equal(await watchSsoSocket(unlinked,{}, {client,issuer,authority,ttlMs:1000,readSession:async()=>({}),schedule:false}),null)
})
test('realtime renewed library status cannot revive a logged-out native session or changed backend',async()=>{
  for(const change of ['logout','backend']){let current=session();const s=socket(),watch=await watchSsoSocket(s,current,{client:{status:async()=>({admin:{allowed:true,role:'admin',admin:true,displayName:'Name'}})},issuer,authority,ttlMs:1000,readSession:async()=>current,schedule:false});assert.ok(watch);if(change==='logout')current=null;else current.nativeLibrarySso.authority='http://127.0.0.1:18417';await watch.refresh();assert.equal(s.connected,false)}
})
test('an open editor disconnects when the account signs out of LitraLib (session version moves)',async()=>{
  let version=2;const current={...session(),nativeLibrarySso:{...session().nativeLibrarySso,session:2}},s=socket()
  const watch=await watchSsoSocket(s,current,{client:{status:async()=>({admin:{allowed:true,role:'admin',admin:true,displayName:'Name',session:version}})},issuer,authority,ttlMs:1000,readSession:async()=>current,schedule:false})
  assert.ok(watch);await watch.refresh();assert.equal(s.connected,true)
  version=3;await watch.refresh();assert.equal(s.connected,false)
})
