import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(process.env.PLAYWRIGHT_MODULE || 'playwright')).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-usability-'));
const app = await createPaperlibServer({ dataDir: dir, password: 'usability-test-password' });
let browser;
try {
  const source = await app.store.create({title:'Urban trees and drought', abstract:'Urban trees cool streets through shade and evaporation.', folders:['Urban climate'], year:'2025'});
  const match = await app.store.create({title:'Measuring street cooling', abstract:'Street cooling depends on tree shade and water availability.', folders:['Urban climate'], year:'2026'});
  for (const paper of [source, match]) app.paperAssistant.data.sessions[paper.id] = {pi:{summary:{method:['Compare tree shade and evaporative cooling with paired temperature sensors.'], results:['Cooling depends on water availability.'], fingerprint:paperFingerprint(paper), createdAt:'2026-11-01T00:00:00Z'}}};
  await app.settingsStore.createAccount({username:'another-user', role:'user', password:'another-user-password'});
  await new Promise(resolve => app.server.listen(0,'127.0.0.1',resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({headless:true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH} : {})});
  for (const [width,height,theme] of [[1440,900,'light'],[390,844,'dark'],[320,568,'light']]) {
    const context = await browser.newContext({viewport:{width,height}, colorScheme:theme});
    try {
      const call = async (route, method='GET', data) => {
        const result = await context.request.fetch(origin+route,{method, headers:{Origin:origin}, ...(data ? {data} : {})});
        assert.ok(result.ok(), `${route}: ${await result.text()}`); return (await result.json()).data;
      };
      await call('/api/session','POST',{username:'admin',password:'usability-test-password'});
      const page = await context.newPage(), errors=[]; page.setDefaultTimeout(10000);
      let onlineCalls=0;
      await page.route('**/api/plugins/*/lookup',route=>{onlineCalls++;return route.fulfill({json:{data:{candidates:[]}}});});
      page.on('pageerror',error=>errors.push(error.message));
      page.on('dialog',dialog=>dialog.accept());
      const shot = async name => { if(process.env.USABILITY_SCREENSHOTS) {await fs.mkdir(process.env.USABILITY_SCREENSHOTS,{recursive:true}); await page.screenshot({path:path.join(process.env.USABILITY_SCREENSHOTS,`${name}-${width}-${theme}.png`)});} };
      await page.goto(origin); await page.locator('.paper-title').first().waitFor();
      assert.match(await page.locator('.top-add-paper-button').innerText(),/Add paper/);
      await shot('library');
      await page.locator('#search').fill('no-matching-paper-unique'); await page.locator('#search').press('Enter');
      await page.locator('#empty-title').filter({hasText:'No papers match'}).waitFor();
      await page.waitForTimeout(1100);
      assert.equal(await page.locator('#lookup-dialog').evaluate(el=>el.open),false);
      assert.equal(onlineCalls,0,'Typing and Enter do not contact online providers');
      await page.locator('#empty-online').click(); await page.locator('#lookup-dialog').waitFor();
      assert.ok(onlineCalls>0,'Explicit online search calls the enabled providers');
      await page.locator('#close-lookup').click();
      await page.locator('#empty-reset').click(); await page.locator('.paper-title').first().waitFor();
      await page.locator('.paper-title').filter({hasText:source.title}).click();
      await page.locator('#detail-panel .detail-use .slide-menu-trigger').click(); await page.getByRole('menuitem',{name:'Related papers',exact:true}).click();
      const result = page.locator('.graph-result').first(); await result.waitFor();
      assert.match(await result.locator('.graph-result-hint').innerText(),/Similar saved descriptions/);
      await result.locator('summary').first().click();
      await result.locator('.paper-relation-preview').waitFor();
      assert.match(await result.locator('.paper-relation-preview').innerText(),/paired temperature sensors/);
      const link = result.getByRole('link',{name:'Use both in research ↗'});
      const href = await link.getAttribute('href');
      assert.deepEqual(new URL(href).searchParams.get('papers').split(',').sort(),[source.id,match.id].sort());
      await shot('connections');
      const before = (await call('/api/research/workspaces')).length;
      await page.goto(href); await showMap(page); await page.locator('[data-graph-ready=true]').waitFor();
      assert.equal((await call('/api/research/workspaces')).length,before,'Taking papers to a map does not save implicitly');
      await page.goto(origin+'/research.html'); await showMap(page); await page.locator('[data-graph-ready=true]').waitFor();
      assert.equal(await page.locator('[data-node-type]:visible').count(),4);
      await page.locator('#map-more-types').click(); assert.equal(await page.locator('[data-node-type]:visible').count(),11);
      await page.locator('#map-more-types').click();
      await shot('map-start');
      for (const title of ['Compare two explanations','Plan a research test']) {
        await page.locator('#map-help').click(); await page.getByRole('button',{name:new RegExp(title)}).click();
        assert.equal(await page.locator('#map-save-state').innerText(),'Unsaved changes');
        await page.locator('#map-save').click(); await page.locator('#map-save-state').filter({hasText:'Saved privately'}).waitFor();
        const id = new URL(page.url()).searchParams.get('id');
        const saved = await call('/api/research/workspaces/'+id);
        assert.match(saved.question,/^Example:/); assert.equal(saved.findings.length,0); assert.equal(saved.paperIds.length,0);
        assert.ok(saved.canvas.nodes.length>=4);
        if(title==='Plan a research test') assert.equal(saved.canvas.nodes.find(n=>n.type==='experiment').experimentStatus,'planned');
      }
      await page.locator('#map-step-question').click();
      await page.getByRole('textbox',{name:'Node label',exact:true}).fill('How do urban trees cool streets during drought?');
      await page.locator('#map-step-evidence').click();
      const candidates=page.getByRole('dialog',{name:'Search candidates',exact:true});
      await candidates.locator('.map-candidate-item').first().click();
      await candidates.getByRole('button',{name:'Keep as evidence',exact:true}).click();
      await page.keyboard.press('Escape');
      await page.locator('#map-step-question').click();
      const details = page.getByRole('textbox',{name:'Node details',exact:true});
      await details.fill('My unsaved recovery note');
      await page.reload(); await page.locator('#map-recovery').waitFor();
      await page.locator('#map-recovery-restore').click();
      await page.locator('#map-recovery').waitFor({state:'hidden'});
      await page.locator('#map-step-question').click();
      assert.equal(await details.inputValue(),'My unsaved recovery note');
      await page.locator('#map-save').click(); await page.locator('#map-save-state').filter({hasText:'Saved privately'}).waitFor();
      const recovered=await call('/api/research/workspaces/'+new URL(page.url()).searchParams.get('id'));
      assert.equal(recovered.findings.length,1);
      assert.equal(recovered.findings[0].evidence.state,'current');
      assert.ok(recovered.findings[0].evidence.quote,'Recovery retrieves the captured source again');
      await shot('map-example');
      await page.reload(); await showMap(page); await page.locator('[data-graph-ready=true]').waitFor();
      assert.equal(await page.locator('#map-recovery').isVisible(),false);
      await page.locator('#map-step-question').click(); await details.fill('Private recovery note for admin');
      const mapUrl=page.url();
      // A newer server revision must not be overwritten by an older browser draft.
      const id=new URL(mapUrl).searchParams.get('id');
      const current=await call('/api/research/workspaces/'+id);
      await call('/api/research/workspaces/'+id,'PATCH',{...current,question:'Changed elsewhere'});
      await page.reload(); await page.locator('#map-recovery').waitFor();
      assert.equal(await page.locator('#map-recovery-restore').isVisible(),false);
      assert.equal(await page.locator('#map-recovery-download').isVisible(),true);
      // A different account in the same tab never sees the original account's recovery.
      await call('/api/session','POST',{username:'another-user',password:'another-user-password'});
      await page.goto(origin+'/research.html'); await showMap(page); await page.locator('[data-graph-ready=true]').waitFor();
      assert.equal(await page.locator('#map-recovery').isVisible(),false);
      assert.doesNotMatch(await page.locator('body').innerText(),/Private recovery note for admin/);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow');
      assert.deepEqual(errors,[]);
      console.log(`${width}px ${theme} PASS: explicit search, connection explanation, research pair, both examples, save, recovery, revision conflict, account isolation`);
    } finally {await context.close();}
  }
  assert.equal(app.piService.usage.records().length,0,'Examples and exploration do not start paid AI work');
} finally {await browser?.close(); await app.close(); await fs.rm(dir,{recursive:true,force:true});}
