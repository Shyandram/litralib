import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { isPrivateAddress, pinnedMetadataFetch, scrapePaperUrl } from '../src/link-metadata.mjs';
const resolver = async () => [{address:'93.184.216.34',family:4}];

test('metadata rejects private and mapped IPv6 destinations', async () => {
  for (const address of ['127.0.0.1','::1','::ffff:7f00:1','::ffff:127.0.0.1','fc00::1','fe80::1','192.168.0.1']) {
    assert.equal(isPrivateAddress(address),true,address);
    await assert.rejects(scrapePaperUrl('https://paper.example', {resolver:async()=>[{address,family:address.includes(':')?6:4}]}),{code:'PRIVATE_URL_BLOCKED'});
  }
});

test('metadata sockets use validated DNS addresses while retaining the original TLS hostname', async () => {
  let lookups=0;
  const response=await pinnedMetadataFetch('https://paper.example/page', {resolver:async()=>{lookups++;return resolver();}, requestImpl:(url,options,callback)=>{
    assert.equal(url.hostname,'paper.example'); assert.equal(options.agent,false);
    options.lookup('paper.example',{},(error,address,family)=>{assert.equal(error,null);assert.equal(address,'93.184.216.34');assert.equal(family,4);});
    options.lookup('paper.example',{all:true},(error,addresses)=>{assert.deepEqual(addresses,[{address:'93.184.216.34',family:4}]);});
    const req=new EventEmitter(); req.end=()=>{const res=new PassThrough();res.statusCode=200;res.headers={'content-type':'text/html'};callback(res);res.end('<title>Pinned</title>');};return req;
  }});
  assert.equal(lookups,1); assert.equal(await response.text(),'<title>Pinned</title>');
});

test('a redirect to a private address is blocked and the previous body is cancelled', async () => {
  let cancelled=false;
  await assert.rejects(scrapePaperUrl('https://paper.example', {resolver:async host=>host==='internal.example'?[{address:'127.0.0.1',family:4}]:resolver(),fetcher:async()=>new Response(new ReadableStream({cancel(){cancelled=true;}}),{status:302,headers:{location:'http://internal.example'}})}),{code:'PRIVATE_URL_BLOCKED'});
  assert.equal(cancelled,true);
});

test('a public preflight cannot authorize a later private DNS answer', async () => {
  let lookups=0;
  await assert.rejects(scrapePaperUrl('https://rebinding.example', {resolver:async()=>{
    lookups++;
    return [{address:lookups===1?'93.184.216.34':'127.0.0.1',family:4}];
  }}),{code:'PRIVATE_URL_BLOCKED'});
  assert.equal(lookups,2);
});

test('oversized metadata bodies are cancelled before parsing', async () => {
  let cancelled=false;
  await assert.rejects(scrapePaperUrl('https://paper.example',{resolver,maximumBytes:10,fetcher:async()=>new Response(new ReadableStream({
    start(controller){controller.enqueue(new Uint8Array(11));}, cancel(){cancelled=true;}
  }),{headers:{'content-type':'text/html'}})}),{code:'PAGE_TOO_LARGE'});
  assert.equal(cancelled,true);
});

test('the metadata deadline covers stalled DNS, headers and response bodies', async () => {
  // AbortSignal.timeout is unref'd; keep the test alive while simulating hung transports.
  const keepAlive=setTimeout(()=>{},2000);
  try {
    for (const options of [
      {resolver:()=>new Promise(()=>{})},
      {resolver,fetcher:()=>new Promise(()=>{})},
      {resolver,fetcher:async()=>new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('<title>partial'));}}),{headers:{'content-type':'text/html'}})},
    ]) await assert.rejects(scrapePaperUrl('https://paper.example',{...options,timeoutMs:30}),{code:'LINK_SCRAPE_TIMEOUT'});
  } finally {clearTimeout(keepAlive);}
});
