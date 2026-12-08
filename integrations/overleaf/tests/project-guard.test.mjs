import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash,randomUUID } from 'node:crypto'
import { prepareGuardedReplacement } from '../module/audit/project-guard.mjs'
import * as sources from '../module/project-sources.mjs'
import { cleanupBibliography } from '../module/audit/proposal.mjs'
const id=n=>n.toString(16).padStart(24,'0'),projectId=id(100),userId=id(101),hash=text=>createHash('sha256').update(text).digest('hex')
const before='@article{mine,title={A Study},author={Alice Smith},year={2024},journal={Old},doi={10.1234/x},note={PRIVATE NOTE}}'
const after=before.replace('journal={Old}','journal={New}')
function fixture(extra='@misc{another,title={Other},author={Bob Writer},year={2024},doi={10.1234/y}}'){
  const tree={_id:projectId,rootFolder:[{_id:id(1),docs:[{_id:id(2),name:'refs.bib'},{_id:id(3),name:'other.bib'}]}]}
  const manifest=sources.selectBibliographyManifest(tree,projectId)
  const snapshots=[{id:id(2),path:'refs.bib',text:before,version:7},{id:id(3),path:'other.bib',text:extra,version:2}]
  const request={operationId:randomUUID(),userId,documentId:id(2),kind:'apply',manifestRevision:manifest.revision,documents:snapshots.map(doc=>({id:doc.id,version:doc.version,hash:hash(doc.text)})),entry:{key:'mine',from:0,before,after,variant:'metadata'}}
  return{tree,manifest,snapshots,request}
}
test('complete native bibliography guard changes only the selected raw entry and returns bounded receipt hashes',()=>{
  const f=fixture(),result=prepareGuardedReplacement(f)
  assert.equal(result.newLines.join('\n'),after);assert.equal(result.expectedVersion,7)
  assert.equal(result.beforeDocumentHash,hash(before));assert.equal(result.afterDocumentHash,hash(after))
  assert.equal(result.origin.kind,'litralib-audit');assert.equal(result.documentId,id(2))
})
test('a changed bibliography manifest, another document version or version-colliding content rejects the entire write',()=>{
  for(const change of [f=>f.manifest.revision='0'.repeat(64),f=>f.snapshots[1].version++,f=>f.snapshots[1].text+='\n% changed']){
    const f=fixture();change(f);assert.throws(()=>prepareGuardedReplacement(f),error=>error.status===409)
  }
  const f=fixture();f.request.documents.pop();assert.throws(()=>prepareGuardedReplacement(f),error=>error.status===409)
})
test('a DOI or citation key claimed by another project entry prevents replacement',()=>{
  for(const extra of [before.replace('mine','other'),before.replace('10.1234/x','10.1234/y')]){
    const f=fixture(extra);assert.throws(()=>prepareGuardedReplacement(f),error=>error.status===409)
  }
})
test('unresolved identity expressions, inherited fields and incomplete source coverage fail closed',()=>{
  for(const extra of [String.raw`@misc{x,doi=doiMacro}`,String.raw`@misc{x,url={\url{https://doi.org/10.1234/z}}}`,String.raw`@misc{x,crossref={parent}}`,String.raw`@misc{x,???}`]){
    const f=fixture(extra);assert.throws(()=>prepareGuardedReplacement(f),error=>error.status===422)
  }
  const f=fixture();f.manifest.limited.push('Uploaded bibliography is not indexed.');assert.throws(()=>prepareGuardedReplacement(f),error=>error.status===422)
})
test('comments, string/preamble directives and nested fake entries do not claim publication identity',()=>{
  const f=fixture('@comment{'+before+'}\n@string{venue={Journal}}\n% '+before+'\n@misc{ok,title={Nested '+before+'}}')
  assert.equal(prepareGuardedReplacement(f).newLines.join('\n'),after)
})
test('proposals cannot alter private/local fields, paper identity or target a nested entry',()=>{
  for(const replacement of [after.replace('PRIVATE NOTE','CHANGED'),after.replace('A Study','Different Study'),after.replace('{mine,','{other,')]){
    const f=fixture();f.request.entry.after=replacement;assert.throws(()=>prepareGuardedReplacement(f),error=>error.status===422)
  }
  const f=fixture();f.snapshots[0].text='@comment{'+before+'}';f.request.documents[0].hash=hash(f.snapshots[0].text);f.request.entry.from=9
  assert.throws(()=>prepareGuardedReplacement(f),error=>error.status===409)
})
test('undo validates the original proposal, then applies only the exact inverse entry',()=>{
  const f=fixture();f.request.kind='undo';f.snapshots[0].text=after;f.snapshots[0].version=8;f.request.documents[0]={id:id(2),version:8,hash:hash(after)}
  assert.equal(prepareGuardedReplacement(f).newLines.join('\n'),before)
  f.snapshots[0].text=after.replace('New','Edited after apply');f.request.documents[0].hash=hash(f.snapshots[0].text)
  assert.throws(()=>prepareGuardedReplacement(f),error=>error.status===409)
})
test('the local-cleanup variant is regenerated from current raw source and cannot import unrelated metadata',()=>{
  const f=fixture();f.snapshots[0].text=before.replace('A Study','ImageNet Study');f.request.entry.before=f.snapshots[0].text;f.request.documents[0].hash=hash(f.snapshots[0].text)
  f.request.entry.variant='local';f.request.entry.after=cleanupBibliography(f.request.entry.before).after
  assert.equal(prepareGuardedReplacement(f).newLines.join('\n'),f.request.entry.after)
  f.request.entry.after=f.request.entry.after.replace('Old','Unverified venue');assert.throws(()=>prepareGuardedReplacement(f),error=>error.status===422)
})
test('bibliography manifests are metadata-only, include all editable .bib files and flag uploads/budgets',()=>{
  const f=fixture();f.tree.rootFolder[0].docs.push(...Array.from({length:100},(_,i)=>({_id:id(i+300),name:'tex'+i+'.tex'})))
  const manifest=sources.selectBibliographyManifest(f.tree,projectId)
  assert.equal(manifest.documents.length,2);assert.deepEqual(manifest.limited,[]);assert.doesNotMatch(JSON.stringify(manifest),/PRIVATE NOTE/)
  f.tree.rootFolder[0].fileRefs=[{_id:id(900),name:'upload.bib'}]
  assert.ok(sources.selectBibliographyManifest(f.tree,projectId).limited.length)
})
