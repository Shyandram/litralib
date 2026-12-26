import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPaperlibServer} from '../src/server.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pi-model-ui-'));
const piAgentDir=path.join(dir,'pi');await fs.mkdir(piAgentDir);
const piAuth=JSON.stringify({anthropic:{type:'api_key',key:'fixture-model-ui-secret'}});
await fs.writeFile(path.join(piAgentDir,'auth.json'),piAuth,{mode:0o600});
const calls=[];
const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',piAgentDir,password:'pi-model-ui-password',aiConnectionOptions:{catalog:async()=>[{id:'anthropic',name:'Anthropic',models:[{id:'claude-haiku-5-5',name:'Haiku'}]}]},piOptions:{
  sourceReader:async()=>({text:'A documented source-based result.',source:{kind:'arxiv-html'}}),
  runner:async({config})=>{calls.push(config.piConnectionModel());assert.equal(config.resolvePiConnection().credential.key,'fixture-model-ui-secret');return{...config.piConnectionModel(),tokens:{totalTokens:1900},answer:JSON.stringify({tldr:'A documented result.',method:['Source-based method'],limitations:['Limited evidence']})};},
}});
let browser;
try{
  const paper=await app.store.create({title:'Model choice browser paper',arxiv:'2601.12345'});
  app.settingsStore.data.piInsightsShared=true;await app.settingsStore.persist();
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${app.server.address().port}`;
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
  for(const width of [1440,390,320])for(const role of ['user-pro','editor-pro']){
    const username=role+'-'+width, account=await app.settingsStore.createAccount({username,role,password:'pi-model-browser-password'});
    const context=await browser.newContext({viewport:{width,height:width===320?568:900}});
    try{
      assert.equal((await context.request.post(origin+'/api/session',{data:{username,password:'pi-model-browser-password'}})).status(),200);
      const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin+'/#paper='+paper.id);await page.locator('#app').waitFor({state:'visible'});await page.locator('.pi-block').waitFor();
      const openSettings=async()=>{if(width<760){if(await page.locator('#close-detail').isVisible())await page.locator('#close-detail').click();await page.locator('#mobile-library-toggle').click();}await page.locator('#settings-button').click();await page.locator('[data-settings-category=pi]').click();};
      await openSettings();
      const settings=page.locator('#pi-model-choice-settings').getByRole('combobox',{name:'Model for insights, questions and slides',exact:true});
      await settings.waitFor();await settings.selectOption('haiku');
      assert.equal(await page.locator('[data-settings-category=ai]').isVisible(),false,'Pro accounts cannot manage provider keys');
      await page.locator('#close-settings').click();
      if(width<760){await page.goto(origin+'/#paper='+paper.id);await page.locator('.pi-block').waitFor();}
      const section=page.locator('.pi-block');await section.locator(':scope > summary').click();
      const picker=section.getByRole('combobox',{name:'Model for insights, questions and slides',exact:true});
      assert.equal(await picker.inputValue(),'haiku');
      const start=section.getByRole('button',{name:/^(Re)?[Gg]enerate essentials$/});
      const request=page.waitForRequest(request=>request.url().endsWith('/api/papers/'+paper.id+'/pi')&&request.method()==='POST');
      await start.click();assert.equal((await request).postDataJSON().modelChoice,'haiku');
      await page.waitForFunction(()=>document.querySelector('.pi-block .pi-source')?.textContent.includes('claude-haiku-5-5'));
      await section.getByText('Insights · ~1,900 tokens (1 run)', { exact: false }).waitFor();
      assert.equal(app.piService.usage.overview(account.id).used,1);
      await picker.selectOption('luna');
      await section.getByText('No measured runs for this model yet', { exact: true }).waitFor();
      // Request wiring only: PDF rendering/model receipts are verified by the slide API tests.
      await page.route('**/api/papers/'+paper.id+'/generated-slides',route=>route.request().method()==='POST'?route.fulfill({status:202,contentType:'application/json',body:JSON.stringify({data:{id:'slide-ui-fixture',status:'completed'}})}):route.continue());
      const slides=section.locator('.generated-slides-section');await section.getByRole('tab',{name:'Slides',exact:true}).click();
      const slideRequest=page.waitForRequest(request=>request.url().endsWith('/api/papers/'+paper.id+'/generated-slides')&&request.method()==='POST');
      await slides.getByRole('button',{name:'Generate PDF',exact:true}).click();
      assert.equal((await slideRequest).postDataJSON().modelChoice,'luna','Slides use the same model selector');
      await page.reload();await page.locator('.pi-block').waitFor();await page.locator('.pi-block > summary').click();
      const restored=page.locator('.pi-block').getByRole('combobox',{name:'Model for insights, questions and slides',exact:true});
      await page.waitForFunction(()=>document.querySelector('.pi-block .pi-model-choice select')?.value==='luna');
      assert.equal(await restored.inputValue(),'luna');
      await openSettings();assert.equal(await settings.inputValue(),'luna');
      const overflow=await page.locator('#pi-model-choice-settings').evaluate(el=>[el,...el.querySelectorAll('*')].some(n=>n.getClientRects().length&&n.scrollWidth>n.clientWidth+2));assert.equal(overflow,false);
      assert.doesNotMatch(await page.content(),/fixture-model-ui-secret/);assert.doesNotMatch(await page.evaluate(()=>JSON.stringify({...localStorage})),/fixture-model-ui-secret/);
      assert.deepEqual(errors,[]);console.log(`${width}px ${role} PASS: settings/sidebar sync, Haiku request, Luna preference restore, quota and no admin credentials`);
    }finally{await context.close();}
  }
  assert.equal(calls.length,6);
  assert.equal(await fs.readFile(path.join(piAgentDir,'auth.json'),'utf8'),piAuth);
  await assert.rejects(fs.stat(app.aiConnection.file),{code:'ENOENT'});
}finally{await browser?.close();app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
