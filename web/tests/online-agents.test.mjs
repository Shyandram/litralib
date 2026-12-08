import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {piSourceEligibility} from '../public/pi-source.js';
import {onlinePdfSources} from '../public/online-sources.js';
import {paperSource} from '../src/pi-sources.mjs';
import {normalizePiState} from '../src/pi-paper.mjs';
import {OnlinePdfReader} from '../src/online-pdf.mjs';
import {createPaperlibServer} from '../src/server.mjs';
import {readerReferencePdf} from './fixtures/reader-pdf.mjs';
import {fixtureAnalysisDownload} from './fixtures/analysis-pdf.mjs';
const urls=[
 'https://openaccess.thecvf.com/content/CVPR2024/html/Reader_Test_CVPR_2024_paper.html',
 'https://www.ecva.net/papers/eccv_2024/papers_ECCV/papers/00001.pdf',
 'https://openreview.net/forum?id=readerExample',
 'https://aclanthology.org/2024.acl-long.1/',
 'https://proceedings.mlr.press/v235/reader24a.html',
 'https://arxiv.org/abs/1706.03762',
];
test('Every supported online reader source unlocks agent full text, retains provenance and cleans temporary files',async()=>{
 for(const url of urls){
  assert.equal(piSourceEligibility({url}),true,url);let temporary,destination;
  const result=await paperSource({url,abstract:'ABSTRACT MUST NOT BE USED'},{pdfDir:'/tmp'},new AbortController().signal,{
   fetchPdf:async raw=>{destination=raw;return Buffer.from('%PDF-fixture');},
   extract:async filename=>{temporary=filename;assert.equal(await fs.readFile(filename,'utf8'),'%PDF-fixture');return 'Original full paper evidence.';},
   fetchImpl:async()=>{throw new Error('PDF works; HTML should not be fetched.');},
  });
  assert.equal(destination,onlinePdfSources({url})[0].url);assert.equal(result.source.url,destination);
  assert.equal(result.source.kind,url.includes('arxiv.org')?'arxiv-pdf':'online-pdf');
  assert.equal(normalizePiState({summary:{tldr:'Idea',method:['Method'],limitations:['Limits'],source:result.source}}).summary.source.kind,result.source.kind);
  assert.equal(result.text,'Original full paper evidence.');await assert.rejects(fs.stat(temporary));
 }
 for(const url of ['https://example.org/paper.pdf','http://127.0.0.1/paper.pdf','https://openaccess.thecvf.com.evil.test/a.pdf'])assert.equal(piSourceEligibility({url}),false);
});
test('Online source failure retries another saved source, never abstract-only analysis, and cancellation cleans extraction files',async()=>{
 let calls=0, temporary;
 const options={fetchPdf:async()=>{if(++calls===1)throw new Error('Official source unavailable.');return Buffer.from('%PDF-fixture');},extract:async file=>{temporary=file;return 'Arxiv full text.';}};
 const result=await paperSource({url:urls[0],arxiv:'1706.03762'},{pdfDir:'/tmp'},new AbortController().signal,options);
 assert.equal(calls,2);assert.equal(result.source.kind,'arxiv-pdf');await assert.rejects(fs.stat(temporary));
 await assert.rejects(paperSource({url:urls[0],abstract:'Do not analyze this.'},{pdfDir:'/tmp'},new AbortController().signal,{fetchPdf:async()=>Buffer.from('<html>Not a PDF</html>')}),/supported public PDF/);
 const controller=new AbortController();
 await assert.rejects(paperSource({url:urls[0]},{pdfDir:'/tmp'},controller.signal,{fetchPdf:async()=>Buffer.from('%PDF-test'),extract:async file=>{temporary=file;controller.abort();throw controller.signal.reason;}}),error=>error.name==='AbortError');
 await assert.rejects(fs.stat(temporary));
});
test('Agent jobs use temporary streaming PDFs, omit references, and keep ordinary quota accounting',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'litralib-online-agents-'));let fetches=0;const prompts=[];
 const sandbox=path.join(dir,'sandbox');
 await promisify(execFile)('cc',['-O2','-Wall','-Wextra','-Werror',new URL('../src/pi-sandbox.c',import.meta.url).pathname,'-o',sandbox]);
 const fixtureRead=async()=>{fetches++;return readerReferencePdf();};
 const reader=new OnlinePdfReader({fetchPdf:fixtureRead,downloadAnalysis:fixtureAnalysisDownload(fixtureRead)});
 const summary={tldr:'Core idea.',problem:['Problem'],method:['Method'],contributions:['Contribution'],results:['Evidence'],limitations:['Limit'],takeaways:['Takeaway'],readingGuide:['Read method'],keywords:[],categoryTags:[],publicTagSuggestions:[]};
 const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'online-agents-password',onlinePdfReader:reader,piSandboxCommand:sandbox,piOptions:{
  runner:async({prompt})=>{prompts.push(prompt);return{answer:prompt.includes('USER QUESTION:')?'Answer grounded in the paper.':JSON.stringify(summary),model:'test'};},
 }});
 try{
  const paper=await app.store.create({title:'Online agent source',url:urls[0],abstract:'Brief abstract.'});
  await reader.get(onlinePdfSources(paper)[0],'admin');
  const identity={accountId:'admin',role:'admin'};
  const job=await app.piService.start(paper,identity,{action:'summarize'});await app.piService.queue;
  assert.equal(app.piService.get(job.id,identity).status,'completed');
  const ask=await app.piService.start(paper,identity,{action:'ask',message:'Explain the evidence.'});await app.piService.queue;
  assert.equal(app.piService.get(ask.id,identity).status,'completed');
  assert.equal(fetches,3);assert.equal(prompts.length,2);for(const prompt of prompts){assert.match(prompt,/A useful result is explained here/);assert.doesNotMatch(prompt,/A precise reference destination/);}
  assert.equal(app.piService.history(paper,'admin').summary.source.kind,'online-pdf');assert.equal(app.piService.usage.overview('admin','admin').used,2);
 }finally{app.piService.invalidate();reader.close();await fs.rm(dir,{recursive:true,force:true});}
});
