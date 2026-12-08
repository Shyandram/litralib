import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, chmod, writeFile, readFile, stat, symlink, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const moduleUrl=new URL('../module/audit/host-arxiv-gate.mjs',import.meta.url)
const {createHostArxivGate}=await import(moduleUrl.href)
const createGate=directory=>createHostArxivGate({directory})
async function directory(t){const path=await mkdtemp(join(tmpdir(),'writer-arxiv-gate-'));t.after(()=>rm(path,{recursive:true,force:true}));return path}
const workerSource=`
  import { createHostArxivGate } from ${JSON.stringify(moduleUrl.href)};
  const [,directory,mode]=process.argv;
  const release=new Promise(resolve=>process.once('message',resolve));
  process.send({type:'ready'});
  try{
    await createHostArxivGate({directory}).run(async({signal})=>{
      process.send({type:'start',at:Date.now()});
      if(mode==='hold')await release;
      signal.throwIfAborted();
      process.send({type:'finish',at:Date.now()});
    });
    process.send({type:'done'});
  }catch(error){process.send({type:'error',code:error.code||error.name})}
  process.disconnect();
`
function worker(t,path,mode){
  const child=spawn(process.execPath,['--input-type=module','-e',workerSource,path,mode],{stdio:['ignore','ignore','pipe','ipc']})
  const events=[],listeners=[];let stderr=''
  const exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})))
  child.stderr.on('data',chunk=>stderr+=chunk)
  child.on('message',event=>{events.push(event);for(const listener of [...listeners])listener(event)})
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await exited;assert.equal(stderr,'')})
  return {child,events,exited,wait(type){const found=events.find(event=>event.type===type);if(found)return Promise.resolve(found);return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{listeners.splice(listeners.indexOf(listener),1);reject(Error('Worker did not reach '+type+': '+JSON.stringify(events)))},14000)
    const listener=event=>{if(event.type===type||event.type==='error'){clearTimeout(timer);listeners.splice(listeners.indexOf(listener),1);event.type==='error'?reject(Error(event.code)):resolve(event)}}
    listeners.push(listener)
  })}}
}

test('unsafe or unconfigured gates refuse the operation without repairing existing paths',async t=>{
  let calls=0
  const operation=()=>calls++
  await assert.rejects(createGate('').run(operation),error=>error.code==='unavailable')
  const path=await directory(t)
  await chmod(path,0o755)
  await assert.rejects(createGate(path).run(operation),error=>error.code==='unavailable')
  assert.equal((await stat(path)).mode&0o777,0o755)
  await chmod(path,0o700)
  await symlink(path,path+'-link');t.after(()=>rm(path+'-link',{force:true}))
  await assert.rejects(createGate(path+'-link').run(operation),error=>error.code==='unavailable')
  const target=join(path,'untouched');await writeFile(target,'private',{mode:0o600})
  await symlink(target,join(path,'arxiv.lock'))
  await assert.rejects(createGate(path).run(operation),error=>error.code==='unavailable')
  assert.equal(await readFile(target,'utf8'),'private')
  await rm(join(path,'arxiv.lock'))
  await writeFile(join(path,'arxiv.last'),'not a timestamp\n',{mode:0o600})
  await assert.rejects(createGate(path).run(operation),error=>error.code==='unavailable')
  await chmod(join(path,'arxiv.last'),0o644)
  await assert.rejects(createGate(path).run(operation),error=>error.code==='unavailable')
  assert.equal(calls,0)
})

