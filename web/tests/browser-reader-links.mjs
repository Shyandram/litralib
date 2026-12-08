// Exercise real PDF annotation links, named destinations and URL detection.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { OnlinePdfReader } from '../src/online-pdf.mjs';
import { readerReferencePdf } from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-reader-links-'));
const bytes = readerReferencePdf();
const app = await createPaperlibServer({ dataDir:dir, pdfDir:dir+'/pdfs', password:'reader-links-password', onlinePdfReader:new OnlinePdfReader({fetchPdf:async()=>bytes}) });
let browser;
try {
  const paper = await app.store.create({title:'Reading with references',arxiv:'1706.03762'});
  await fs.mkdir(dir+'/pdfs',{recursive:true});await fs.writeFile(dir+'/pdfs/links.pdf',bytes);
  paper.pdf={storedName:'links.pdf',name:'links.pdf',size:bytes.length,uploadedAt:'2026-10-17'};
  await app.store.persist();await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true});
  for(const width of [1440,390,320]) {
    const context=await browser.newContext({viewport:{width,height:900}});
    try {
      const page=await context.newPage(), errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.goto(`http://127.0.0.1:${app.server.address().port}/?signin=1`);
      await page.locator('#username').fill('admin');await page.locator('#password').fill('reader-links-password');await page.locator('#login-form button[type=submit]').click();
      await page.locator('#app').waitFor({state:'visible'});await page.locator('.paper-title').filter({hasText:'Reading with references'}).click();await page.getByRole('button',{name:'Read PDF',exact:true}).click();
      await page.locator('.reader-message').waitFor({state:'hidden'});
      const citation=page.locator('.page[data-page-number="1"] .linkAnnotation[data-internal-link] a');
      await citation.waitFor();
      const hash=await page.evaluate(()=>location.hash);
      const plain=page.locator('.page[data-page-number="1"] .linkAnnotation a[href="https://example.org/plain"]');
      await plain.waitFor();assert.equal(await plain.getAttribute('target'),'_blank');
      assert.equal(await page.locator('.linkAnnotation a[href="https://example.org/publisher"]').getAttribute('target'),'_blank');
      // Compare links with the actual rendered canvas, not the text layer: both
      // overlay layers can share a coordinate bug while the PDF itself is scaled differently.
      for(const scale of ['page-width','1','1.5','2','page-fit']) {
        await page.locator('.reader-zoom').selectOption(scale);
        await citation.scrollIntoViewIfNeeded();
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const geometry=await citation.evaluate(link=>{
          const page=link.closest('.page'),canvas=page.querySelector('canvas').getBoundingClientRect(),box=link.getBoundingClientRect();
          const expected={left:canvas.left+299/612*canvas.width,top:canvas.top+(792-582)/792*canvas.height,width:18/612*canvas.width,height:15/792*canvas.height};
          const hit=document.elementFromPoint(expected.left+expected.width/2,expected.top+expected.height/2);
          return {expected,actual:{left:box.left,top:box.top,width:box.width,height:box.height},hit:hit?.closest('a')?.dataset.elementId,pageBoxSizing:getComputedStyle(page).boxSizing};
        });
        for(const edge of ['left','top','width','height']) assert.ok(Math.abs(geometry.actual[edge]-geometry.expected[edge])<1.5,`${width}px ${scale}: citation ${edge} must match the PDF canvas: ${JSON.stringify(geometry)}`);
        assert.equal(geometry.hit,'10R',`${width}px ${scale}: the painted citation must be clickable`);
      }
      await page.locator('.reader-zoom').selectOption('page-width');
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const originScroll=await page.locator('.reader-viewer-container').evaluate(el=>el.scrollTop);
      await citation.click();
      const preview=page.getByRole('dialog',{name:'PDF reference preview'});
      await preview.waitFor();await page.getByRole('button',{name:'Go to reference',exact:true}).waitFor();
      await page.waitForFunction(()=>document.querySelector('.reader-reference-copy').textContent.includes('A precise reference destination'));
      const excerpt=await page.locator('.reader-reference-copy').innerText();
      assert.match(excerpt,/Ada Reader/);assert.doesNotMatch(excerpt,/Another reference|different reference/);
      assert.equal(await page.locator('.reader-reference-copy a').getAttribute('href'),'https://doi.org/10.1234/reader');
      assert.equal(await page.locator('.reader-page-input').inputValue(),'1');
      assert.ok(Math.abs(await page.locator('.reader-viewer-container').evaluate(el=>el.scrollTop)-originScroll)<4,`scroll should return to ${originScroll}, got ${await page.locator('.reader-viewer-container').evaluate(el=>el.scrollTop)}`);
      const box=await preview.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+1,`${width}px reference preview fits`);
      if(process.env.READER_SCREENSHOT_DIR)await page.screenshot({path:`${process.env.READER_SCREENSHOT_DIR}/reference-preview-${width}.png`});
      await page.getByRole('button',{name:'Go to reference',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.reader-page-input').value==='3');
      const marker=page.locator('.reader-reference-marker');await marker.waitFor();
      assert.ok(await marker.evaluate(el=>{const c=document.querySelector('.reader-viewer-container').getBoundingClientRect(),r=el.getBoundingClientRect();return r.top>=c.top-2&&r.bottom<=c.bottom+2;}),'exact reference destination is visible');
      assert.equal(await page.locator('.reader-zoom').inputValue(),'page-width');
      await page.getByRole('button',{name:'← Back to reading',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.reader-page-input').value==='1');
      assert.ok(Math.abs(await page.locator('.reader-viewer-container').evaluate(el=>el.scrollTop)-originScroll)<4,`scroll should return to ${originScroll}, got ${await page.locator('.reader-viewer-container').evaluate(el=>el.scrollTop)}`);
      assert.equal(await page.evaluate(()=>location.hash),hash);
      await citation.click();await preview.waitFor();await page.keyboard.press('Escape');
      assert.equal(await preview.isVisible(),false);assert.equal(await page.locator('.reader-dialog').isVisible(),true);
      await page.locator('.reader-more > summary').click();await page.getByRole('button',{name:'Open paper insights and agent tools'}).click();
      assert.equal(await page.locator('.pi-block').getAttribute('open'),'');
      assert.equal(await page.locator('.reader-page-input').inputValue(),'1');
      await page.getByRole('button',{name:'Close details',exact:true}).click();
      await page.getByRole('button',{name:'Close reader and return to library'}).click();
      assert.equal(await page.locator('.reader-reference-preview').count(),0);
      if(width===1440) {
        await app.store.create({title:'CVF online agents without an upload',url:'https://openaccess.thecvf.com/content/CVPR2024/html/Reader_Test_CVPR_2024_paper.html'});
        await page.reload();await page.locator('.paper-title').filter({hasText:'CVF online agents without an upload'}).click();
        await page.getByRole('button',{name:'Read online',exact:true}).click();await page.locator('.reader-message').waitFor({state:'hidden'});
        await page.locator('.reader-more > summary').click();await page.getByRole('button',{name:'Open paper insights and agent tools'}).click();
        await page.waitForFunction(()=>!document.querySelector('.pi-block .assistant-controls button').disabled);
        assert.match(await page.locator('.pi-block').innerText(),/No PDF upload is needed/);
        await page.getByText('Ask a private question',{exact:true}).click();
        assert.equal(await page.getByRole('button',{name:'Ask Pi',exact:true}).isEnabled(),true);
      }
      console.log(`${width}px PASS: citation preview, exact destination, return position, embedded/plain URLs, insights entry and cleanup`);
      assert.deepEqual(errors,[]);
    } finally {await context.close();}
  }
} finally {await browser?.close();app.piService.invalidate();app.server.closeAllConnections();if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
