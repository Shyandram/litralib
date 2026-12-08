import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {attachmentUrl, readerProgressKey, normalizedReadingPosition, readerSources} from '../public/reader-state.js';
import {createPaperlibServer} from '../src/server.mjs';
import {readerTestPdf} from './fixtures/reader-pdf.mjs';
const id='11111111-2222-3333-4444-555555555555';

test('Reader accepts only fixed same-origin attachment endpoints',()=>{
  assert.equal(attachmentUrl(id),`/api/papers/${id}/pdf`);
  assert.equal(attachmentUrl(id,'slides'),`/api/papers/${id}/slides`);
  for(const value of ['https://example.com/a.pdf','../settings','javascript:alert(1)',''])assert.throws(()=>attachmentUrl(value));
  assert.throws(()=>attachmentUrl(id,'../../settings'));
});
test('Reading position is account, attachment and file-version scoped and clamps bad values',()=>{
  const paper={id,pdf:{storedName:'one.pdf',uploadedAt:'2026-01-01',size:100},slides:{storedName:'slides.pdf',size:200}};
  const key=readerProgressKey('alice',paper);
  assert.notEqual(key,readerProgressKey('bob',paper));
  assert.notEqual(key,readerProgressKey('alice',paper,'slides'));
  assert.notEqual(key,readerProgressKey('alice',{...paper,pdf:{...paper.pdf,uploadedAt:'2026-01-02'}}));
  assert.throws(()=>readerProgressKey('',paper));
  assert.deepEqual(normalizedReadingPosition({page:999,scale:'script'},3),{page:3,scale:'page-width'});
  assert.deepEqual(normalizedReadingPosition({page:-3,scale:'1.5'},3),{page:1,scale:'1.5'});
  assert.deepEqual(normalizedReadingPosition({page:2,scale:'1',offset:0.35},3),{page:2,scale:'1',offset:0.35});
  assert.equal(normalizedReadingPosition({offset:Infinity}).offset,0);
  assert.equal(normalizedReadingPosition({offset:-2}).offset,0);
  assert.equal(normalizedReadingPosition({offset:9}).offset,1);
});
test('Reader source switching exposes only supported documents for the current role',()=>{
  const paper={id,pdf:{},slides:{},generatedSlides:{},arxiv:'1706.03762',url:'https://openaccess.thecvf.com/content/CVPR2024/html/Test.html'};
  assert.deepEqual(readerSources(paper,'visitor').map(source=>source.id),['pdf']);
  assert.deepEqual(readerSources(paper,'editor').map(source=>source.id),['pdf','online:official','online:arxiv','slides','generated-slides']);
  assert.deepEqual(readerSources({id,url:'https://unsupported.example/paper'},'user'),[]);
});
test('Reader assets are locally hosted and attachment permissions still apply to every request',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'litralib-reader-api-'));
  const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'reader-test-password'});
  await fs.mkdir(dir+'/pdfs',{recursive:true});
  const paper=await app.store.create({title:'Reader fixture'});
  for(const kind of ['pdf','slides']){const storedName=kind+'.pdf';await fs.writeFile(dir+'/pdfs/'+storedName,readerTestPdf());paper[kind]={storedName,name:storedName,size:readerTestPdf().length,uploadedAt:'2026-01-01'};}
  await app.store.persist();
  await app.settingsStore.createAccount({username:'reader-visitor',role:'visitor',password:'visitor-password'});
  await app.settingsStore.createAccount({username:'reader-editor',role:'editor',password:'editor-password'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${app.server.address().port}`;
  const login=async(username,password)=>{const r=await fetch(origin+'/api/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({username,password})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
  try{
    const visitor=await login('reader-visitor','visitor-password'),editor=await login('reader-editor','editor-password');
    assert.equal((await fetch(origin+attachmentUrl(paper.id))).status,401);
    const visible=await fetch(origin+attachmentUrl(paper.id),{headers:{Cookie:visitor}});assert.equal(visible.status,200);assert.equal(visible.headers.get('cache-control'),'no-store');
    assert.equal((await fetch(origin+attachmentUrl(paper.id,'slides'),{headers:{Cookie:visitor}})).status,403);
    const range=await fetch(origin+attachmentUrl(paper.id,'slides'),{headers:{Cookie:editor,Range:'bytes=0-4'}});assert.equal(range.status,206);assert.equal(await range.text(),'%PDF-');
    const core=await fetch(origin+'/vendor/pdfjs-6.4.299/pdf.min.mjs');assert.equal(core.status,200);assert.match(core.headers.get('content-type'),/javascript/);
    const worker=await fetch(origin+'/vendor/pdfjs-6.4.299/pdf.worker.min.mjs');assert.equal(worker.status,200);assert.match(worker.headers.get('content-type'),/javascript/);
    const source=await fs.readFile(new URL('../public/reader.js',import.meta.url),'utf8');
    assert.match(source,/isEvalSupported: false/);assert.match(source,/enableXfa: false/);assert.doesNotMatch(source,/new.*PDFScriptingManager/);
    assert.match(source,/task\.destroy/);
    const stylesheet = await fs.readFile(new URL('../public/vendor/pdfjs-6.4.299/pdf_viewer.css', import.meta.url), 'utf8');
    assert.doesNotMatch(stylesheet, /:root\s*\{/);
    assert.doesNotMatch(stylesheet, /^\.sidebar\s*\{/m);
    assert.match(stylesheet, /\.reader-dialog \.sidebar\s*\{/);
  }finally{app.piService.invalidate();app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});