test('independent processes share spacing; canceled waiters and killed holders cannot bypass it', {timeout:22000},async t=>{
  const path=await directory(t),first=worker(t,path,'hold'),startedAt=Date.now()
  await first.wait('ready');const firstStart=await first.wait('start')
  assert.ok(firstStart.at-startedAt>=2900,'first use must include the crash-safe acquisition delay')
  const lockBefore=await stat(join(path,'arxiv.lock'))
  const canceled=new AbortController();let entered=false
  const waiting=createGate(path).run(()=>{entered=true},{signal:canceled.signal})
  setTimeout(()=>canceled.abort(),100)
  await assert.rejects(waiting,error=>error.name==='AbortError');assert.equal(entered,false)
  const second=worker(t,path,'hold');await second.wait('ready')
  await delay(120);assert.equal(second.events.some(event=>event.type==='start'),false)
  first.child.send('release')
  const firstFinish=await first.wait('finish');await first.wait('done');assert.equal((await first.exited).code,0)
  const secondStart=await second.wait('start')
  assert.ok(secondStart.at-firstFinish.at>=3000,'the next HTTP operation waits three seconds after completion')
  const third=worker(t,path,'quick');await third.wait('ready')
  const killedAt=Date.now();second.child.kill('SIGKILL');assert.equal((await second.exited).signal,'SIGKILL')
  const thirdStart=await third.wait('start')
  assert.ok(thirdStart.at-killedAt>=2900,'a stale timestamp after a crash cannot permit an immediate request')
  const thirdFinish=await third.wait('finish');await third.wait('done');assert.equal((await third.exited).code,0)
  assert.ok(Number((await readFile(join(path,'arxiv.last'),'utf8')).trim())>=thirdFinish.at)
  const lockAfter=await stat(join(path,'arxiv.lock'))
  assert.equal(lockAfter.ino,lockBefore.ino);assert.equal(lockAfter.mode&0o777,0o600)
  assert.equal((await stat(join(path,'arxiv.last'))).mode&0o777,0o600)
  assert.deepEqual((await readdir(path)).sort(),['arxiv.last','arxiv.lock'])
})

test('deadline during acquisition delay prevents the operation and releases its helper',async t=>{
  const path=await directory(t);let entered=false
  await assert.rejects(createGate(path).run(()=>{entered=true},{deadlineMs:80}),error=>error.code==='timeout')
  assert.equal(entered,false)
  const probe=spawn('/usr/bin/flock',['-n',join(path,'arxiv.lock'),'/bin/true'])
  assert.equal(await new Promise(resolve=>probe.once('exit',resolve)),0)
})

test('active cancellation settles before release; a lost helper cannot return success', {timeout:12000},async t=>{
  for(const cause of ['caller','helper']){
    const controller=new AbortController()
    const path=await directory(t);let settledAt=0,lockWhileSettling
    const pending=createGate(path).run(async({signal})=>{
      const pids=(await readFile('/proc/self/task/'+process.pid+'/children','utf8')).trim().split(/\s+/).filter(Boolean)
      let helperPid
      for(const pid of pids){
        const args=(await readFile('/proc/'+pid+'/cmdline','utf8')).split('\0')
        if(args[0]==='/usr/bin/flock'&&args.includes(join(path,'arxiv.lock')))helperPid=Number(pid)
      }
      assert.ok(helperPid,'only the exact owned lock helper is interrupted')
      const aborted=new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
      if(cause==='helper')process.kill(helperPid,'SIGKILL');else controller.abort()
      await aborted
      await delay(100)
      const probe=spawn('/usr/bin/flock',['-n',join(path,'arxiv.lock'),'/bin/true'])
      lockWhileSettling=await new Promise(resolve=>probe.once('exit',resolve))
      settledAt=Date.now()
      return 'must never return success'
    },{signal:controller.signal})
    await assert.rejects(pending,error=>cause==='helper'?error.code==='unavailable':error.name==='AbortError')
    if(cause==='caller')assert.equal(lockWhileSettling,1,'intentional release waits for the canceled request to settle')
    assert.ok(settledAt>0)
    assert.ok(Number((await readFile(join(path,'arxiv.last'),'utf8')).trim())>=settledAt)
    const probe=spawn('/usr/bin/flock',['-n',join(path,'arxiv.lock'),'/bin/true'])
    assert.equal(await new Promise(resolve=>probe.once('exit',resolve)),0)
  }
})
