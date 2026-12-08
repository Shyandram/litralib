// Real pinned Redis, XML parser and host flock; deterministic metadata, no public requests.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import net from 'node:net'
import {setTimeout as delay} from 'node:timers/promises'
import {createCrossrefQueue} from '../module/audit/crossref-queue.mjs'
import {createHostArxivGate} from '../module/audit/host-arxiv-gate.mjs'
import {createArxivClient} from '../module/audit/arxiv-client.mjs'
import {createCrossrefClient} from '../module/audit/provider-client.mjs'
import {createAuditEngine} from '../module/audit/engine.mjs'
import {atom} from './arxiv-fixtures.mjs'
const upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url),runtime=new URL('../../../../writing-native-runtime/',import.meta.url),here=createRequire(import.meta.url)
here(new URL('.pnp.cjs',upstream).pathname).setup()
const native=createRequire(new URL('services/web/package.json',upstream)),{Parser}=native('xml2js')
test('native arXiv pipeline owns a long enough Redis lease and shared host gate before separate Crossref verification',{timeout:15000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'writer-arxiv-native-')),gatePath=join(root,'gate');await mkdir(gatePath,{mode:0o700})
  let redis,child,exited
  t.after(async()=>{redis?.disconnect();if(child&&child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');await exited;await rm(root,{recursive:true,force:true})})
  const reserve=net.createServer();await new Promise(resolve=>reserve.listen(0,'127.0.0.1',resolve));const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve))
  child=spawn(new URL('system/usr/bin/redis-server',runtime).pathname,['--bind','127.0.0.1','--port',String(port),'--save','','--appendonly','no','--dir',root,'--logfile',join(root,'redis.log')],{stdio:'ignore',env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',LD_LIBRARY_PATH:new URL('system/usr/lib/x86_64-linux-gnu',runtime).pathname}})
  exited=new Promise(resolve=>child.once('exit',resolve))
  redis=native('@overleaf/redis-wrapper').createClient({host:'127.0.0.1',port,lazyConnect:true,enableOfflineQueue:false,maxRetriesPerRequest:0,commandTimeout:1000,connectTimeout:500});redis.on('error',()=>{})
  const end=Date.now()+5000
  while(true){try{await redis.connect();await redis.ping();break}catch(error){if(child.exitCode!==null||Date.now()>end)throw error;await delay(30)}}
  const arxivQueue=createCrossrefQueue({redis,namespace:'litralib:audit:{arxiv}',leaseMs:60000}),crossrefQueue=createCrossrefQueue({redis})
  const calls=[],started=Date.now();let remainingLease
  const arxiv=createArxivClient({queue:arxivQueue,gate:createHostArxivGate({directory:gatePath}),Parser,fetcher:async(url)=>{
    calls.push(String(url));assert.ok(Date.now()-started>=3000)
    remainingLease=Number(await redis.hget(arxivQueue.keys[0],'activeUntil'))-Date.now()
    return new Response(atom(),{headers:{'Content-Type':'application/atom+xml'}})
  }})
  const work={DOI:'10.1234/published',type:'journal-article',title:['A Study'],author:[{given:'Alice',family:'Smith'},{given:'Bob',family:'Jones'}],published:{'date-parts':[[2025]]},'container-title':['Verified Journal']}
  const crossref=createCrossrefClient({queue:crossrefQueue,fetcher:async(url)=>{calls.push(String(url));return new Response(JSON.stringify({message:String(url).includes('/works/')?work:{items:[],'total-results':0}}),{headers:{'Content-Type':'application/json'}})}})
  const source='@misc{key,title={A Study},author={Alice Smith and Bob Jones},year={2024},eprint={2401.12345v2},archiveprefix={arXiv},note={PRIVATE KEEP}}'
  const result=await createAuditEngine({arxiv,crossref}).check(source)
  assert.equal(result.status,'update',JSON.stringify({reason:result.reason,sources:result.sources}));assert.match(result.after,/Verified Journal/);assert.match(result.after,/PRIVATE KEEP/)
  assert.ok(remainingLease>50000,'arXiv gate wait must not outlive the distributed active lease');assert.equal(calls.length,3);assert.ok(calls[0].includes('id_list=2401.12345v2'));assert.ok(calls[1].endsWith('/works/10.1234%2Fpublished'));assert.ok(calls[2].includes('updates%3A10.1234%2Fpublished'))
  assert.ok(calls.every(url=>!url.includes('PRIVATE')))
  assert.match(await readFile(join(gatePath,'arxiv.last'),'utf8'),/^\d+\n$/)
  for(const queue of [arxivQueue,crossrefQueue]){assert.equal(await redis.zcard(queue.keys[1]),0);assert.equal(await redis.hget(queue.keys[0],'activeToken'),null)}
})
