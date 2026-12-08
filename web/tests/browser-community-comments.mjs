import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPaperlibServer} from '../src/server.mjs';
import {readerTestPdf} from './fixtures/reader-pdf.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'litralib-community-browser-'));
const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'community-browser-password'});
let browser;
try {
 for(const [username,displayName,role] of [['mei','Mei','user'],['jun','Jun','editor'],['guest','Visitor','visitor']])await app.settingsStore.createAccount({username,displayName,role,password:'community-member-password'});
 await fs.mkdir(dir+'/pdfs',{recursive:true});await fs.writeFile(dir+'/pdfs/paper.pdf',readerTestPdf());await fs.writeFile(dir+'/pdfs/slides.pdf',readerTestPdf());
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const origin=`http://127.0.0.1:${app.server.address().port}`;
 browser=await chromium.launch({headless:true});
 const signIn=async(context,username)=>{const page=await context.newPage();await page.goto(origin + "/?signin=1");await page.locator('#username').fill(username);await page.locator('#password').fill('community-member-password');await page.locator('#login-form button[type=submit]').click();await page.locator('#app').waitFor({state:'visible'});return page;};
 const select=async(page,title)=>{await page.locator('.paper-title').filter({hasText:title}).click();await page.locator('.community-block').waitFor();};
 const open=async page=>{await page.locator('.community-block > summary').click();await page.locator('.community-form').waitFor({state:'visible'});};
 const post=async(page,body)=>{await page.getByRole('textbox',{name:'Community comment',exact:true}).fill(body);await page.getByRole('button',{name:'Post comment',exact:true}).click();await page.locator('.community-comment-body').filter({hasText:body}).waitFor();};
 for(const width of [1440,390,320]) {
  const paper=await app.store.create({title:`Community reader ${width}`,arxiv:'1706.03762'});paper.pdf={storedName:'paper.pdf',name:'paper.pdf',size:readerTestPdf().length};paper.slides={storedName:'slides.pdf',name:'slides.pdf',size:readerTestPdf().length};await app.store.persist();
  const contexts=await Promise.all([1,2,3].map(()=>browser.newContext({viewport:{width,height:900}})));
  try {
   const page=await signIn(contexts[0],'mei'),errors=[];page.on('pageerror',error=>errors.push(error.message));
   let reads=0;page.on('request',request=>{if(request.method()==='GET'&&request.url().includes('/comments'))reads++;});
   await select(page,paper.title);assert.equal(reads,0,'collapsed discussions load on demand');await open(page);
   assert.equal(await page.getByRole('button',{name:'Post comment',exact:true}).isEnabled(),false,'empty comments cannot be sent');
   const body=`Community message ${width} <img src=x onerror=alert(1)>`;
   await post(page,body);assert.equal(await page.locator('.community-comment-body img').count(),0);assert.equal(await page.getByRole('button',{name:'Post comment',exact:true}).isEnabled(),false);
   const other=await signIn(contexts[1],'jun');await select(other,paper.title);await open(other);
   assert.equal(await other.locator('.community-comment').filter({hasText:body}).getByRole('button',{name:'Edit',exact:true}).count(),0);
   assert.equal(await other.locator('.community-comment').filter({hasText:body}).getByLabel('Comment actions',{exact:true}).count(),0);
   await other.locator('.community-comment').filter({hasText:body}).getByRole('button',{name:'Reply',exact:true}).click();
   await other.getByRole('textbox',{name:'Community comment',exact:true}).fill(`Reply from Jun ${width}`);await other.getByRole('textbox',{name:'Community comment',exact:true}).press('Control+Enter');await other.locator('.community-comment-body').filter({hasText:`Reply from Jun ${width}`}).waitFor();
   await page.locator('.community-tools').getByRole('button',{name:'Refresh',exact:true}).click();await page.locator('.community-comment-body').filter({hasText:`Reply from Jun ${width}`}).waitFor();
   const original=page.locator('.community-comment').filter({has:page.locator('.community-comment-body').filter({hasText:body})});
   assert.equal(await original.getByRole('button',{name:'Edit',exact:true}).isVisible(),false,'edit is tucked into the actions menu');
   await original.getByLabel('Comment actions',{exact:true}).click();await page.keyboard.press('Escape');assert.equal(await original.getByRole('button',{name:'Edit',exact:true}).isVisible(),false);
   await original.getByLabel('Comment actions',{exact:true}).click();await original.getByRole('button',{name:'Edit',exact:true}).click();await page.getByRole('textbox',{name:'Community comment',exact:true}).fill(`Edited message ${width}`);await page.getByRole('button',{name:'Save changes',exact:true}).click();await page.locator('.community-comment-body').filter({hasText:`Edited message ${width}`}).waitFor();
   await page.getByRole('tab',{name:'Uploaded slides',exact:true}).click();await page.locator('.community-empty').waitFor({state:'visible'});await post(page,`Slide comment ${width}`);
   await page.getByRole('tab',{name:'Paper',exact:true}).click();await page.locator('.community-comment-body').filter({hasText:`Edited message ${width}`}).waitFor();assert.equal(await page.locator('.community-comment-body').filter({hasText:`Slide comment ${width}`}).count(),0);
   await page.getByRole('button',{name:'Read PDF',exact:true}).click();await page.locator('.reader-message').waitFor({state:'hidden'});await page.locator('.reader-more > summary').click();await page.locator('.reader-source').selectOption('slides');await page.locator('.reader-message').waitFor({state:'hidden'});
   await page.locator('.reader-page-input').fill('2');await page.locator('.reader-page-input').press('Enter');
   const discussion=page.getByRole('button',{name:'Open community discussion',exact:true});await discussion.waitFor({state:'visible'});
   const discussionBox=await discussion.boundingBox();assert.ok(discussionBox.x>=0&&discussionBox.x+discussionBox.width<=width,'reader discussion icon stays within the viewport');
   assert.equal(await discussion.locator('svg').count(),1);await discussion.click();
   await page.locator('.community-comment-body').filter({hasText:`Slide comment ${width}`}).waitFor();assert.equal(await page.getByRole('tab',{name:'Uploaded slides',exact:true}).getAttribute('aria-selected'),'true');assert.equal(await page.locator('.reader-page-input').inputValue(),'2');
   assert.equal(await page.locator('.community-panel').evaluate(panel=>panel.scrollWidth<=panel.clientWidth+1),true,'discussion controls fit their panel');
   if(process.env.COMMUNITY_SCREENSHOT_DIR)await page.screenshot({path:`${process.env.COMMUNITY_SCREENSHOT_DIR}/community-slides-${width}.png`});
   await page.getByRole('button',{name:'Close details',exact:true}).click();
   if(process.env.COMMUNITY_SCREENSHOT_DIR)await page.screenshot({path:`${process.env.COMMUNITY_SCREENSHOT_DIR}/community-reader-${width}.png`});
   await page.getByRole('button',{name:'Close reader and return to library',exact:true}).click();
   if(!await page.locator('#detail-panel').isVisible())await select(page,paper.title);
   await open(page);await page.locator('.community-comment-body').filter({hasText:`Edited message ${width}`}).waitFor();
   const own=page.locator('.community-comment').filter({hasText:`Edited message ${width}`}).filter({has:page.locator('.community-comment-body').filter({hasText:`Edited message ${width}`})});
   await own.getByLabel('Comment actions',{exact:true}).click();await own.getByRole('button',{name:'Delete',exact:true}).click();await own.getByRole('button',{name:'Confirm delete',exact:true}).click();await page.locator('.community-comment-body').filter({hasText:'This comment was removed.'}).waitFor();assert.equal(await page.locator('.community-comment-body').filter({hasText:`Reply from Jun ${width}`}).count(),1);
   const visitor=await signIn(contexts[2],'guest');await select(visitor,paper.title);await visitor.locator('.community-block > summary').click();await visitor.locator('.community-comment-body').filter({hasText:`Reply from Jun ${width}`}).waitFor();assert.equal(await visitor.getByRole('tab').count(),0);assert.equal(await visitor.locator('.community-form').isVisible(),false);
   assert.deepEqual(errors,[]);console.log(`${width}px PASS: community posting, literal text safety, cross-account replies, edit/delete, isolated slide thread, reader entry, persistence and read-only visitor`);
  } finally {await Promise.all(contexts.map(context=>context.close()));}
 }
} finally {await browser?.close();app.piService.invalidate();app.slidesService.invalidate();app.server.closeAllConnections();if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
