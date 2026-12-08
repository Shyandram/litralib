import test from 'node:test'
import assert from 'node:assert/strict'
import { createCrossrefClient } from '../module/audit/provider-client.mjs'
const queue=()=>({run:async(operation,{signal}={})=>operation({signal,cooldown:()=>{}})})
const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}})
test('fixed lookup URLs share only bounded identity metadata and never send credentials or follow redirects',async()=>{
  const calls=[],client=createCrossrefClient({queue:queue(),fetcher:async(url,options)=>{calls.push([String(url),options]);return json({message:{DOI:'10.1234/x'}})}})
  await client.work('https://doi.org/10.1234/X')
  assert.equal(calls[0][0],'https://api.crossref.org/works/10.1234%2Fx')
  assert.equal(calls[0][1].redirect,'manual');assert.equal(calls[0][1].credentials,'omit')
  assert.deepEqual(Object.keys(calls[0][1].headers).sort(),['Accept','User-Agent'])
  await client.notices('10.1234/x');const notices=new URL(calls[1][0]);assert.equal(notices.searchParams.get('filter'),'updates:10.1234/x');assert.equal(notices.searchParams.get('rows'),'20')
  await client.search({title:'A title',authors:'Example Author'});const search=new URL(calls[2][0]);assert.equal(search.origin,'https://api.crossref.org');assert.equal(search.searchParams.get('query.bibliographic'),'A title')
  await assert.rejects(client.work('http://127.0.0.1/private'),error=>error.code==='invalid_identity')
  await assert.rejects(client.search({title:'x'.repeat(513)}),error=>error.code==='invalid_identity')
})
test('redirects, malformed responses and streaming byte overflow remain structured failures without remote detail',async()=>{
  for(const response of [new Response('',{status:302,headers:{Location:'http://127.0.0.1/SECRET'}}),new Response('<html>PRIVATE</html>',{headers:{'Content-Type':'text/html'}}),new Response('not-json',{headers:{'Content-Type':'application/json'}}),new Response('x'.repeat(512*1024+1),{headers:{'Content-Type':'application/json'}})]){
    const client=createCrossrefClient({queue:queue(),fetcher:async()=>response})
    await assert.rejects(client.work('10.1234/x'),error=>['redirect','malformed','too_large'].includes(error.code)&&!error.message.includes('SECRET')&&!error.message.includes('PRIVATE'))
  }
})
test('missing records and shared rate-limit cooldowns retain distinct outcomes',async()=>{
  const missing=createCrossrefClient({queue:queue(),fetcher:async()=>new Response('',{status:404})})
  assert.equal(await missing.work('10.1234/x'),null)
  let cooldown=0
  const limited=createCrossrefClient({queue:{run:async operation=>operation({cooldown:ms=>cooldown=ms})},fetcher:async()=>new Response('',{status:429,headers:{'Retry-After':'9999'}})})
  await assert.rejects(limited.work('10.1234/x'),error=>error.code==='rate_limited')
  assert.equal(cooldown,60000)
})
test('request deadlines cover a stalled body and caller cancellation stops an active read',async()=>{
  let canceled=false
  const slow=createCrossrefClient({queue:queue(),requestMs:25,fetcher:async()=>new Response(new ReadableStream({cancel(){canceled=true}}),{headers:{'Content-Type':'application/json'}})})
  await assert.rejects(slow.work('10.1234/x'),error=>error.code==='timeout');assert.equal(canceled,true)
  const abort=new AbortController()
  const client=createCrossrefClient({queue:queue(),fetcher:async(_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))})
  const pending=client.work('10.1234/x',{signal:abort.signal});abort.abort()
  await assert.rejects(pending,error=>error.name==='AbortError')
})
test('provider failures cannot leak arbitrary error URLs or secrets into application errors',async()=>{
  const client=createCrossrefClient({queue:queue(),fetcher:async()=>{throw Error('https://SECRET.invalid/?token=PRIVATE')}})
  await assert.rejects(client.work('10.1234/x'),error=>error.code==='network'&&!error.message.includes('SECRET')&&!error.message.includes('PRIVATE'))
})
