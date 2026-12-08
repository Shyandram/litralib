// Focused remaining UI edges; avoid rerunning the already-passed main workflow.
import assert from 'node:assert/strict'
import { openReviewTool } from './fixture-browser.mjs'
export async function exerciseAuditUIEdges({page,owner,row,projectUrl,scope,docId,before,after,read,operationIds}){
  page.setDefaultTimeout(15000)
  const dialog=()=>page.getByRole('dialog',{name:'Check bibliography',exact:true}),review=()=>dialog().getByRole('region',{name:'Saved reference review'}),rows=()=>dialog().getByRole('list',{name:'Bibliography entries'}).locator(':scope > li'),external=()=>page.getByRole('dialog').filter({hasText:'Document Updated Externally'})
  async function open(){await openReviewTool(page,'bibliography');await dialog().waitFor();await dialog().getByText('Loading your saved reviews…',{exact:true}).waitFor({state:'hidden'});await review().waitFor()}
  async function remember(){const response=await owner.request.get(projectUrl+'/litralib/audit'),saved=(await response.json()).entries.find(value=>value.id===row.id);for(const op of [saved?.operation,saved?.previousOperation])if(op?.id)operationIds.push(op.id)}
  async function acknowledge(){await external().waitFor();await external().getByRole('button',{name:'OK',exact:true}).click();await external().waitFor({state:'hidden'})}
  async function edit(text){const current=await read(),response=await fetch('http://127.0.0.1:18323/project/'+scope.projectId+'/doc/'+docId+'/litralib-cas',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lines:text.split('\n'),source:'fixture',user_id:scope.userId,expectedVersion:current.version})});assert.equal(response.status,200);await response.body?.cancel();await acknowledge()}
  await page.goto(projectUrl);await page.locator('.cm-content').first().waitFor();await page.getByRole('treeitem',{name:'refs.bib',exact:true}).dblclick();await page.waitForFunction(()=>document.querySelector('.cm-content')?.textContent?.includes('journal={Old}'));await open()
  const original=(await read()).lines.join('\n')
  await review().getByText('Metadata preview',{exact:true}).click()
  let intercepted=false
  await page.route('**/litralib/audit/apply',async route=>{const response=await route.fetch();assert.equal(response.status(),200);const saved=await response.json();assert.equal(saved.decision,'applied');operationIds.push(saved.operation.id);intercepted=true;await route.abort('failed')})
  await review().getByRole('button',{name:'Apply metadata changes',exact:true}).click();await acknowledge();await page.unroute('**/litralib/audit/apply')
  assert.equal(intercepted,true);await review().getByText('Applied to bibliography',{exact:true}).waitFor()
  await dialog().getByRole('alert').filter({hasText:'Could not confirm the change. Saved status has been reloaded; check it before another change.'}).waitFor()
  assert.equal(await review().getByRole('button',{name:'Undo this change',exact:true}).isEnabled(),true)
  assert.equal((await read()).lines.join('\n'),original.replace(before,after));await remember()
  await review().getByRole('button',{name:'Undo this change',exact:true}).click();await review().getByText('Change undone',{exact:true}).waitFor();await remember();assert.equal((await read()).lines.join('\n'),original)
  console.log('Actual lost apply response reloads the proven saved state and current source without retrying the edit')
  // Keep the already-reviewed UI snapshot stale while another native edit changes a private field.
  await review().getByText('Metadata preview',{exact:true}).click();const changed=original.replace('PRIVATE INTENT FIXTURE','LATER PRIVATE NOTE');await edit(changed)
  const priorVersion=(await read()).version
  await review().getByRole('button',{name:'Apply metadata changes',exact:true}).click();await dialog().getByRole('alert').filter({hasText:/selected bibliography entry changed|project bibliography changed/i}).waitFor()
  assert.equal((await read()).version,priorVersion);assert.equal((await read()).lines.join('\n'),changed)
  console.log('Actual stale reviewed source refuses apply and preserves the later private-note edit')
  const formatted=original.replace('title={A GPU Study}','TITLE = "A GPU Study"');await edit(formatted);await dialog().getByRole('button',{name:'Refresh bibliography',exact:true}).click()
  await review().getByText('Entry formatting changed. This saved review is informational; check the current entry again before applying.',{exact:true}).waitFor();assert.equal(await review().getByRole('button',{name:'Apply metadata changes',exact:true}).count(),0)
  const list=rows();for(let n=0;n<2;n++){await list.first().focus();await page.keyboard.press('Alt+ArrowDown');assert.equal(await list.nth(1).evaluate(node=>node===document.activeElement),true)}
  console.log('Actual reformatted review remains informational and repeated keyboard queue navigation works')
}
