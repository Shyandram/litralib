import test from 'node:test'
import assert from 'node:assert/strict'
import {applyChecklistAction,empty,checklistView,validateStored} from '../module/checklist/model.mjs'
import {createTemplatePreferences} from '../module/frontend/checklist-template-preferences.mjs'
const doc='c'.repeat(24),snapshot={revision:'source',limited:[],documents:[{id:doc,path:'main.tex',text:'Paper',version:1}]}
const line={title:'Author approval',file:'main.tex',source:'https://example.org/cfp'},missing={title:'Review appendix',file:'appendix.tex'}
test('templates add fresh todo materials, resolve paths in this paper, skip titles, preserve existing sign-offs',()=>{
  let count=0;const options={newId:()=>String(++count).padStart(32,'0')};let row=applyChecklistAction(empty(),{type:'template',items:[line,missing,line]},snapshot,options)
  assert.equal(row.items.length,2);assert.equal(row.items[0].file,doc);assert.equal(row.items[1].requiredPath,'appendix.tex');assert.equal(row.items[0].status,'todo')
  row=applyChecklistAction(row,{type:'confirm',id:row.items[0].id},snapshot,options);const stamp=row.items[0].confirmedRevision
  row=applyChecklistAction(row,{type:'template',items:[line,{title:'Check figures'}]},snapshot,options);assert.equal(row.items.length,3);assert.equal(row.items[0].confirmedRevision,stamp)
  assert.throws(()=>applyChecklistAction(row,{type:'confirm',id:row.items[1].id},snapshot),error=>error.status===409)
  assert.equal(checklistView(row,snapshot).items[1].requiredPath,'appendix.tex');validateStored(row)
})
test('an unresolved template link is preserved on edit until explicitly replaced or removed',()=>{
  let row=applyChecklistAction(empty(),{type:'template',items:[missing]},snapshot),id=row.items[0].id
  row=applyChecklistAction(row,{type:'update',id,title:'Revised appendix requirement',status:'review',requiredPath:'appendix.tex'},snapshot);assert.equal(row.items[0].requiredPath,'appendix.tex')
  row=applyChecklistAction(row,{type:'update',id,title:'Revised appendix requirement',status:'review',file:doc},snapshot);assert.equal(row.items[0].requiredPath,undefined);assert.equal(row.items[0].file,doc)
  assert.throws(()=>applyChecklistAction(empty(),{type:'template',items:[{...line,status:'confirmed'}]},snapshot),error=>error.status===400)
  for(const file of['../main.tex','/main.tex','x\\main.tex','x/../../main.tex'])assert.throws(()=>applyChecklistAction(empty(),{type:'template',items:[{...line,file}]},snapshot),error=>error.status===400)
})
test('requirement read day validates the calendar and cannot survive a changed requirement without explicit fresh review',()=>{
  let row=applyChecklistAction(empty(),{type:'add',title:'Policy'},snapshot),id=row.items[0].id
  const change=(source,sourceChecked)=>({type:'update',id,title:'Policy',source,sourceChecked,status:'review'})
  row=applyChecklistAction(row,change('Policy: coauthor review','2028-02-29'),snapshot);assert.equal(row.items[0].sourceChecked,'2028-02-29');validateStored(row)
  for(const day of['2027-02-29','2028-02-30','2028-13-01','2028-2-1','1999-01-01'])assert.throws(()=>applyChecklistAction(row,change('Policy',day),snapshot),error=>error.status===400)
  row=applyChecklistAction(row,{type:'update',id,title:'Policy',source:'Changed policy',status:'review'},snapshot);assert.equal(row.items[0].sourceChecked,undefined)
})
test('personal templates are scoped to the captured account and store only reusable requirements',()=>{
  let owner='a'.repeat(24);const values=new Map(),storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)},prefs=createTemplatePreferences({owner:()=>owner,storage:()=>storage}),account=prefs.scope()
  const item={...line,file:doc,filePath:'main.tex',owner:'Private name',status:'confirmed',confirmedAt:'now',sourceChecked:'2028-02-29',confirmedRevision:'secret',id:'private'}
  const stored=prefs.save(account,'Camera ready',[item],snapshot.documents);assert.deepEqual(stored,[{name:'Camera ready',items:[line]}]);assert.deepEqual(prefs.read(account),stored)
  owner='b'.repeat(24);assert.deepEqual(prefs.read(prefs.scope()),[]);assert.throws(()=>prefs.save(account,'Wrong account',[item],snapshot.documents),/account changed/);assert.equal(values.size,1)
  owner=account;prefs.remove(account,'Camera ready');assert.deepEqual(prefs.read(account),[])
})
test('personal storage refuses corrupt/oversized data and reports unavailable persistence without success',()=>{
  const owner='a'.repeat(24),values=new Map(),storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)},prefs=createTemplatePreferences({owner:()=>owner,storage:()=>storage})
  prefs.save(owner,'One',[{title:'Policy'}],[]);const key=[...values.keys()][0];values.set(key,'not json');assert.throws(()=>prefs.read(owner),/cannot be read/);assert.throws(()=>prefs.save(owner,'Two',[{title:'Policy'}],[]),/cannot be read/)
  const unavailable=createTemplatePreferences({owner:()=>owner,storage:()=>null});assert.throws(()=>unavailable.save(owner,'One',[{title:'Policy'}],[]),/could not be saved/)
  values.set(key,' '.repeat(512*1024+1));assert.throws(()=>prefs.read(owner),/cannot be read/)
  values.set(key,JSON.stringify([{name:'Unsafe',items:[{...line,source:'javascript:alert(1)'}]}]));assert.throws(()=>prefs.read(owner),/cannot be read/)
})
test('pinned Lattice loader extraction and saved projection retain original provenance',async()=>{
  const fs=await import('node:fs/promises'),{createHash}=await import('node:crypto'),{stripTypeScriptTypes}=await import('node:module'),root=new URL('../module/frontend/lattice/checklist/',import.meta.url),manifest=JSON.parse(await fs.readFile(new URL('templates-upstream.json',root),'utf8'))
  for(const [file,hash]of Object.entries(manifest.originals))assert.equal(createHash('sha256').update(await fs.readFile(new URL(file,root))).digest('hex'),hash)
  const original=await fs.readFile(new URL('upstream-app-settings.ts',root),'utf8');let segment=original.slice(...manifest.loader.slice);for(const[before,after]of manifest.loader.replacements){assert.equal(segment.split(before).length,2);segment=segment.replace(before,()=>after)}
  const ts=await fs.readFile(new URL('submission-templates.ts',root),'utf8');assert.equal(ts,manifest.loader.header+segment)
  assert.equal(await fs.readFile(new URL('submission-templates.mjs',root),'utf8'),stripTypeScriptTypes(ts).replace(/[\t ]+$/gm,'').trimEnd()+'\n')
  assert.match(await fs.readFile(new URL('upstream-submission-items.tsx',root),'utf8'),/items\.map\(\(\{ title, file, source \}\) => \(\{ title, file, source \}\)\)/)
})
test('template limits reject all additions atomically and stored invalid read dates fail closed',()=>{
  const row={...empty(),items:Array.from({length:100},(_,n)=>({id:n.toString(16).padStart(32,'0'),title:'Item '+n,status:'todo'}))}
  assert.throws(()=>applyChecklistAction(row,{type:'template',items:[{title:'Extra'}]},snapshot),error=>error.status===413);assert.equal(row.items.length,100)
  assert.throws(()=>validateStored({...row,revision:'a'.repeat(32),items:[{...row.items[0],source:'Policy',sourceChecked:'2027-02-29'}]}),error=>error.status===502)
})
test('template HTTP changes have a bounded batch allowance while ordinary edits retain the small limit',async()=>{
  const {createChecklistHandlers}=await import('../module/checklist/handlers.mjs')
  const handlers=createChecklistHandlers({store:async()=>({change:async()=>({revision:'ok'})}),userId:()=> 'a'.repeat(24)}),response=()=>({code:200,set(){},status(code){this.code=code;return this},json(body){this.body=body}})
  const lines=Array.from({length:100},(_,n)=>({title:'Requirement '+n,source:'s'.repeat(2000)}))
  let res=response();await handlers.change({params:{Project_id:'b'.repeat(24)},body:{revision:'0',action:{type:'template',items:lines}}},res);assert.equal(res.code,200)
  res=response();await handlers.change({params:{Project_id:'b'.repeat(24)},body:{revision:'0',action:{type:'template',items:[{title:'x'.repeat(256*1024)}]}}},res);assert.equal(res.code,413)
  res=response();await handlers.change({params:{Project_id:'b'.repeat(24)},body:{revision:'0',action:{type:'update',title:'x'.repeat(9000)}}},res);assert.equal(res.code,413)
})
