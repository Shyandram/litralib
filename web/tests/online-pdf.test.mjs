import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {onlinePdfSources,allowedOnlinePdfUrl} from '../public/online-sources.js';
import {attachmentUrl,readerProgressKey} from '../public/reader-state.js';
import {OnlinePdfReader,fetchPublicPdf,pinnedPdfResponse,isPublicPdfAddress,pdfByteRange} from '../src/online-pdf.mjs';
import { downloadAnalysisPdf } from '../src/analysis-pdf.mjs';
import {createPaperlibServer} from '../src/server.mjs';
import {readerTestPdf} from './fixtures/reader-pdf.mjs';
const arxiv='https://arxiv.org/pdf/1706.03762';
const response=(body,headers={},statusCode=200)=>Object.assign(Readable.from([Buffer.from(body)]),{statusCode,headers:{'content-type':'application/pdf',...headers}});

test('Online reader resolves only supported paper providers and validated arXiv identifiers',()=>{
  assert.deepEqual(onlinePdfSources({doi:'10.48550/arXiv.1706.03762'}),[{id:'arxiv',label:'arXiv',url:arxiv}]);
  assert.equal(onlinePdfSources({url:'http://openaccess.thecvf.com/content/CVPR2025/html/Example_paper.html'})[0].url,'https://openaccess.thecvf.com/content/CVPR2025/papers/Example_paper.pdf');
  assert.equal(onlinePdfSources({url:'https://openaccess.thecvf.com/content/ICCV2023/html/Example_paper.html'})[0].url,'https://openaccess.thecvf.com/content/ICCV2023/papers/Example_paper.pdf');
  assert.equal(onlinePdfSources({url:'https://openaccess.thecvf.com/content_ECCV_2018/html/Example_paper.html'})[0].url,'https://openaccess.thecvf.com/content_ECCV_2018/papers/Example_paper.pdf');
  assert.equal(onlinePdfSources({url:'https://www.ecva.net/papers/eccv_2024/papers_ECCV/papers/Example.pdf'})[0].label,'ECVA');
  assert.equal(onlinePdfSources({url:'https://link.springer.com/chapter/10.1007/example'}).length,0);
  assert.equal(onlinePdfSources({url:'https://openreview.net/forum?id=abc123'})[0].url,'https://openreview.net/pdf?id=abc123');
  assert.equal(onlinePdfSources({url:'https://proceedings.mlr.press/v235/example24a.html'})[0].url,'https://proceedings.mlr.press/v235/example24a/example24a.pdf');
  assert.equal(onlinePdfSources({url:'https://aclanthology.org/2024.acl-long.1/'})[0].url,'https://aclanthology.org/2024.acl-long.1.pdf');
  assert.equal(onlinePdfSources({url:'https://example.com/file.pdf'}).length,0);
  assert.equal(onlinePdfSources({doi:'10.1234/unknown'}).length,0);
  assert.equal(onlinePdfSources({arxiv:'1706.03762',url:'https://openreview.net/forum?id=test'}).length,2);
  for(const url of ['http://arxiv.org/pdf/1706.03762','https://arxiv.org:444/pdf/1706.03762','https://user:pass@arxiv.org/pdf/1706.03762','https://arxiv.org/pdf/1706.03762?url=http://localhost','https://arxiv.org.evil.com/file.pdf','https://127.0.0.1/file.pdf','file:///etc/passwd','https://openreview.net/pdf?id=a&id=b'])assert.equal(allowedOnlinePdfUrl(url),false,url);
});
test('Online reading progress separates providers and accounts without requiring an attachment',()=>{
  const paper={id:'11111111-2222-3333-4444-555555555555',arxiv:'1706.03762',url:'https://openreview.net/forum?id=abc'};
  const sources=onlinePdfSources(paper);
  assert.equal(attachmentUrl(paper.id,'online','arxiv'),`/api/papers/${paper.id}/online-pdf?source=arxiv`);
  assert.notEqual(readerProgressKey('alice',paper,'online',sources[0]),readerProgressKey('alice',paper,'online',sources[1]));
  assert.notEqual(readerProgressKey('alice',paper,'online',sources[0]),readerProgressKey('bob',paper,'online',sources[0]));
  assert.throws(()=>readerProgressKey('alice',paper,'online',{id:'official',url:'http://localhost/file.pdf'}));
});
test('Remote sockets are pinned to validated public DNS results without credentials',async()=>{
  for(const address of ['127.0.0.1','169.254.169.254','10.0.0.1','192.168.1.1','100.64.0.1','0.0.0.0','::1','fc00::1','fe80::1','::ffff:127.0.0.1','::ffff:7f00:1','2001:db8::1'])assert.equal(isPublicPdfAddress(address),false,address);
  assert.equal(isPublicPdfAddress('1.1.1.1'),true);assert.equal(isPublicPdfAddress('2606:4700:4700::1111'),true);
  let connected=0;
  await assert.rejects(()=>pinnedPdfResponse(arxiv,{resolver:async()=>[{address:'127.0.0.1',family:4}],requestImpl:()=>{connected++;}}),/public address/);assert.equal(connected,0);
  const result=await pinnedPdfResponse(arxiv,{resolver:async()=>[{address:'1.1.1.1',family:4}],requestImpl:(url,options,done)=>{
    assert.equal(url.hostname,'arxiv.org');assert.equal(options.agent,false);assert.equal(options.headers.Cookie,undefined);assert.equal(options.headers.Authorization,undefined);
    options.lookup('arxiv.org',{all:true},(error,addresses)=>{assert.equal(error,null);assert.deepEqual(addresses,[{address:'1.1.1.1',family:4}]);});
    return Object.assign(new EventEmitter(),{end:()=>done(response('%PDF-test'))});
  }});result.destroy();
});
test('Online fetch validates every redirect, PDF signature, content type and size',async()=>{
  assert.equal((await fetchPublicPdf(arxiv,{responseImpl:async()=>response('%PDF-test')})).toString(),'%PDF-test');
  let calls=0;await assert.rejects(()=>fetchPublicPdf(arxiv,{responseImpl:async()=>{calls++;return response('',{location:'http://127.0.0.1/private'},302);}}),/redirected outside/);assert.equal(calls,1);
  await assert.rejects(()=>fetchPublicPdf(arxiv,{responseImpl:async()=>response('<html>login</html>',{'content-type':'text/html'})}),/public PDF/);
  await assert.rejects(()=>fetchPublicPdf(arxiv,{responseImpl:async()=>response('not PDF')}),/not a PDF/);
  await assert.rejects(()=>fetchPublicPdf(arxiv,{maxBytes:6,responseImpl:async()=>response('%PDF-more-data')}),/limited/);
  await assert.rejects(()=>fetchPublicPdf(arxiv,{maxBytes:6,responseImpl:async()=>response('%PDF-test',{'content-length':'999999'})}),/limited/);
});
test('public PDF readers distinguish access refusals from temporary failures', async () => {
  const source = 'https://openreview.net/pdf?id=ForestStudy';
  for (const read of [fetchPublicPdf, downloadAnalysisPdf]) {
    for (const status of [401, 403, 418, 429, 503]) {
      const stream = response('private provider message', { 'content-type': 'text/html' }, status);
      await assert.rejects(read(source, { responseImpl: async () => stream }), error => {
        assert.ok(stream.destroyed);
        assert.doesNotMatch(error.message, /private provider/);
        if (status === 429 || status === 503) return error.status === 502 && !error.reason;
        assert.equal(error.status, 403);
        assert.equal(error.code, 'ONLINE_PDF_ACCESS_DENIED');
        assert.equal(error.reason, 'access-denied');
        assert.match(error.message, /Open original/);
        return true;
      });
    }
  }
});
test('Online PDF memory cache coalesces requests, expires, bounds memory and rate-limits attempts',async()=>{
  let now=0,calls=0;const service=new OnlinePdfReader({clock:()=>now,maxCacheBytes:10,fetchPdf:async()=>{calls++;return Buffer.from('%PDF-test');}});
  const source={url:arxiv};await Promise.all([service.get(source,'a'),service.get(source,'b')]);assert.equal(calls,1);
  await service.get(source,'a');assert.equal(calls,1);now=300001;await service.get(source,'a');assert.equal(calls,2);assert.ok(service.totalBytes<=10);
  service.close();assert.equal(service.totalBytes,0);
  const failing=new OnlinePdfReader({fetchPdf:async()=>{throw Error('upstream');}});
  for(let i=0;i<6;i++)await assert.rejects(()=>failing.get(source,'alice'));
  await assert.rejects(()=>failing.get(source,'alice'),error=>error.code==='ONLINE_PDF_RATE_LIMIT');failing.close();
});
test('Remote PDF byte ranges support normal and suffix ranges and reject invalid ranges',()=>{
  assert.equal(pdfByteRange('',10),null);assert.deepEqual(pdfByteRange('bytes=1-4',10),{start:1,end:4});assert.deepEqual(pdfByteRange('bytes=-3',10),{start:7,end:9});
  for(const range of ['bytes=-0','bytes=-','bytes=9-1','bytes=11-','bytes=1-2,4-5'])assert.throws(()=>pdfByteRange(range,10));
});
test('Online reader API requires authentication and non-Visitor role, never accepts arbitrary URLs or changes the dataset',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'litralib-online-api-'));let reads=0;
  const service=new OnlinePdfReader({fetchPdf:async(url)=>{assert.equal(url,arxiv);reads++;return readerTestPdf();}});
  const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'online-test-password',onlinePdfReader:service});
  const paper=await app.store.create({title:'線上閱讀',arxiv:'1706.03762'});
  await app.settingsStore.createAccount({username:'online-user',role:'user',password:'online-user-password'});
  await app.settingsStore.createAccount({username:'online-visitor',role:'visitor',password:'online-visitor-password'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${app.server.address().port}`;
  const login=async(username,password)=>{const r=await fetch(origin+'/api/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({username,password})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
  try{
    const user=await login('online-user','online-user-password'),visitor=await login('online-visitor','online-visitor-password');
    const before=await fs.readFile(dir+'/library.json','utf8');
    const endpoint=origin+attachmentUrl(paper.id,'online','arxiv');
    assert.equal((await fetch(endpoint)).status,401);assert.equal((await fetch(endpoint,{headers:{Cookie:visitor}})).status,403);assert.equal(reads,0);
    assert.equal((await fetch(endpoint+'&url=http://127.0.0.1',{headers:{Cookie:user}})).status,400);assert.equal(reads,0);
    const pdf=await fetch(endpoint,{headers:{Cookie:user}});assert.equal(pdf.status,200);assert.equal(pdf.headers.get('cache-control'),'no-store');assert.equal((await pdf.text()).slice(0,5),'%PDF-');
    const range=await fetch(endpoint,{headers:{Cookie:user,Range:'bytes=0-4'}});assert.equal(range.status,206);assert.equal(await range.text(),'%PDF-');assert.equal(reads,1);
    assert.equal((await fetch(endpoint,{headers:{Cookie:user,Range:'bytes=-0'}})).status,416);
    assert.equal(await fs.readFile(dir+'/library.json','utf8'),before);assert.equal(app.store.get(paper.id).pdf,undefined);
  }finally{app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});
