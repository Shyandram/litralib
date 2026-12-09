import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-actions-'));
const app = await createPaperlibServer({ dataDir:dir, pdfDir:dir+'/pdfs', password:'research-actions-password' });
let browser;
try {
  const paper = await app.store.create({ title:'Preserve this library paper', abstract:'Drought reduces the observed cooling effect.' });
  await new Promise(resolve => app.server.listen(0,'127.0.0.1',resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless:true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{}) });
  for (const width of [1440,390,320]) {
    const context = await browser.newContext({viewport:{width,height:width===320?568:900}});
    try {
      assert.equal((await context.request.post(origin+'/api/session',{ headers: { Origin: origin },data:{username:'admin',password:'research-actions-password'}})).status(),200);
      const source = (await (await context.request.get(origin+'/api/research/evidence?ids='+paper.id)).json()).data.papers[0];
      const a=crypto.randomUUID(),b=crypto.randomUUID(),evidence=crypto.randomUUID(),edge=crypto.randomUUID();
      const created=await context.request.post(origin+'/api/research/workspaces',{ headers: { Origin: origin },data:{
        question:'Research actions test',paperIds:[paper.id],subquestions:[],answer:'',nextSteps:'',
        findings:[{id:evidence,subquestionId:'',position:'supports',note:'',evidence:{paperId:paper.id,field:'abstract',index:0,version:source.versions.abstract}}],
        canvas:{version:1,includeLegacy:false,nodes:[{id:a,type:'claim',label:'First claim',details:`A cited claim [evidence ${evidence}]`,position:{x:0,y:0}},{id:b,type:'note',label:'Keep this note',details:'',position:{x:270,y:0}}],edges:[{id:edge,source:a,target:b,relation:'supports'}]},
      }});
      assert.equal(created.status(),201);const workspace=(await created.json()).data;
      const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin+'/research.html?id='+workspace.id);await showMap(page);
      const ready=()=>page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({state:'attached'});
      const map=async()=>{if(await page.locator('#map-view-map').isVisible())await page.locator('#map-view-map').click();await ready();await page.getByRole('button',{name:'Fit graph',exact:true}).click();};
      const rightClick=async(id,isEdge=false)=>{
        await map();
        // The graph can still re-render or resize after Fit (at 320px it is only ~120px tall and zoomed to 0.15),
        // so read the target's screen point until two readings a frame apart agree before clicking it.
        const read=()=>page.evaluate(({id,isEdge})=>new Promise(done=>{
          const measure=()=>{const host=document.querySelector('.research-graph-canvas'),cy=host._cyreg.cy,item=cy.getElementById(id),p=isEdge?item.renderedMidpoint():item.renderedPosition(),r=host.getBoundingClientRect();done({x:r.left+p.x,y:r.top+p.y});};
          requestAnimationFrame(()=>requestAnimationFrame(measure));
        }),{id,isEdge});
        let point=await read();
        for(let tries=0;tries<20;tries++){const next=await read();if(Math.abs(next.x-point.x)<0.5&&Math.abs(next.y-point.y)<0.5)break;point=next;}
        await page.mouse.click(point.x,point.y,{button:'right'});
        await page.getByRole('dialog',{name:'Research actions',exact:true}).waitFor();
        const box=await page.locator('#map-context').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+1&&box.y+box.height<=(width===320?568:900)+1);
      };
      const exists=id=>page.evaluate(id=>document.querySelector('.research-graph-canvas')._cyreg.cy.getElementById(id).length>0,id);
      await rightClick(a);
      await page.getByRole('button',{name:'Edit / inspect node',exact:true}).click();
      const topDelete=page.locator('#map-selection-delete');
      assert.equal(await topDelete.isVisible(),true);
      assert.equal(await topDelete.getAttribute('aria-label'),'Delete node');
      page.once('dialog',dialog=>dialog.dismiss());await topDelete.click();assert.equal(await exists(a),true);
      await rightClick(edge,true);
      page.once('dialog',dialog=>dialog.accept());await page.locator('#map-context').getByRole('button',{name:'Delete connection',exact:true}).click();await ready();
      assert.equal(await exists(edge),false);assert.equal(await exists(a),true);assert.equal(await exists(b),true);
      await rightClick(evidence);
      await page.locator('#map-context').getByRole('button',{name:'Delete evidence',exact:true}).click();
      await page.locator('#map-status').filter({hasText:'citation from the answer'}).waitFor();assert.equal(await exists(evidence),true);
      await rightClick(a);page.once('dialog',dialog=>dialog.accept());await page.locator('#map-context').getByRole('button',{name:'Delete node',exact:true}).click();await ready();
      assert.equal(await exists(a),false);assert.equal(await exists(evidence),true);
      await rightClick(evidence);page.once('dialog',dialog=>dialog.accept());await page.locator('#map-context').getByRole('button',{name:'Delete evidence',exact:true}).click();await ready();
      assert.equal(await exists(evidence),false);assert.equal(await exists('source:'+evidence),false);
      assert.ok(app.store.get(paper.id),'Deleting map evidence never deletes the library paper');
      await rightClick('paper:'+paper.id);page.once('dialog',dialog=>dialog.accept());await page.locator('#map-context').getByRole('button',{name:'Remove paper from map',exact:true}).click();await ready();
      assert.equal(await exists('paper:'+paper.id),false);assert.ok(app.store.get(paper.id));
      await page.locator('#map-save').click();await page.locator('#map-status').filter({hasText:'saved privately'}).waitFor();
      const saved=(await(await context.request.get(origin+'/api/research/workspaces/'+workspace.id)).json()).data;
      assert.deepEqual(saved.canvas.nodes.map(n=>n.id),[b]);assert.equal(saved.canvas.edges.length,0);assert.equal(saved.findings.length,0);assert.equal(saved.paperIds.length,0);
      await page.reload();await showMap(page);await ready();await rightClick(b);await page.keyboard.press('Escape');assert.equal(await page.locator('#map-context').isVisible(),false);
      await map();const box=await page.locator('.research-graph-canvas').boundingBox();await page.mouse.click(box.x+10,box.y+10,{button:'right'});
      await page.getByRole('dialog',{name:'Create research node',exact:true}).waitFor();await page.keyboard.press('Escape');
      assert.deepEqual(errors,[]);console.log(`${width}px PASS: node/edge right-click, visible Delete, confirmation/cancel, citation safety, source preservation, save/reload, blank-canvas create and Escape`);
    } finally {await context.close();}
  }
  assert.equal(app.piService.usage.records().length,0);
} finally {await browser?.close();app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
