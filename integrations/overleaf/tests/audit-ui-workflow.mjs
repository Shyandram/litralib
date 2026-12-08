// Actual native review dialog acceptance, called only on the fresh API fixture project.
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import path from 'node:path'
import {createAuditStore} from '../module/audit/store.mjs'
import {transactionRequestDigest} from '../module/audit/transaction-identity.mjs'
import { openReviewTool } from './fixture-browser.mjs'
export async function exerciseAuditUI({page,owner,reader,row,store,scope,projectUrl,baseUrl,read,csrf,docId,before,after,repair,mongo,BSON,operationIds}){
  const hash=value=>createHash('sha256').update(value).digest('hex'),errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const dialog=()=>page.getByRole('dialog',{name:'Check bibliography',exact:true}),rows=()=>dialog().getByRole('list',{name:'Bibliography entries'}).locator(':scope > li'),review=()=>rows().filter({has:page.getByRole('heading',{name:'key',exact:true})}).getByRole('region',{name:'Saved reference review'})
  const external=()=>page.getByRole('dialog').filter({hasText:'Document Updated Externally'})
  async function dismissExternal(){if(await external().isVisible()){await external().getByRole('button',{name:'OK',exact:true}).click();await external().waitFor({state:'hidden'})}}
  async function open(){await openReviewTool(page,'bibliography');await dialog().waitFor();await dialog().getByText('Loading your saved reviews…',{exact:true}).waitFor({state:'hidden'});await review().waitFor()}
  async function waitSource(text){await page.waitForFunction(value=>document.querySelector('.cm-content')?.textContent?.includes(value),text)}
  async function currentRow(){const response=await owner.request.get(projectUrl+'/litralib/audit');assert.equal(response.status(),200);const saved=(await response.json()).entries.find(value=>value.id===row.id);for(const op of [saved.operation,saved.previousOperation])if(op?.id)operationIds.push(op.id);return saved}
  async function expectChange(label,button){await review().getByRole('button',{name:button,exact:true}).click();await review().getByText(label,{exact:true}).waitFor();assert.equal(await external().isVisible(),false);await currentRow()}
  await page.goto(projectUrl);await page.locator('.cm-content').first().waitFor();await page.getByRole('treeitem',{name:'refs.bib',exact:true}).dblclick();await waitSource('journal={Old}')
  const original=(await read()).lines.join('\n')
  await open();assert.equal(await review().getByRole('button',{name:'Apply metadata changes',exact:true}).isDisabled(),true)
  await review().getByText('Metadata preview',{exact:true}).click();await review().getByRole('button',{name:'Apply metadata changes',exact:true}).waitFor({state:'visible'})
  await page.waitForFunction(()=>[...document.querySelectorAll('.writer-audit-result button')].some(button=>button.textContent==='Apply metadata changes'&&!button.disabled))
  await review().getByRole('button',{name:'Apply metadata changes',exact:true}).focus();await page.keyboard.press('Enter')
  await review().getByText('Applied to bibliography',{exact:true}).waitFor();await waitSource('journal={New}');assert.equal((await read()).lines.join('\n'),original.replace(before,after));assert.equal(await external().isVisible(),false)
  await currentRow();await expectChange('Change undone','Undo this change');assert.equal((await read()).lines.join('\n'),original)
  await page.reload();await page.locator('.cm-content').first().waitFor();await open();await review().getByText('Change undone',{exact:true}).waitFor()
  await review().getByText('Separate local cleanup preview',{exact:true}).click();await expectChange('Applied to bibliography','Apply local cleanup');assert.equal((await read()).lines.join('\n'),original.replace(before,repair.after))
  await expectChange('Change undone','Undo this change');assert.equal((await read()).lines.join('\n'),original)
  console.log('Actual UI preview-gated keyboard apply, exact undo, private reload and separate local cleanup passed without an own-update warning')
  const all=rows();await all.first().focus();await page.keyboard.press('Alt+ArrowDown');assert.equal(await all.nth(1).evaluate(node=>node===document.activeElement),true);await page.keyboard.press('Alt+ArrowUp');assert.equal(await all.first().evaluate(node=>node===document.activeElement),true)
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  for(const button of await review().getByRole('button').all())if(await button.isVisible())assert.ok((await button.boundingBox()).height>=44)
  await page.screenshot({path:path.join(process.argv[2],'writer-audit-apply-mobile.png')});await page.setViewportSize({width:1440,height:1000})
  console.log('Actual review queue keyboard focus and phone action geometry passed')
  // A genuine unrelated native edit must retain the existing warning.
  const source=await read(),later=source.lines.join('\n')+'\n% unrelated external fixture update'
  const response=await fetch('http://127.0.0.1:18323/project/'+scope.projectId+'/doc/'+docId+'/litralib-cas',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lines:later.split('\n'),source:'fixture',user_id:scope.userId,expectedVersion:source.version})});assert.equal(response.status,200);await response.body?.cancel()
  await external().waitFor();await dismissExternal();assert.ok((await read()).lines.join('\n').includes('unrelated external fixture update'))
  console.log('An unrelated external native edit still shows its normal warning')
  await dialog().getByRole('button',{name:'Close bibliography check',exact:true}).click()
  // Deliberately leave the web intent pending after a proven native commit.
  const saved=await currentRow(),snapshot=await read(),text=snapshot.lines.join('\n'),operationId=randomUUID();operationIds.push(operationId)
  const documents=[{id:docId,path:'refs.bib'}],limited=[],request={operationId,userId:scope.userId,documentId:docId,kind:'apply',manifestRevision:hash(JSON.stringify({documents,limited})),documents:[{id:docId,version:snapshot.version,hash:hash(text)}],entry:{key:'key',from:0,before,after,variant:'metadata'}}
  await store.claimOperation(scope,{recordId:row.id,expectedRevision:saved.revision,operation:{id:operationId,kind:'apply',variant:'metadata',expectedVersion:snapshot.version,beforeHash:hash(before),afterHash:hash(after),requestDigest:transactionRequestDigest(scope.projectId,request),beforeDocumentHash:hash(text),afterDocumentHash:hash(text.replace(before,after))}})
  const committed=await fetch('http://127.0.0.1:18323/project/'+scope.projectId+'/litralib/bibliography-transaction',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});assert.equal((await committed.json()).phase,'applied')
  await external().waitFor();await dismissExternal();await page.reload();await page.locator('.cm-content').first().waitFor();await open()
  const version=(await read()).version;await dialog().getByRole('button',{name:'Check status for key',exact:true}).click();await review().getByText('Applied to bibliography',{exact:true}).waitFor();assert.equal((await read()).version,version)
  await expectChange('Change undone','Undo this change')
  console.log('Actual UI recovers a persisted interrupted operation after reload without another edit')
  const peopleId=JSON.parse(await reader.page.locator('meta[name="ol-user"]').getAttribute('content')).id
  const personalStore=createAuditStore({collection:mongo.db().collection('litralibAuditReports'),documentBytes:BSON.calculateObjectSize,authorize:async candidate=>candidate.projectId===scope.projectId&&candidate.userId===peopleId})
  await personalStore.saveResult({projectId:scope.projectId,userId:peopleId},{entry:{documentId:docId,key:'key',from:0,sourceVersion:(await read()).version,before},result:row.result,expectedRevision:0})
  await openReviewTool(reader.page,'bibliography');const readerDialog=reader.page.getByRole('dialog',{name:'Check bibliography',exact:true});await readerDialog.getByText('Loading your saved reviews…',{exact:true}).waitFor({state:'hidden'});const readerReview=readerDialog.getByRole('region',{name:'Saved reference review'});await readerReview.getByText('Metadata preview',{exact:true}).click();assert.equal(await readerReview.getByRole('button',{name:'Apply metadata changes',exact:true}).isDisabled(),true);assert.equal(await readerReview.getByRole('button',{name:'Keep current entry',exact:true}).isEnabled(),true)
  assert.deepEqual(errors,[]);console.log('Reader review remains private and apply stays disabled while keep remains available')
}
