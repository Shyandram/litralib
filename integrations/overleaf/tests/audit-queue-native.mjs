// Requires the running synthetic Redis on18332 and pinned native dependencies.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createCrossrefQueue } from '../module/audit/crossref-queue.mjs'
const requireHere=createRequire(import.meta.url),upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url)
requireHere(new URL('.pnp.cjs',upstream).pathname).setup()
const requireNative=createRequire(new URL('services/web/package.json',upstream)),redis=requireNative('@overleaf/redis-wrapper').createClient({host:'127.0.0.1',port:18332,maxRetriesPerRequest:0,enableOfflineQueue:false,commandTimeout:1000,lazyConnect:true})
await redis.connect();await redis.ping()
async function fixture(t){const namespace='litralib:audit-test:{'+randomUUID()+'}',first=createCrossrefQueue({redis,namespace}),second=createCrossrefQueue({redis,namespace});t.after(()=>redis.del(...first.keys));return{first,second}}
async function until(check){const end=Date.now()+1500;while(!(await check())){if(Date.now()>end)throw Error('Expected Redis queue transition did not arrive');await delay(10)}}
test('separate worker queues hold one shared lease and respect minimum start spacing',async t=>{
  const {first,second}=await fixture(t);let release,entered,active=0,max=0,secondStarted=false;const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve),times=[]
  const one=first.run(async()=>{active++;max=Math.max(max,active);times.push(Date.now());entered();await gate;active--})
  await started;const two=second.run(async()=>{secondStarted=true;active++;max=Math.max(max,active);times.push(Date.now());active--})
  await until(async()=>await redis.zcard(first.keys[1])===1);assert.equal(secondStarted,false);release();await Promise.all([one,two])
  assert.equal(max,1);assert.ok(times[1]-times[0]>=900)
})
test('canceled or expired waiters are removed without executing their request',async t=>{
  const {first,second}=await fixture(t);let release,entered,ran=false;const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve)
  const owner=first.run(async()=>{entered();await gate});await started
  const canceled=new AbortController(),pending=second.run(async()=>{ran=true},{signal:canceled.signal})
  await until(async()=>await redis.zcard(first.keys[1])===1);canceled.abort();await assert.rejects(pending,error=>error.name==='AbortError')
  await assert.rejects(second.run(async()=>{ran=true},{deadlineMs:30}),error=>error.code==='timeout')
  await until(async()=>await redis.zcard(first.keys[1])===0);assert.equal(ran,false);release();await owner
})
test('shared admission has16 waiters and rejects overflow without unbounded work',async t=>{
  const {first,second}=await fixture(t);let release,entered;const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve),controller=new AbortController(),errors=[]
  const owner=first.run(async()=>{entered();await gate});await started
  const jobs=Array.from({length:17},()=>second.run(async()=>assert.fail('Canceled waiter ran'),{signal:controller.signal}).catch(error=>{errors.push(error.code||error.name)}))
  await until(()=>errors.includes('queue_busy'));assert.equal(await redis.zcard(first.keys[1]),16)
  controller.abort();await Promise.all(jobs);await until(async()=>await redis.zcard(first.keys[1])===0);release();await owner
})
test('rate-limit cooldown is shared/deadline-aware and lost owners cannot release a new lease',async t=>{
  const {first,second}=await fixture(t)
  await first.run(async lease=>lease.cooldown(999999))
  await assert.rejects(second.run(async()=>assert.fail('Cooldown ignored'),{deadlineMs:50}),error=>error.code==='rate_limited')
  const cooldown=Number(await redis.hget(first.keys[0],'cooldownUntil'));assert.ok(cooldown-Date.now()<=60000&&cooldown>Date.now())
  await redis.del(...first.keys)
  await assert.rejects(first.run(async()=>{await redis.hset(first.keys[0],'activeToken','another-owner')}),error=>error.code==='queue_lost')
  assert.equal(await redis.hget(first.keys[0],'activeToken'),'another-owner')
})
test.after(async()=>{await redis.quit()})
