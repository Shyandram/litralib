// Discussion @mentions and "Replies to you": "@" suggests only people already in the thread, a posted
// mention is marked (and stands out for the person mentioned), and the library's "Replies to you" opens
// the paper's details on that comment, then counts it as read.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPaperlibServer} from '../src/server.mjs';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'litralib-mentions-browser-'));
const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'mentions-browser-password'});
let browser;
try {
  for(const [username,displayName,role] of [['mei','Mei','user'],['jun','Jun','editor'],['ana','Ana','user']])await app.settingsStore.createAccount({username,displayName,role,password:'mentions-member-password'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${app.server.address().port}`;
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
  const signIn = async (context, username) => {
    const page = await context.newPage();
    await page.goto(origin + "/?signin=1");
    await page.locator('#username').fill(username);
    await page.locator('#password').fill('mentions-member-password');
    // A fast server can answer before the app becomes visible.
    const [inbox] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/discussion/inbox')),
      page.locator('#login-form button[type=submit]').click(),
    ]);
    assert.equal(inbox.status(), 200);
    await page.locator('#app').waitFor({ state: 'visible' });
    return page;
  };
  const composer=page=>page.getByRole('textbox',{name:'Community comment',exact:true});
  // The paper's details in the library, with its Discussion open.
  const openDiscussion=async(page,id)=>{await page.goto(`${origin}/#paper=${id}`);await page.locator('#detail-panel .community-block').waitFor();await page.locator('#detail-panel summary.community-heading').click();await composer(page).waitFor();};
  for(const width of [1440,390]) {
    const paper=await app.store.create({title:`Mentions paper ${width}`});
    const contexts=await Promise.all([1,2].map(()=>browser.newContext({viewport:{width,height:900}})));
    try {
      const mei=await signIn(contexts[0],'mei'),jun=await signIn(contexts[1],'jun'),errors=[];
      for(const page of [mei,jun])page.on('pageerror',error=>errors.push(error.message));
      // Nothing yet: the indicator stays hidden. (This first check also starts the "new" clock.)
      assert.equal(await mei.locator('#discussion-inbox-button').isVisible(),false);
      await openDiscussion(mei,paper.id);
      await composer(mei).fill(`Is Table 2 fair at ${width}?`);await mei.getByRole('button',{name:'Post comment',exact:true}).click();
      await mei.locator('.community-comment-body').filter({hasText:`Is Table 2 fair at ${width}?`}).waitFor();
      // Jun replies; "@" offers Mei (in the thread) and nobody else (Ana never commented).
      await openDiscussion(jun,paper.id);
      await jun.locator('.community-comment').filter({hasText:`Is Table 2 fair at ${width}?`}).getByRole('button',{name:'Reply',exact:true}).click();
      await composer(jun).pressSequentially('@');
      const list=jun.getByRole('listbox',{name:'People in this discussion'});await list.waitFor();
      assert.deepEqual(await list.getByRole('option').allTextContents(),['Mei']);
      const box=await list.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width,'suggestions stay on screen');
      await composer(jun).pressSequentially('me');await composer(jun).press('Enter');
      assert.equal(await composer(jun).inputValue(),'@Mei ');assert.equal(await list.isVisible(),false);
      await composer(jun).pressSequentially('it holds for the small model.');await composer(jun).press('Control+Enter');
      const reply=jun.locator('.community-comment').filter({hasText:'it holds for the small model.'});await reply.waitFor();
      assert.equal(await reply.locator('.community-mention').textContent(),'@Mei');
      assert.equal(await reply.locator('.community-mention-you').count(),0,'only Mei sees it marked as hers');
      // Mei's library shows one new reply; opening the list reads it and links to the comment.
      await mei.goto(origin);await mei.locator('#app').waitFor({state:'visible'});
      // On a phone the library navigation opens from "Library".
      if(width<=760)await mei.locator('#mobile-library-toggle').click();
      const button=mei.locator('#discussion-inbox-button');await button.waitFor({state:'visible'});
      assert.equal(await mei.locator('#discussion-inbox-count').textContent(),'1');
      await button.click();
      const item=mei.locator('#discussion-inbox-list .discussion-inbox-item').filter({hasText:`Mentions paper ${width}`});await item.waitFor();
      assert.match(await item.textContent(),new RegExp(`Jun mentioned you.*Mentions paper ${width}.*@Mei it holds`));
      await mei.locator('#discussion-inbox-count').waitFor({state:'hidden'});
      await item.click();await mei.waitForURL(`${origin}/#paper=${paper.id}`);
      const focused=mei.locator('.community-comment.community-comment-focus');await focused.waitFor();
      assert.equal(await focused.locator('.community-mention-you').textContent(),'@Mei');
      // Read now: the count does not come back.
      const inbox=await mei.evaluate(async()=>(await (await fetch('/api/discussion/inbox')).json()).data);
      assert.equal(inbox.unread,0);assert.equal(inbox.items.length,width===1440?1:2,'earlier replies stay listed, newest first');assert.equal(inbox.items[0].paperId,paper.id);
      assert.deepEqual(errors,[]);
      console.log(`${width}px PASS: thread-only @ suggestions, keyboard choice, marked mention, Replies to you count, link to the comment, read state`);
    } finally {await Promise.all(contexts.map(context=>context.close()));}
  }
} finally {await browser?.close();app.piService.invalidate();app.slidesService.invalidate();app.server.closeAllConnections();if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
