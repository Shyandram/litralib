import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'litralib-perf-'));
const app=await createPaperlibServer({dataDir:dir,password:'performance-test-password'});
let browser;
try{
  await app.store.importPapers(Array.from({length:1000},(_,i)=>({title:`Canopy cooling sample ${i}`,doi:`10.9999/performance-${i}`,authors:'Ada Researcher',year:'2025',folders:['Climate',`Topic ${i%20}`],abstract:'Comparing tree canopy shade and urban cooling through field observations. '.repeat(8)})));
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${app.server.address().port}`;
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.request.post(origin+'/api/session',{headers:{Origin:origin},data:{username:'admin',password:'performance-test-password'}});
  const page=await context.newPage();page.setDefaultTimeout(30000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const started=performance.now();await page.goto(origin);await page.locator('tr[data-paper-id]').first().waitFor();
  const initialMs=performance.now()-started, initialRows=await page.locator('tr[data-paper-id]').count();
  await page.locator('.paper-title').first().click();await page.locator('#detail-panel').waitFor();await page.waitForTimeout(500);
  let detailRequests=0;page.on('request',r=>{if(/\/api\/papers\/[^/]+\/(pi|generated-slides|comments)/.test(r.url()))detailRequests++;});
  const timings=[];
  for(const query of ['canopy','canopy cooling','tag:Climate','author:Ada','year:2025']){
    timings.push(await page.evaluate(async query=>{const input=document.querySelector('#search'),start=performance.now();input.value=query;input.dispatchEvent(new Event('input',{bubbles:true}));const handlerMs=performance.now()-start;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return {query,handlerMs,frameMs:performance.now()-start};},query));
  }
  await page.waitForTimeout(500);
  const report={initialMs,initialRows,timings,detailRequests,domNodes:await page.locator('*').count()};
  if(process.env.PERFORMANCE_REPORT)await fs.writeFile(process.env.PERFORMANCE_REPORT,JSON.stringify(report,null,2));
  console.log('PERFORMANCE',JSON.stringify(report));assert.deepEqual(errors,[]);
  if (!process.env.PERFORMANCE_BASELINE) {
    assert.equal(initialRows,100);assert.equal(detailRequests,0,'Searching does not refetch unchanged details');
    assert.ok(report.domNodes<7000,'Initial library rendering stays bounded');
    await page.locator('#library-show-more').click();assert.equal(await page.locator('tr[data-paper-id]').count(),200);
    await page.locator('#select-all-papers').check();assert.equal(await page.locator('#selected-count').innerText(),'1000 selected');
    await page.locator('#clear-selection-button').click();
    await page.locator('#search').fill('doi:10.9999/performance-999');
    await page.waitForFunction(()=>document.querySelectorAll('tr[data-paper-id]').length===1);
    assert.match(await page.locator('.paper-title').innerText(),/999/,'Search covers records beyond the rendered batch');
    await page.locator('#search').fill('');await page.waitForFunction(()=>document.querySelectorAll('tr[data-paper-id]').length===100);
    const late=app.store.data.papers.find(p=>p.title==='Canopy cooling sample 999');
    await page.goto(origin+'/#paper='+late.id);
    await page.locator(`tr[data-paper-id="${late.id}"]`).waitFor();
    assert.match(await page.locator('#detail-panel .detail-title').innerText(),/999/);
    await page.locator('#search').fill('canopy');await page.waitForFunction(()=>document.querySelectorAll('tr[data-paper-id]').length===100);
    assert.deepEqual(errors,[]);
    console.log('PASS: bounded rows, full-library search and selection, load-more, reset and deep-link reveal');
  }
  await context.close();
}finally{await browser?.close();await app.close();await fs.rm(dir,{recursive:true,force:true});}
