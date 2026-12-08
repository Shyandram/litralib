// Optional browser regression: npm run test:paper-graph (requires Playwright + Chromium).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPaperlibServer} from '../src/server.mjs';
import {paperFingerprint} from '../src/pi-paper.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE||'playwright')).chromium);
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'litralib-connections-browser-'));
const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'graph-browser-password'});
let browser;
try{
  const seed=await app.store.create({title:'Seed: Image Restoration with Specific Shared Topics',authors:'Ada; Lin',year:'2024',folders:['Vision','Restoration']});
  const match=await app.store.create({title:'Related: '+ 'Long research title with useful context '.repeat(5),authors:'Grace; Lin',year:'2026',folders:['Vision','Restoration']});
  for(let i=0;i<45;i++)await app.store.create({title:'Vision paper '+i,authors:'Researcher '+i,year:String(2020+i%7),folders:['Vision']});
  await app.store.create({title:'An isolated paper',authors:'Solo',year:'2023',folders:[]});
  for(const paper of [seed,match])app.paperAssistant.data.sessions[paper.id]={pi:{summary:{problem:['Urban tree canopy cooling during summer drought.'],method:['Compare canopy shading and evaporative cooling with paired temperature sensors.'],results:['Cooling depends on water availability and canopy density.'],fingerprint:paperFingerprint(paper),createdAt:'2026-10-18T00:00:00Z'}}};
  await app.store.persist();
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${app.server.address().port}`;
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
  for(const width of [1600,1440,1024,768,390,320]){
    const context=await browser.newContext({viewport:{width,height:900}});
    try{
      const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin + "/?signin=1");await page.locator('#username').fill('admin');await page.locator('#password').fill('graph-browser-password');
      await page.locator('#login-form button[type=submit]').click();await page.locator('#app').waitFor({state:'visible'});
      // Related papers is in the details' small Use menu.
      const related=async()=>{await page.locator('#detail-panel .detail-use .slide-menu-trigger').click();await page.getByRole('menuitem',{name:'Related papers',exact:true}).click();};
      await page.locator('.paper-title').filter({hasText:'Seed: Image Restoration'}).click();
      await related();
      await page.locator('.graph-result').first().waitFor();
      assert.equal(await page.getByRole('button',{name:'Close paper connections'}).innerText(),'×');
      if(width>=1600){
        await related();
        await page.locator('#graph-host').waitFor({state:'hidden'});
        await related();
        await page.locator('.graph-result').first().waitFor();
      }
      assert.equal(await page.locator('#graph-mode').inputValue(),'related');assert.equal(await page.locator('#graph-root').inputValue(),seed.id);
      assert.equal(await page.locator('.graph-result').count(),10);
      assert.equal(await page.locator('.graph-result').first().getAttribute('data-paper-id'),match.id);
      assert.equal(await page.locator('.graph-inspector').isVisible(),false);
      assert.equal(await page.locator('#graph-mode').isVisible(),false);
      assert.equal(await page.locator('.graph-result-details[open]').count(),0);
      if(process.env.GRAPH_SCREENSHOT_PATH)await page.screenshot({path:process.env.GRAPH_SCREENSHOT_PATH.replace(/\.png$/,`-initial-${width}.png`)});
      await page.locator('.graph-result summary').first().focus();await page.keyboard.press('Enter');
      assert.match(await page.locator('.graph-result').first().locator('.graph-byline').innerText(),/2026/);
      assert.match(await page.locator('.graph-result').first().locator('.graph-similarity-basis').innerText(),/Matching saved insight text/);
      await page.locator('.graph-result').first().locator('.graph-insight-evidence > summary').click();
      assert.match(await page.locator('.graph-result').first().locator('.graph-insight-evidence').innerText(),/paired temperature sensors/);
      assert.equal(await page.locator('.graph-result').first().locator('.graph-insight-evidence blockquote').count()>=2,true);
      assert.match(await page.locator('.graph-result').first().locator('.paper-relation-facets').innerText(),/Method/);
      assert.match(await page.locator('.graph-result').first().locator('.paper-relation-evidence').innerText(),/Shared terms:/);
      assert.equal(await page.locator('.graph-result').first().getByRole('button',{name:'Open source paper: '+seed.title,exact:true}).count()>0,true);
      if(process.env.GRAPH_SCREENSHOT_PATH)await page.screenshot({path:process.env.GRAPH_SCREENSHOT_PATH.replace(/\.png$/,`-excerpts-${width}.png`)});
      await page.locator('.graph-result summary').nth(1).click();
      await page.waitForFunction(()=>document.querySelectorAll('.graph-result-details[open]').length===1);
      await page.locator('.graph-result summary').nth(1).click();
      const checkLayout=async()=>{
        const problems=await page.evaluate(()=>{
          const host=document.querySelector('#graph-host').getBoundingClientRect(),issues=[];
          for(const selector of ['.graph-shell','.graph-head','.graph-toolbar','.graph-caption','.graph-workspace','.graph-canvas','.graph-inspector']){
            const element=document.querySelector(selector),r=element.getBoundingClientRect();
            if(!element.getClientRects().length)continue;
            if(r.left<host.left-1||r.right>host.right+1)issues.push(selector+' escapes workspace');
            if(element.scrollWidth>r.width+1)issues.push(selector+' clips horizontally');
          }
          if(host.bottom>innerHeight+1)issues.push('workspace extends below viewport');
          if(document.querySelector('.graph-canvas').clientHeight<100)issues.push('results have no reading space');
          return issues;
        });assert.deepEqual(problems,[],`${width}px layout`);
      };
      await checkLayout();
      await page.getByRole('button',{name:'Show more related papers',exact:true}).click();assert.equal(await page.locator('.graph-result').count(),20);
      await page.locator('.graph-options > summary').click();
      await page.locator('#graph-link-kind').selectOption('keywords');assert.equal(await page.locator('.graph-result').count(),1);
      await page.locator('#graph-link-kind').selectOption('tags');assert.equal(await page.locator('.graph-result').count(),20);
      assert.doesNotMatch(await page.locator('.graph-result').first().locator('.graph-result-hint').innerText(),/Insight:/);
      await page.locator('#graph-link-kind').selectOption('all');
      await page.locator('#graph-limit').selectOption('40');assert.equal(await page.locator('.graph-result').count(),40);
      await page.locator('#graph-sort').selectOption('newest');
      const years=await page.locator('.graph-result-hint').allTextContents();
      assert.ok(years.every((text,i)=>i===0||Number(years[i-1].slice(0,4))>=Number(text.slice(0,4))));
      await page.locator('#graph-sort').selectOption('relevance');
      await page.locator('#graph-search').fill('Grace');await page.waitForFunction(()=>document.querySelectorAll('.graph-result').length===1);
      assert.equal(await page.locator('#graph-root').inputValue(),seed.id); // Search must preserve the seed.
      await page.locator('.graph-result summary').first().click();
      await page.locator('.graph-result').first().getByRole('button',{name:/Explore connections from/}).click();
      assert.equal(await page.locator('#graph-root').inputValue(),match.id);
      await page.getByRole('button',{name:'Back to previous connection center'}).click();assert.equal(await page.locator('#graph-root').inputValue(),seed.id);
      await page.locator('#graph-mode').selectOption('network');await page.locator('.graph-canvas canvas').first().waitFor();await checkLayout();
      assert.equal(await page.locator('.graph-inspector').isVisible(),false);
      await page.getByRole('button',{name:'Show selected connection details'}).click();
      await page.locator('.graph-node-list').selectOption(match.id);assert.match(await page.locator('.graph-inspector h3').innerText(),/^Related:/);
      await page.getByRole('button',{name:'Close connection details'}).click();assert.equal(await page.locator('.graph-inspector').isVisible(),false);
      await page.locator('#graph-mode').selectOption('mindmap');await page.locator('.graph-canvas canvas').first().waitFor();await checkLayout();
      await page.locator('#graph-mode').selectOption('overview');await page.locator('.graph-canvas canvas').first().waitFor();assert.equal(await page.locator('#graph-root').isDisabled(),true);await checkLayout();
      await page.locator('#graph-mode').selectOption('related');
      await page.locator('#graph-root').selectOption({label:'An isolated paper'});await page.locator('.graph-results-empty').waitFor();
      assert.equal(await page.locator('.graph-result').count(),0);
      await page.locator('#graph-root').selectOption(seed.id);
      await page.locator('#graph-search').fill('no-such-result');await page.locator('.graph-results-empty').waitFor();
      await page.getByRole('button',{name:'Clear connection search'}).click();assert.equal(await page.locator('.graph-result').count(),40);
      await page.locator('.graph-options > summary').click();await checkLayout();
      if(process.env.GRAPH_SCREENSHOT_PATH)await page.screenshot({path:process.env.GRAPH_SCREENSHOT_PATH.replace(/\.png$/,width===1440?'.png':`-${width}.png`),fullPage:true});
      await page.getByRole('button',{name:'Close paper connections'}).click();assert.equal(await page.locator('#library-list-view').isVisible(),true);
      const toggleConnections=async()=>{if(width<=760)await page.locator('#mobile-library-toggle').click();await page.locator('#paper-graph-button').click();};
      await toggleConnections();await page.locator('.graph-result').first().waitFor();
      await toggleConnections();await page.locator('#graph-host').waitFor({state:'hidden'});
      assert.equal(await page.locator('#library-list-view').isVisible(),true);
      assert.equal(await page.locator('#paper-graph-button').evaluate(node=>node.classList.contains('active')),false);
      await toggleConnections();await page.locator('.graph-result').first().waitFor();
      await page.getByRole('button',{name:'Close paper connections'}).click();
      if(width<1200||!await page.locator('#detail-panel').isVisible())await page.locator('.paper-title').filter({hasText:'Seed: Image Restoration'}).click();
      // A whole-library result must be revealed even when it was outside the original filtered view.
      if(width<1200)await page.getByRole('button',{name:'Close details',exact:true}).click();
      await page.locator('#search').fill('Seed: Image Restoration');
      await page.waitForFunction(()=>document.querySelectorAll('.paper-title').length===1);
      await page.locator('.paper-title').first().click();
      await related();
      await page.locator('.graph-results-empty').waitFor();
      await page.locator('.graph-options > summary').click();
      await page.locator('#graph-scope').selectOption('all');await page.locator('.graph-result').first().waitFor();
      await page.locator('.graph-result summary').first().click();
      await page.locator('.graph-result').first().getByRole('button',{name:/Open .* in the library/}).click();
      assert.equal(await page.locator('#search').inputValue(),'');
      assert.match(await page.locator('#detail-panel .detail-title').innerText(),/^Related:/);
      await page.waitForFunction(id=>Array.from(document.querySelectorAll('#paper-list > *')).some(node=>node.dataset.paperId===id),match.id);
      assert.deepEqual(errors,[]);console.log(`${width}px PASS: ranking, result limits, search, history, graph views, empty state, layout and return to library`);
    }finally{await context.close();}
  }
}finally{
  await browser?.close();app.piService.invalidate();app.server.closeAllConnections();
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await fs.rm(dir,{recursive:true,force:true});
}
