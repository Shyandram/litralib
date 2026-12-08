import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'library-polish-'));
const app=await createPaperlibServer({dataDir:dir,password:'polish-test-password'});
let browser;
try {
  const titles=['Urban trees and the limits of cooling during drought','Comparing shade and evaporation in city parks','Measuring heat exposure across neighborhoods','Water availability and urban resilience','A practical guide to field temperature measurements'];
  const papers=[];
  for(const [i,title] of titles.entries()) papers.push(await app.store.create({title,...(i===0?{arxiv:'2401.12345'}:{}),authors:['A. Researcher; B. Ecologist','C. Researcher; D. Scientist'][i%2],year:String(2026-i),journal:'Environmental Research',folders:['Urban climate',i%2?'Field methods':'Drought'],abstract:'Urban cooling depends on shade and water availability.'}));
  const pdf=readerTestPdf(); await fs.writeFile(path.join(app.config.pdfDir,'test.pdf'),pdf);
  await app.store.setAttachment(papers[0].id,'pdf',{name:'test.pdf',storedName:'test.pdf',size:pdf.length});
  await app.settingsStore.createAccount({username:'visitor',role:'visitor',password:'visitor-test-password'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${app.server.address().port}`;
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
  for(const [width,height,theme] of [[1440,1000,'light'],[1440,1000,'dark'],[768,1000,'light'],[390,844,'dark'],[320,568,'light']]){
    const context=await browser.newContext({viewport:{width,height},colorScheme:theme,reducedMotion:'reduce'});
    try {
      await context.request.post(origin+'/api/session',{headers:{Origin:origin},data:{username:'admin',password:'polish-test-password'}});
      const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(15000);
      await page.goto(origin);const row=page.locator(`tr[data-paper-id="${papers[0].id}"]`);await row.waitFor();
      const snapshot=async name=>{if(process.env.POLISH_SCREENSHOTS){await fs.mkdir(process.env.POLISH_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.POLISH_SCREENSHOTS,`${name}-${width}-${theme}.png`),fullPage:true});}};
      if(width<=760){const firstTitle=await page.locator('.paper-title').first().boundingBox();assert.ok(firstTitle.y+firstTitle.height<=height,'First paper title is visible without scrolling');}
      assert.ok((await row.locator('.paper-main-cell').boundingBox()).width>=200,'Paper title has a readable column width');
      await snapshot('library');
      const original=await row.boundingBox();const density=page.locator('#library-density');await density.click();
      assert.equal(await density.getAttribute('aria-pressed'),'true');await page.waitForFunction(({id,height})=>document.querySelector(`tr[data-paper-id="${id}"]`).getBoundingClientRect().height<height,{id:papers[0].id,height:original.height}); const compactBounds=await row.boundingBox(); assert.ok(compactBounds.height<original.height,`Compact rows reduce scrolling: ${JSON.stringify({original,compactBounds})}`);
      assert.equal(await page.locator('tr[data-paper-id]').count(),5);
      await page.reload();await row.waitFor();assert.equal(await density.getAttribute('aria-pressed'),'true','Density survives reload');
      await snapshot('compact');
      await row.getByRole('button',{name:'Read PDF: '+papers[0].title,exact:true}).focus();await page.keyboard.press('Enter');
      await page.locator('.reader-page-input').waitFor();await page.getByRole('button',{name:'Close reader and return to library'}).click();
      // A row action must use its paper, even if a different paper was previously selected.
      await page.locator(`tr[data-paper-id="${papers[1].id}"] .paper-title`).click();
      if(width<1181)await page.locator('#close-detail').click();
      // Connections are in the details' Use menu (not on every row): they start from that paper.
      await row.locator('.paper-title').click();await page.locator('#detail-panel .detail-use .slide-menu-trigger').click();await page.getByRole('menuitem',{name:'Related papers',exact:true}).click();
      await page.locator('#graph-root').waitFor();assert.equal(await page.locator('#graph-root').inputValue(),papers[0].id);
      await page.getByRole('button',{name:'Close paper connections'}).click();
      await row.getByRole('button',{name:'Edit '+papers[0].title,exact:true}).click();await page.locator('#paper-dialog').waitFor();await page.keyboard.press('Escape');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow');
      const contrast=await page.locator('#add-paper-button').evaluate(el=>{
        const s=getComputedStyle(el),lum=value=>{const channels=value.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;};
        const a=lum(s.color),b=lum(s.backgroundColor);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
      });assert.ok(contrast>=4.5,`Primary button contrast ${contrast}`);
      if(width<=760)for(const button of await row.locator('.paper-quick-actions button').all()) assert.ok((await button.boundingBox()).height>=44);
      assert.deepEqual(errors,[]);
      console.log(`${width}px ${theme} (${Math.round(original.height)}→${Math.round(compactBounds.height)}px row) PASS: compact density, persistence, keyboard direct reading, correct paper connections, Edit label, button contrast and mobile targets`);
    }finally{await context.close();}
  }
  const context=await browser.newContext();
  try{
    await context.request.post(origin+'/api/session',{headers:{Origin:origin},data:{username:'visitor',password:'visitor-test-password'}});
    const page=await context.newPage();await page.goto(origin);await page.locator('.paper-title').first().waitFor();
    assert.equal(await page.locator('.row-menu').count(),0);assert.equal(await page.locator('#add-paper-button').isVisible(),false);
    assert.equal(await page.getByRole('button',{name:/^Read online:/}).count(),0);
    assert.equal(await page.getByRole('button',{name:/^Find connections for /}).count(),0,'rows keep one Read; connections are in the details');
    console.log('Visitor PASS: browsing actions preserve read-only access');
  }finally{await context.close();}
}finally{await browser?.close();await app.close();await fs.rm(dir,{recursive:true,force:true});}
