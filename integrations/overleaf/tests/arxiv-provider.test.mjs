import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'
import {createArxivClient} from '../module/audit/arxiv-client.mjs'
import {atom} from './arxiv-fixtures.mjs'
const here=createRequire(import.meta.url),upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url)
here(new URL('.pnp.cjs',upstream).pathname).setup()
const {Parser}=createRequire(new URL('services/web/package.json',upstream))('xml2js')
const queue={run:async(operation,{signal})=>operation({signal,cooldown(){}})}
const gate={configured:true,run:async(operation,{signal})=>operation({signal})}
const xml=(body=atom(),options={})=>new Response(body,{headers:{'Content-Type':'application/atom+xml'},...options})
const client=options=>createArxivClient({queue,gate,Parser,...options})
test('arXiv transport uses the shared gate and exact fixed lookup, with its HTTP budget starting after admission',async()=>{
  let admitted=false,seen
  const provider=client({requestMs:10,gate:{configured:true,async run(operation,{signal}){await delay(30,undefined,{signal});admitted=true;return operation({signal})}},fetcher:async(url,options)=>{assert.equal(admitted,true);seen=[url,options];return xml()}})
  const record=await provider.record('arXiv:2401.12345v2')
  assert.equal(record.arxivId,'2401.12345v2')
  assert.equal(String(seen[0]),'https://export.arxiv.org/api/query?id_list=2401.12345v2&max_results=1')
  assert.equal(seen[1].redirect,'manual');assert.equal(seen[1].credentials,'omit');assert.deepEqual(Object.keys(seen[1].headers).sort(),['Accept','User-Agent'])
  let called=false
  await assert.rejects(client({gate:{configured:false,run:()=>called=true},fetcher:()=>called=true}).record('2401.12345'),error=>error.code==='not_configured');assert.equal(called,false)
  await assert.rejects(provider.record('http://127.0.0.1/private'),error=>error.code==='invalid_identity')
})
test('redirects, malformed XML/content types, oversized streamed bodies and provider failures stay bounded and private',async()=>{
  for(const response of [new Response('',{status:302,headers:{Location:'http://PRIVATE.invalid'}}),new Response('PRIVATE',{headers:{'Content-Type':'text/html'}}),xml('bad XML'),xml('x'.repeat(512*1024+1)),xml(new Uint8Array([255]))])await assert.rejects(client({fetcher:async()=>response}).record('2401.12345'),error=>['redirect','malformed','too_large'].includes(error.code)&&!error.message.includes('PRIVATE'))
  await assert.rejects(client({fetcher:async()=>{throw Error('PRIVATE token at https://private.invalid')}}).record('2401.12345'),error=>error.code==='network'&&!error.message.includes('PRIVATE'))
})
test('missing and rate limited records retain distinct outcomes and cooldown is bounded',async()=>{
  assert.equal(await client({fetcher:async()=>new Response('',{status:404})}).record('2401.12345'),null)
  let cooldown
  await assert.rejects(client({queue:{run:async operation=>operation({cooldown:ms=>cooldown=ms})},fetcher:async()=>new Response('',{status:429,headers:{'Retry-After':'9999'}})}).record('2401.12345'),error=>error.code==='rate_limited')
  assert.equal(cooldown,60000)
})
test('canceled fetch and body reads fully settle before the host gate can release',async()=>{
  let settled=false,released=false
  const provider=client({requestMs:15,gate:{configured:true,async run(operation,options){try{return await operation(options)}finally{released=true;assert.equal(settled,true)}}},fetcher:async(_url,{signal})=>{await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));await delay(20);settled=true;throw signal.reason}})
  await assert.rejects(provider.record('2401.12345'),error=>error.code==='timeout');assert.equal(released,true)
  let canceled=false
  await assert.rejects(client({requestMs:15,fetcher:async()=>xml(new ReadableStream({cancel(){canceled=true}}))}).record('2401.12345'),error=>error.code==='timeout');assert.equal(canceled,true)
  const controller=new AbortController();let calls=0
  const waiting=client({gate:{configured:true,run:async(_operation,{signal})=>delay(1000,undefined,{signal})},fetcher:()=>calls++}).record('2401.12345',{signal:controller.signal})
  controller.abort();await assert.rejects(waiting,error=>error.name==='AbortError');assert.equal(calls,0)
})
