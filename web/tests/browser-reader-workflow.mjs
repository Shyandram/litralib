// Reading workflow regressions, using temporary data and locally served PDFs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createPaperlibServer } from '../src/server.mjs';
import { OnlinePdfReader, fetchPublicPdf } from '../src/online-pdf.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-reading-workflow-'));
const refused = 'https://openreview.net/pdf?id=ForestStudy';
const onlinePdfReader = new OnlinePdfReader({
  fetchPdf: async url => url !== refused ? readerTestPdf({ figures: true }) : fetchPublicPdf(url, {
    responseImpl: async () => Object.assign(Readable.from(['private provider detail']), {
      statusCode: 403, headers: { 'content-type': 'text/html' },
    }),
  }),
});
const app = await createPaperlibServer({ dataDir:dir, pdfDir:dir+'/pdfs', password:'reader-workflow-password', onlinePdfReader });
let browser;
try {
  const paper = await app.store.create({title:'Reading research: from paper to understanding',authors:'Ada; Lin',year:'2026',arxiv:'2099.00001',url:'https://openreview.net/forum?id=ForestStudy'});
  await fs.mkdir(dir+'/pdfs',{recursive:true});
  for(const kind of ['pdf','slides']) { await fs.writeFile(dir+'/pdfs/'+kind+'.pdf',readerTestPdf({figures:true})); paper[kind]={storedName:kind+'.pdf',name:kind+'.pdf',size:readerTestPdf({figures:true}).length,uploadedAt:'2026-10-17'}; }
  await app.store.persist(); await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
  const origin=`http://127.0.0.1:${app.server.address().port}`;
  for(const width of (process.env.READER_WORKFLOW_WIDTHS ? process.env.READER_WORKFLOW_WIDTHS.split(',').map(Number) : [1440,1024,390,320])) {
    const context=await browser.newContext({viewport:{width,height:900}});
    try {
      const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin + "/?signin=1");await page.locator('#username').fill('admin');await page.locator('#password').fill('reader-workflow-password');await page.locator('#login-form button[type=submit]').click();await page.locator('#app').waitFor({state:'visible'});
      await page.locator('.paper-title').first().click();
      const ready=async()=>{await page.locator('.reader-message').waitFor({state:'hidden',timeout:20000});await page.locator('.reader-viewer-container canvas').first().waitFor();};
      // The details have one Read (the paper's first copy); the reader's Document list opens the online copy.
      await page.getByRole('button',{name:'Read PDF',exact:true}).click();await ready();
      await page.route('**/online-pdf?source=arxiv',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'The source is temporarily unavailable.'}})}),{times:1});
      await page.locator('.reader-more > summary').click();await page.locator('.reader-source').selectOption('online:arxiv');
      await page.locator('.reader-error').waitFor();await page.getByRole('button',{name:'Retry opening this document'}).click();
      await ready();assert.equal(await page.locator('.reader-find').isVisible(),false);assert.equal(await page.locator('.reader-more').getAttribute('open'),null);
      if(process.env.READER_SCREENSHOT_DIR)await page.screenshot({path:`${process.env.READER_SCREENSHOT_DIR}/reader-workspace-${width}.png`});
      await page.getByRole('button',{name:'Toggle focus reading'}).click();
      await page.waitForFunction(()=>document.querySelector('#app').classList.contains('reader-focused'));
      const focusSize=await page.locator('#reader-host').boundingBox();assert.ok(focusSize.width>=width-2,`${width}px focus width`);assert.ok(focusSize.y>=-1&&focusSize.y+focusSize.height<=901,`${width}px focus height`);
      if(process.env.READER_SCREENSHOT_DIR)await page.screenshot({path:`${process.env.READER_SCREENSHOT_DIR}/reader-focus-${width}.png`});
      const switchSource=async value=>{await page.locator('.reader-more > summary').click();await page.locator('.reader-source').selectOption(value);await ready();};
      await switchSource('pdf');assert.equal(await page.getByRole('button',{name:'Toggle focus reading'}).getAttribute('aria-pressed'),'true');assert.match(await page.locator('.reader-heading p').innerText(),/Paper PDF/);
      await page.locator('.reader-dialog').focus();await page.keyboard.press('Control+f');await page.locator('.reader-find input').fill('Research reading');
      await page.waitForFunction(()=>/[1-9]\d*\/[1-9]/.test(document.querySelector('.reader-find-status').textContent));
      await page.locator('.reader-find input').press('Enter');await page.waitForFunction(()=>document.querySelector('.reader-page-input').value==='2');
      await page.keyboard.press('Escape');assert.equal(await page.locator('.reader-find').isVisible(),false);assert.equal(await page.locator('#reader-host').isVisible(),true);
      await page.getByRole('button',{name:'Toggle document outline'}).click();await page.getByRole('button',{name:'Conclusion',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.reader-page-input').value==='3');
      if(width<=700)assert.equal(await page.locator('.reader-outline').isVisible(),false);
      if(await page.locator('.reader-outline').isVisible())await page.getByRole('button',{name:'Close document outline'}).click();
      // Closing the outline resizes Fit width asynchronously; navigate after the linked page has settled.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await page.waitForFunction(()=>document.querySelector('.reader-page-input').value==='3');
      await page.locator('.reader-viewer-container').focus();await page.keyboard.press('ArrowLeft');await page.waitForFunction(()=>document.querySelector('.reader-page-input').value==='2');
      await page.keyboard.press('g');assert.equal(await page.locator('.reader-page-input').evaluate(el=>el===document.activeElement),true);
      await page.locator('.reader-zoom').selectOption('1.5');await page.locator('.reader-page-input').fill('2');await page.locator('.reader-page-input').dispatchEvent('change');await page.locator('.page[data-page-number="2"] canvas').waitFor();
      // Let the zoomed layout paint before simulating the user's next reading scroll.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await page.evaluate(()=>{const container=document.querySelector('.reader-viewer-container'),rect=document.querySelector('.page[data-page-number="2"]').getBoundingClientRect();container.scrollTop+=rect.top-container.getBoundingClientRect().top+rect.height*.3;});
      await page.waitForFunction(id=>Object.keys(localStorage).filter(key=>key.includes(id+':pdf:')).some(key=>{const state=JSON.parse(localStorage.getItem(key));return state.page===2&&Math.abs(state.offset-.3)<.03;}),paper.id);
      await page.getByRole('button',{name:'Close reader and return to library'}).click();assert.equal(await page.locator('#app').evaluate(el=>el.classList.contains('reader-focused')),false);
      if(!await page.locator('#detail-panel').isVisible())await page.locator('.paper-title').first().click();
      await page.getByRole('button',{name:'Read PDF',exact:true}).click();await ready();assert.equal(await page.locator('.reader-page-input').inputValue(),'2');assert.equal(await page.locator('.reader-zoom').inputValue(),'1.5');
      await page.waitForFunction(()=>{const c=document.querySelector('.reader-viewer-container'),p=document.querySelector('.page[data-page-number="2"]');return p&&Math.abs((c.getBoundingClientRect().top-p.getBoundingClientRect().top)/p.getBoundingClientRect().height-.3)<.08;});
      await page.locator('.reader-more > summary').click();await page.getByRole('button',{name:'Start reading from the first page'}).click();await page.waitForFunction(()=>document.querySelector('.reader-page-input').value==='1');
      await switchSource('slides');assert.equal(await page.locator('.reader-zoom').inputValue(),'page-fit');
      await page.locator('.reader-more > summary').click();
      await page.locator('.reader-source').selectOption('online:official');
      const failure = page.locator('.reader-error');
      await failure.waitFor();
      assert.match(await failure.innerText(), /denied access from the library server/);
      assert.doesNotMatch(await failure.innerText(), /private provider detail/);
      assert.equal(await failure.getByRole('button', { name: /Retry/ }).count(), 0);
      const direct = failure.getByRole('link', { name: /Open original/ });
      assert.ok(await direct.isVisible());
      assert.equal(await direct.getAttribute('href'), refused);
      assert.equal(await direct.getAttribute('target'), '_blank');
      assert.equal(await direct.getAttribute('rel'), 'noopener noreferrer');
      await page.getByRole('button',{name:'Close reader and return to library'}).click();assert.equal(await page.locator('#library-list-view').isVisible(),true);
      assert.deepEqual(errors,[]);console.log(`${width}px PASS: retry, focus, source switching, find, outline, keyboard, precise resume, fit-page slides and cleanup`);
    } finally {await context.close();}
  }
} finally {await browser?.close();app.piService.invalidate();app.server.closeAllConnections();if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
