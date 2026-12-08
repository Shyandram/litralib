import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {selectFigureManifest} from '../module/project-sources.mjs'
import {createFigurePlan,undoFigureFile,prepareFigureTransaction,figureRequestDigest} from '../module/figures/planner.mjs'
const id=n=>n.toString(16).padStart(24,'0'),projectId=id(1),userId=id(8),digest=text=>createHash('sha256').update(text).digest('hex')
const figure=String.raw`\begin{figure}
\includegraphics[width=2in]{old.png}
\caption{Caption and \label{inside} remain intact}
\label{fig:plot}
\end{figure}`
function fixture(){
  const project={_id:projectId,rootFolder:[{_id:id(2),docs:[{_id:id(3),name:'main.tex'},{_id:id(4),name:'supp.tex'}],fileRefs:[{_id:id(5),name:'old.png',hash:'a'.repeat(40),rev:0},{_id:id(6),name:'new.svg',hash:'b'.repeat(40),rev:1}]}]}
  const manifest=selectFigureManifest(project,projectId),snapshots=[{id:id(3),path:'main.tex',version:7,text:figure+'\n% \\includegraphics{old.png}\n'+figure},{id:id(4),path:'supp.tex',version:2,text:figure}]
  return{project,manifest,snapshots}
}
test('actual Lattice planner previews every same-asset argument across files and preserves all surrounding source',()=>{
  const {manifest,snapshots}=fixture(),plan=createFigurePlan({manifest,snapshots,selector:{kind:'asset',value:'old.png'},target:'new.svg'})
  assert.equal(plan.files.length,2);assert.equal(plan.uses,3);assert.deepEqual(plan.files.map(file=>file.changes.length),[2,1])
  for(const file of plan.files){assert.equal(file.after,file.before.replaceAll('{old.png}',String.raw`{\detokenize{new.svg}}`).replace(String.raw`% \includegraphics{\detokenize{new.svg}}`,String.raw`% \includegraphics{old.png}`));assert.equal(file.beforeDocumentHash,digest(file.before));assert.equal(file.afterDocumentHash,digest(file.after))}
  assert.ok(!JSON.stringify(plan.documents).includes('Caption'))
})
test('native guard checks the full manifest/vector, current target identity and regenerated exact document plan',()=>{
  const f=fixture(),plan=createFigurePlan({...f,selector:{kind:'asset',value:'old.png'},target:'new.svg'})
  const request={operationId:randomUUID(),userId,documentId:id(3),kind:'apply',variant:'figure',manifestRevision:f.manifest.revision,documents:plan.documents,selector:plan.selector,target:plan.target}
  const result=prepareFigureTransaction({...f,request});assert.equal(result.expectedVersion,7);assert.equal(result.newLines.join('\n'),plan.files[0].after)
  assert.throws(()=>prepareFigureTransaction({...f,request:{...request,documents:request.documents.slice(0,1)}}),error=>error.status===409)
  const changed={...f,snapshots:f.snapshots.map((doc,n)=>n?{...doc,text:doc.text+'\nCollaborator note'}:doc)}
  assert.throws(()=>prepareFigureTransaction({...changed,request}),error=>error.status===409)
  f.project.rootFolder[0].fileRefs[1].hash='c'.repeat(40);const fresh=selectFigureManifest(f.project,projectId)
  assert.throws(()=>prepareFigureTransaction({...f,manifest:fresh,request}),error=>error.status===409)
  assert.notEqual(figureRequestDigest(projectId,request),figureRequestDigest(projectId,{...request,target:'different.svg'}))
})
test('exact undo handles multiple argument length changes and refuses collaborator edits or forged non-graphics patches',()=>{
  const f=fixture(),plan=createFigurePlan({...f,selector:{kind:'asset',value:'old.png'},target:'new.svg'}),saved=plan.files[0]
  const current={...f.snapshots[0],text:saved.after,version:8},reversed=undoFigureFile({manifest:f.manifest,snapshots:[current,f.snapshots[1]],saved})
  assert.equal(reversed.newLines.join('\n'),saved.before);assert.equal(reversed.expectedVersion,8)
  assert.throws(()=>undoFigureFile({manifest:f.manifest,snapshots:[{...current,text:current.text+'\nSomeone edited this'},f.snapshots[1]],saved}),error=>error.status===409)
  const forged={...saved,changes:[{from:0,to:6,before:'\\input',after:'\\detokenize{new.svg}'}]}
  assert.throws(()=>undoFigureFile({manifest:f.manifest,snapshots:[current,f.snapshots[1]],saved:forged}),error=>[400,409,422].includes(error.status))
})
test('missing literal usages can be repaired; dynamic/ambiguous selection and incomplete coverage refuse writes',()=>{
  const f=fixture();f.snapshots[0].text+='\\includegraphics{missing.png}\n\\includegraphics{\\dynamic}'
  const repaired=createFigurePlan({...f,selector:{kind:'raw',value:'missing.png'},target:'new.svg'});assert.equal(repaired.uses,1)
  assert.throws(()=>createFigurePlan({...f,selector:{kind:'raw',value:'\\dynamic'},target:'new.svg'}),error=>error.status===422)
  assert.throws(()=>createFigurePlan({...f,selector:{kind:'asset',value:'old.png'},target:'../secret.svg'}),error=>[400,422].includes(error.status))
  for(const target of['new%bad.svg','new#bad.svg','new{bad}.svg','new\\bad.svg'])assert.throws(()=>createFigurePlan({...f,selector:{kind:'asset',value:'old.png'},target}),error=>[400,422].includes(error.status))
  f.project.rootFolder[0].fileRefs.push({_id:id(10),name:'external.tex'});const limited=selectFigureManifest(f.project,projectId)
  assert.throws(()=>createFigurePlan({...f,manifest:limited,selector:{kind:'asset',value:'old.png'},target:'new.svg'}),error=>error.status===422)
})
test('shared original runtime is reproducible from the already pinned frontend sources without runtime transpilation',async()=>{
  const fs=await import('node:fs/promises'),{stripTypeScriptTypes}=await import('node:module'),root=new URL('../module/figures/lattice/',import.meta.url),manifest=JSON.parse(await fs.readFile(new URL('runtime.json',root),'utf8'))
  for(const record of Object.values(manifest.sources)){const source=await fs.readFile(new URL(record.source,root),'utf8');assert.equal(digest(source),record.sourceSha256);const expected=stripTypeScriptTypes(source).replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,(_all,prefix,name,suffix)=>prefix+name.replace(/\.ts$/,'')+'.mjs'+suffix).replace(/[\t ]+$/gm,'').trimEnd()+'\n';assert.equal(await fs.readFile(new URL(record.runtime,root),'utf8'),expected)}
  for(const name of['LICENSE','NOTICE'])assert.equal(await fs.readFile(new URL(name,root),'utf8'),await fs.readFile(new URL('../../frontend/lattice/'+name,root),'utf8'))
})
test('undo preserves exact source even if image assets have since been removed, without resolving host paths',()=>{
  const f=fixture(),plan=createFigurePlan({...f,selector:{kind:'asset',value:'old.png'},target:'new.svg'}),saved=plan.files[0]
  f.project.rootFolder[0].fileRefs=[];const manifest=selectFigureManifest(f.project,projectId),current={...f.snapshots[0],text:saved.after,version:8}
  assert.equal(undoFigureFile({manifest,snapshots:[current,f.snapshots[1]],saved}).newLines.join('\n'),saved.before)
})
test('editable graphic assets participate in the full native version vector before a replacement can commit',()=>{
  const f=fixture();f.project.rootFolder[0].fileRefs=f.project.rootFolder[0].fileRefs.filter(file=>file.name!=='new.svg');f.project.rootFolder[0].docs.push({_id:id(6),name:'new.svg'})
  const manifest=selectFigureManifest(f.project,projectId),snapshots=[...f.snapshots,{id:id(6),path:'new.svg',version:3,text:'<svg>Original figure</svg>'}]
  const plan=createFigurePlan({manifest,snapshots,selector:{kind:'asset',value:'old.png'},target:'new.svg'})
  assert.ok(plan.documents.some(doc=>doc.id===id(6)&&doc.version===3))
  const request={operationId:randomUUID(),userId,documentId:id(3),kind:'apply',variant:'figure',manifestRevision:manifest.revision,documents:plan.documents,selector:plan.selector,target:plan.target}
  const changed=snapshots.map(doc=>doc.id===id(6)?{...doc,version:4,text:'<svg>Changed figure</svg>'}:doc)
  assert.throws(()=>prepareFigureTransaction({manifest,snapshots:changed,request}),error=>error.status===409)
})
test('the native guard binds the exact approved output hash before any source commit',()=>{
  const f=fixture(),plan=createFigurePlan({...f,selector:{kind:'asset',value:'old.png'},target:'new.svg'}),request={operationId:randomUUID(),userId,documentId:id(3),kind:'apply',variant:'figure',manifestRevision:f.manifest.revision,documents:plan.documents,selector:plan.selector,target:plan.target,expectedAfterHash:plan.files[0].afterDocumentHash}
  assert.equal(prepareFigureTransaction({...f,request}).afterDocumentHash,request.expectedAfterHash)
  assert.throws(()=>prepareFigureTransaction({...f,request:{...request,expectedAfterHash:'f'.repeat(64)}}),error=>error.status===409)
})
