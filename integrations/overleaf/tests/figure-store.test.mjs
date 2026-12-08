import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {createFigureStore} from '../module/figures/store.mjs'
import {createFigureOperations} from '../module/figures/operations.mjs'
import {selectFigureManifest,createSourceReader} from '../module/project-sources.mjs'
import {prepareFigureTransaction,figureRequestDigest} from '../module/figures/planner.mjs'
const id=n=>n.toString(16).padStart(24,'0'),scope={projectId:id(1),userId:id(9)},hash=text=>createHash('sha256').update(text).digest('hex')
function fixture(){
  const project={_id:id(1),rootFolder:[{_id:id(2),docs:[{_id:id(3),name:'main.tex'},{_id:id(4),name:'other.tex'}],fileRefs:[{_id:id(5),name:'old.png',hash:'a'.repeat(40),rev:0},{_id:id(6),name:'new.svg',hash:'b'.repeat(40),rev:0}]}]},rows=new Map(),docs=new Map([[id(3),{id:id(3),path:'main.tex',version:1,text:'% PRIVATE PROSE\n\\includegraphics{old.png}'}],[id(4),{id:id(4),path:'other.tex',version:1,text:'\\includegraphics{old.png}'}]])
  let writable=true,lost=false,writes=0,transactions=0,refuseOther=false
  const collection={findOne:async query=>structuredClone(rows.get(query._id)||null),insertOne:async row=>{if(rows.has(row._id))throw Object.assign(Error(),{code:11000});rows.set(row._id,structuredClone(row))},replaceOne:async(query,row)=>{if(rows.get(query._id)?.revision!==query.revision)return{matchedCount:0};rows.set(query._id,structuredClone(row));return{matchedCount:1}}}
  const store=createFigureStore({collection,authorize:async(_scope,{write})=>!write||writable}),results=new Map()
  const source=()=>({manifest:selectFigureManifest(project,id(1)),documents:[...docs.values()].map(doc=>({...doc})),limited:[]})
  const native={transact:async(projectId,request)=>{transactions++;if(refuseOther&&request.documentId===id(4))return{schema:1,operationId:request.operationId,documentId:request.documentId,kind:request.kind,variant:'figure',phase:'not_applied',requestDigest:figureRequestDigest(projectId,request),expectedVersion:request.documents.find(doc=>doc.id===request.documentId).version,beforeDocumentHash:request.documents.find(doc=>doc.id===request.documentId).hash}
    const plan=prepareFigureTransaction({manifest:source().manifest,snapshots:source().documents,request}),doc=docs.get(plan.documentId);doc.text=plan.newLines.join('\n');doc.version++;writes++
    const result={schema:1,phase:'applied',operationId:request.operationId,documentId:request.documentId,kind:request.kind,variant:'figure',requestDigest:figureRequestDigest(projectId,request),expectedVersion:plan.expectedVersion,beforeDocumentHash:plan.beforeDocumentHash,afterDocumentHash:plan.afterDocumentHash,documentVersion:doc.version,nativeOrigin:{kind:'litralib-figure',historyClientId:randomUUID()}};results.set(request.operationId,result);if(lost)throw Error('response lost');return result},
    recover:async(_pid,input)=>results.get(input.operationId)||{phase:'unknown'}}
  const operations=createFigureOperations({store,readSources:async()=>source(),native})
  return{store,operations,rows,docs,project,source,setWrite:value=>writable=value,lose:()=>lost=true,partial:()=>refuseOther=true,get writes(){return writes},get transactions(){return transactions}}
}
const preview=(f,revision=0)=>f.operations.preview(scope,{revision,selector:{kind:'asset',value:'old.png'},target:'new.svg'})
test('private replacement intents persist across service objects, omit manuscript prose and keep other accounts separate',async()=>{
  const f=fixture(),row=await preview(f);assert.equal(row.plans[0].files.length,2);assert.doesNotMatch(JSON.stringify([...f.rows.values()]),/PRIVATE PROSE|includegraphics/)
  assert.equal((await f.store.read({...scope,userId:id(10)})).plans.length,0)
  await assert.rejects(f.operations.apply(scope,{revision:0,planId:row.plans[0].id}),error=>error.status===409);assert.equal(f.writes,0)
  const applied=await f.operations.apply(scope,{revision:row.revision,planId:row.plans[0].id});assert.equal(f.writes,2);assert.ok(applied.plans[0].files.every(file=>file.state==='applied'))
  const undone=await f.operations.undo(scope,{revision:applied.revision,planId:applied.plans[0].id});assert.ok(undone.plans[0].files.every(file=>file.state==='undone'));assert.equal(f.docs.get(id(3)).text,'% PRIVATE PROSE\n\\includegraphics{old.png}')
})
test('an unknown write disables new actions and recovery uses saved identity without another source write',async()=>{
  const f=fixture(),row=await preview(f);f.lose()
  const unknown=await f.operations.apply(scope,{revision:row.revision,planId:row.plans[0].id});assert.equal(f.writes,1);assert.equal(unknown.plans[0].files[0].operation.phase,'unknown')
  await assert.rejects(f.operations.apply(scope,{revision:unknown.revision,planId:row.plans[0].id}),error=>error.status===409)
  const recovered=await f.operations.recover(scope,{revision:unknown.revision,planId:row.plans[0].id});assert.equal(recovered.plans[0].files[0].state,'applied');assert.equal(f.writes,1);assert.equal(f.transactions,1)
})
test('partial refusal preserves successful undo and another writer cannot overwrite a changed preview base',async()=>{
  const f=fixture(),row=await preview(f);f.partial()
  const partial=await f.operations.apply(scope,{revision:row.revision,planId:row.plans[0].id});assert.deepEqual(partial.plans[0].files.map(file=>file.state),['applied','conflict'])
  await assert.rejects(f.operations.apply(scope,{revision:partial.revision,planId:partial.plans[0].id}),error=>error.status===409)
  const undone=await f.operations.undo(scope,{revision:partial.revision,planId:partial.plans[0].id});assert.equal(undone.plans[0].files[0].state,'undone');assert.equal(f.writes,2)
})
test('role loss prevents intent/source writes; exact undo refuses collaborator content without changing it',async()=>{
  const f=fixture(),row=await preview(f);f.setWrite(false);await assert.rejects(f.operations.apply(scope,{revision:row.revision,planId:row.plans[0].id}),error=>error.status===403);assert.equal(f.writes,0)
  f.setWrite(true);const applied=await f.operations.apply(scope,{revision:row.revision,planId:row.plans[0].id});f.docs.get(id(4)).text+=' collaborator edit';f.docs.get(id(4)).version++
  const current=f.docs.get(id(4)).text,result=await f.operations.undo(scope,{revision:applied.revision,planId:applied.plans[0].id});assert.equal(f.docs.get(id(4)).text,current);assert.match(result.plans[0].files[1].message,/Source changed/)
})
test('the figure reader includes editable images, excludes bibliography prose and verifies fresh metadata',async()=>{
  const f=fixture();f.project.rootFolder[0].docs.push({_id:id(7),name:'editable.svg'},{_id:id(8),name:'refs.bib'})
  const reader=createSourceReader({figures:true,getProject:async()=>f.project,getDocument:async(_pid,docId)=>({lines:[docId===id(7)?'<svg/>':'\\includegraphics{old.png}'],version:1})})
  const read=await reader(scope.projectId);assert.deepEqual(read.documents.map(doc=>doc.path),['editable.svg','main.tex','other.tex']);assert.equal(read.manifest.assets.find(asset=>asset.id===id(7)).kind,'doc')
})
