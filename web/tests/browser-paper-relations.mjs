// Isolated end-to-end regression for Research's non-persistent similarity overlay.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'paper-relations-'));
const app = await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'relation-test-password'});
let browser;
try {
  const seed = await app.store.create({title:'Canopy cooling in drought',folders:['Climate']});
  const match = await app.store.create({title:'<img src=x onerror=alert(1)> Water transport',folders:[]});
  const topic = await app.store.create({title:'Different research with the same tag',folders:['Climate']});
  const isolated = await app.store.create({title:'An isolated paper',folders:[]});
  const stale = await app.store.create({title:'Outdated insight excluded',folders:[]});
  for (const paper of [seed,match,stale]) app.paperAssistant.data.sessions[paper.id] = {pi:{summary:{
    problem:['Urban tree canopy cooling during summer drought.'],
    method:['Compare canopy shading and evaporative cooling with paired temperature sensors.'],
    results:['Cooling depends on water availability and canopy density.'],
    fingerprint:paper === stale ? 'outdated' : paperFingerprint(paper), createdAt:'2026-10-19T00:00:00Z',
  }}};
  await app.paperAssistant.persist();
  await app.store.persist();
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH} : {})});
  for (const width of [1440,768,390,320]) {
    const context = await browser.newContext({viewport:{width,height:width===320?568:900}});
    try {
      if (width === 390) await context.addInitScript(() => { if (location.protocol === 'http:') localStorage.setItem('paperlib-theme','dark'); });
      const page=await context.newPage(), errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin + "/?signin=1");
      await page.locator('#username').fill('admin');
      await page.locator('#password').fill('relation-test-password');
      await page.locator('#login-form button[type=submit]').click();
      await page.locator('#app').waitFor({state:'visible'});
      let writes=0, requests=0;
      page.on('request',r=>{if(r.url().includes('/api/graph'))requests++;if(r.method()==='POST')writes++;});
      await page.goto(origin+'/research.html?papers='+[seed.id,match.id,topic.id,isolated.id].join(','));
      await showMap(page);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      const mapView=async()=>{if(await page.locator('#map-view-map').isVisible())await page.locator('#map-view-map').click();};
      const choose=async(id)=>{
        await mapView();
        const tools=page.locator('.research-graph-tools');
        if(await tools.getAttribute('open')===null)await tools.locator('summary').click();
        await page.getByRole('combobox',{name:'Focus a graph node',exact:true}).selectOption('paper:'+id);
      };
      await choose(seed.id);
      assert.equal(requests,0,'No full-library comparison until requested');
      await page.getByRole('button',{name:'Show related papers',exact:true}).click();
      const related=page.getByRole('region',{name:'Related papers',exact:true});
      await related.locator('details[data-paper-id]').first().waitFor();
      assert.equal(await related.locator('details[data-paper-id]').count(),2,'Stale and unrelated insight pairs excluded');
      assert.equal(await related.locator('details[data-paper-id]').first().getAttribute('data-paper-id'),match.id,'Insight match outranks tag fallback');
      assert.equal(await related.locator('img').count(),0,'Titles treated as text');
      await related.locator('details[data-paper-id]').first().locator('summary').first().click();
      await related.locator('details[data-paper-id]').first().locator('.paper-relation-evidence > summary').click();
      assert.ok(await related.locator('.paper-relation-source blockquote').count()>=4);
      assert.match(await related.innerText(),/not agreement/);
      assert.match(await related.innerText(),/Shared terms:/);
      const toggle=page.getByRole('checkbox',{name:'Show similarity links on map (up to 8)',exact:true});
      await toggle.check();
      assert.equal(await page.locator('.research-visual-graph').getAttribute('data-similarity-links'),'2');
      await page.getByRole('button',{name:'View links on map',exact:true}).click();
      const drawn = await page.evaluate(() => {
        const cy = document.querySelector('.research-graph-canvas')._cyreg.cy;
        return cy.edges('[kind="similarity"]').map(edge => [edge.style('line-style'), edge.style('target-arrow-shape'), edge.source().data('type'), edge.target().data('type')]);
      });
      assert.deepEqual(drawn, [['dashed','none','paper','paper'],['dashed','none','paper','paper']]);
      if(process.env.RELATIONS_SCREENSHOTS) {
        await fs.mkdir(process.env.RELATIONS_SCREENSHOTS,{recursive:true});
        await page.locator('.research-graph-controls').getByRole('button',{name:'Fit graph',exact:true}).click();
        await page.screenshot({path:path.join(process.env.RELATIONS_SCREENSHOTS,`relations-map-${width}.png`)});
      }
      await page.locator('.research-similarity-list > summary').click();
      await page.locator('.research-similarity-list button').first().click();
      assert.equal(await page.locator('#map-node-type').innerText(),'Paper similarity');
      await page.getByRole('button',{name:'Back to paper',exact:true}).click();
      await page.locator('.research-similarity-list').evaluate(el => { el.open = false; });
      assert.equal(await toggle.isChecked(),true,'Inspecting a derived edge preserves the overlay');
      await toggle.uncheck();
      assert.equal(await page.locator('.research-visual-graph').getAttribute('data-similarity-links'),'0');
      await related.locator(`details[data-paper-id="${topic.id}"] > summary`).click();
      assert.equal(await related.locator(`details[data-paper-id="${topic.id}"] .paper-relation`).getAttribute('data-basis'),'topics');
      await page.getByRole('button',{name:'Refresh related papers',exact:true}).click();
      await related.locator('details[data-paper-id]').first().waitFor();
      assert.equal(requests,2);
      assert.equal(writes,0,'Similarity exploration neither saves nor calls a model');
      assert.doesNotMatch(await page.locator('#map-status').innerText(),/Unsaved/);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      assert.deepEqual(await related.evaluate(el=>[el,...el.querySelectorAll('*')].filter(n=>n.getClientRects().length && n.scrollWidth>n.clientWidth+1).map(n=>[n.tagName,n.className,n.clientWidth,n.scrollWidth])),[], String(width)+'px relation overflow');
      if(process.env.RELATIONS_SCREENSHOTS) {
        await fs.mkdir(process.env.RELATIONS_SCREENSHOTS,{recursive:true});
        await related.locator('details[data-paper-id]').first().locator('summary').first().click();
        await related.locator('details[data-paper-id]').first().locator('.paper-relation-evidence > summary').click();
        await related.locator('.paper-relation-pair').first().scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(process.env.RELATIONS_SCREENSHOTS,`relations-${width}.png`)});
      }
      await toggle.check();
      const saved = page.waitForResponse(response => response.url().endsWith('/api/research/workspaces') && response.request().method() === 'POST');
      await page.locator('#map-save').click();
      const savedMap = (await (await saved).json()).data;
      assert.deepEqual(savedMap.canvas.edges, [], 'Derived relations never become authored edges');
      assert.deepEqual(savedMap.findings, [], 'Similarity excerpts never become saved evidence');
      await page.locator('#map-status').filter({hasText:'Research map saved privately.'}).waitFor();
      await choose(isolated.id);
      await page.getByRole('button',{name:'Show related papers',exact:true}).click();
      await page.getByText('No matching insights or shared topics.',{exact:false}).waitFor();
      // Retry after a failed request, and a late reply after selecting a different node.
      await choose(seed.id);
      await page.route('**/api/graph?*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'Temporary fixture failure'}})}),{times:1});
      await page.getByRole('button',{name:'Show related papers',exact:true}).click();
      await page.getByRole('button',{name:'Retry related papers',exact:true}).click();
      await related.locator('details[data-paper-id]').first().waitFor();
      await choose(match.id);
      let release;
      const held = new Promise(resolve=>{release=resolve;});
      await page.route('**/api/graph?*',async route=>{const response=await route.fetch();await held;await route.fulfill({response});},{times:1});
      const sent=page.waitForRequest('**/api/graph?*');
      await page.getByRole('button',{name:'Show related papers',exact:true}).click();await sent;
      await choose(isolated.id); release();
      await page.getByRole('button',{name:'Show related papers',exact:true}).click();
      await page.getByText('No matching insights or shared topics.',{exact:false}).waitFor();
      assert.equal(await page.locator('.research-visual-graph').getAttribute('data-similarity-links'),'0');
      assert.deepEqual(errors,[]);
      console.log(`${width}px PASS: insight reasons, source pairs, tag fallback, safe titles, optional map links, no writes, retry and stale response`);
    } finally {await context.close();}
  }
} finally {await browser?.close();app.piService.invalidate();app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
