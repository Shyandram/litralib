// Pinned native RedisLocker and Redis server; disposable loopback fixture only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createProjectLease } from '../project-transaction/lease.mjs'
const here=createRequire(import.meta.url),upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url),tools=new URL('../../../../writing-native-runtime/',import.meta.url)
here(new URL('.pnp.cjs',upstream).pathname).setup()
await import(new URL('.pnp.register.mjs',upstream))
const native=createRequire(new URL('services/document-updater/package.json',upstream)),Redis=native('@overleaf/redis-wrapper'),RedisLocker=native('@overleaf/redis-wrapper/RedisLocker')
const project='a'.repeat(24),namespace='writer-lease-test:'+randomUUID(),key=()=>namespace+':{'+project+'}'
let client,child,root,locker
async function until(check){const end=Date.now()+3000;while(!await check()){if(Date.now()>end)throw Error('Redis fixture did not start');await delay(20)}}
test.before(async()=>{
  root=await fs.mkdtemp(path.join(os.tmpdir(),'writer-lease-redis-'))
  const reservation=net.createServer();await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve))
  child=spawn(new URL('system/usr/bin/redis-server',tools).pathname,['--bind','127.0.0.1','--port',String(port),'--dir',root,'--save','','--appendonly','no'],{detached:true,stdio:'ignore',env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',LD_LIBRARY_PATH:new URL('system/usr/lib/x86_64-linux-gnu',tools).pathname}})
  child.on('error',()=>{})
  client=Redis.createClient({host:'127.0.0.1',port,enableOfflineQueue:false,maxRetriesPerRequest:0,commandTimeout:1000});client.on('error',()=>{})
  await until(async()=>{try{return await client.ping()==='PONG'}catch{return false}})
  locker=new RedisLocker({rclient:client,getKey:key,wrapTimeoutError:error=>error,metricsPrefix:'litralib-test',lockTTLSeconds:30})
})
test.beforeEach(()=>client.del(key()))
test.after(async()=>{await client?.quit();if(child?.pid&&child.exitCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));process.kill(-child.pid,'SIGTERM');await exited}if(root)await fs.rm(root,{recursive:true,force:true})})
test('native project locking excludes a second worker and strict renewal preserves ownership',async()=>{
  const run=createProjectLease({locker,redis:client})
  await run(project,async lease=>{await lease.verify();assert.equal(await locker.promises.tryLock(project),null);assert.ok(await client.ttl(key())>=20)})
  assert.equal(await client.get(key()),null)
})
test('a replaced lease cannot authorize a write, renew or delete the new owner lock',async()=>{
  const run=createProjectLease({locker,redis:client})
  await assert.rejects(run(project,async lease=>{await client.set(key(),'another-owner','EX',30);await lease.verify()}),error=>error.status===409)
  assert.equal(await client.get(key()),'another-owner')
})
test('a critical deadline aborts work before a later commit and releases its exact lock',async()=>{
  const run=createProjectLease({locker,redis:client,criticalMs:25})
  await assert.rejects(run(project,async lease=>{await delay(40);await lease.verify();assert.fail('Expired lease reached commit')}),error=>error.status===409)
  assert.equal(await client.get(key()),null)
})
test('operation receipts are bounded, fenced and compare-and-set without exposing another operation',async()=>{
  const operationId=randomUUID(),run=createProjectLease({locker,redis:client})
  await run(project,async lease=>{
    assert.equal(await lease.readReceipt(operationId),null)
    const prepared=JSON.stringify({phase:'prepared',requestDigest:'b'.repeat(64)})
    await lease.writeReceipt(operationId,prepared,null)
    assert.equal(await lease.readReceipt(operationId),prepared)
    await assert.rejects(lease.writeReceipt(operationId,'{}',null),error=>error.status===409)
    const writing=JSON.stringify({phase:'writing',requestDigest:'b'.repeat(64)})
    await lease.writeReceipt(operationId,writing,prepared)
    assert.equal(await lease.readReceipt(operationId),writing)
    await assert.rejects(lease.writeReceipt(operationId,'x'.repeat(4097),writing),error=>error.status===413)
    assert.equal(await lease.readReceipt(randomUUID()),null)
  })
})
test('an expired callback cannot report success even if it forgot its final explicit lease check',async()=>{
  const run=createProjectLease({locker,redis:client,criticalMs:25})
  await assert.rejects(run(project,async()=>{await delay(40);return'false success'}),error=>error.status===409)
})
test('native operation evidence selects one exact bounded version and strips manuscript payloads',async()=>{
  const {createOperationReader}=await import('../project-transaction/operation-reader.mjs'),docId='b'.repeat(24)
  const keys={docVersion:()=>namespace+':version:{'+docId+'}',docOps:()=>namespace+':ops:{'+docId+'}'}
  const read=createOperationReader({redis:client,keys}),operationId=randomUUID()
  const op={doc:docId,v:7,op:[{p:0,i:'PRIVATE MANUSCRIPT'}],meta:{user_id:project,type:'external',origin:{kind:'litralib-audit',historyClientId:operationId}}}
  await client.set(keys.docVersion(),8);await client.rpush(keys.docOps(),JSON.stringify(op))
  assert.equal((await read(project,docId,7)).meta.origin.historyClientId,operationId)
  assert.doesNotMatch(JSON.stringify(await read(project,docId,7)),/PRIVATE MANUSCRIPT/)
  assert.equal(await read(project,docId,6),null);assert.equal(await read(project,docId,8),null)
  await client.lset(keys.docOps(),0,'x'.repeat(2*512*1024+65537))
  await assert.rejects(read(project,docId,7),/evidence is unavailable/)
})
test('figure and audit receipts use separate keys under the same native project lock',async()=>{
  const operationId=randomUUID(),figure=createProjectLease({locker,redis:client,receiptNamespace:'figure'}),audit=createProjectLease({locker,redis:client})
  await figure(project,async lease=>{assert.equal(await lease.readReceipt(operationId),null);await lease.writeReceipt(operationId,'figure proof',null)})
  await audit(project,async lease=>{assert.equal(await lease.readReceipt(operationId),null);await lease.writeReceipt(operationId,'audit proof',null)})
  await figure(project,async lease=>assert.equal(await lease.readReceipt(operationId),'figure proof'))
  await audit(project,async lease=>assert.equal(await lease.readReceipt(operationId),'audit proof'))
})
