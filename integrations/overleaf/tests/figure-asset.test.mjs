import test from 'node:test'
import assert from 'node:assert/strict'
import {webcrypto,createHash} from 'node:crypto'
import {loadFigureAsset,nativeFigureUrl} from '../module/frontend/figure-asset.mjs'
process.env.LITRALIB_WRITING_BASE_PATH='/writer/'
const bytes=Uint8Array.from([137,80,78,71,13,10,26,10,...Array(16).fill(0)]),hash=data=>createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex'),asset={id:'c'.repeat(24),path:'plot.png',hash:hash(bytes),kind:'file'},projectId='a'.repeat(24)
const options={projectId,asset,signal:new AbortController().signal,current:()=>true,crypto:webcrypto}
test('figure transport uses the native authorized mounted route and verifies history Git blob identity',async()=>{
  const blob=await loadFigureAsset({...options,fetch:async(url,request)=>{assert.equal(url,'/writer/Project/'+projectId+'/file/'+asset.id+'?figure='+asset.hash);assert.equal(request.cache,'no-store');assert.equal(request.credentials,'same-origin');assert.equal(request.redirect,'error');return new Response(bytes)}})
  assert.equal(blob.type,'image/png');assert.deepEqual(new Uint8Array(await blob.arrayBuffer()),bytes)
  assert.equal(nativeFigureUrl(projectId,{...asset,kind:'doc'}),'/writer/Project/'+projectId+'/doc/'+asset.id+'/download')
})
test('replaced bytes, login/error replies, invalid identity and mismatched formats refuse previews',async()=>{
  await assert.rejects(loadFigureAsset({...options,fetch:async()=>new Response(new Uint8Array([1,2,3]))}),/changed/)
  await assert.rejects(loadFigureAsset({...options,fetch:async()=>new Response('',{status:403})}),/access|unavailable/)
  await assert.rejects(loadFigureAsset({...options,asset:{...asset,hash:null},fetch:()=>assert.fail()}),/version/)
  await assert.rejects(loadFigureAsset({...options,asset:{...asset,path:'plot.jpg'},fetch:async()=>new Response(bytes)}),/format/)
  await assert.rejects(loadFigureAsset({...options,asset:{...asset,path:'vector.svg'},fetch:()=>assert.fail()}),/PNG/)
})
test('declared and streaming limits cancel reads and a closed or changed account never yields an image',async()=>{
  await assert.rejects(loadFigureAsset({...options,fetch:async()=>new Response(bytes,{headers:{'Content-Length':String(8*1024*1024+1)}})}),/8 MiB/)
  let canceled=false;const body=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(8*1024*1024+1))},cancel(){canceled=true}})
  await assert.rejects(loadFigureAsset({...options,fetch:async()=>new Response(body)}),/8 MiB/);assert.equal(canceled,true)
  await assert.rejects(loadFigureAsset({...options,current:()=>false,fetch:()=>assert.fail()}),/changed/)
  const stop=new AbortController();stop.abort();await assert.rejects(loadFigureAsset({...options,signal:stop.signal,fetch:()=>assert.fail()}),/abort/i)
})
