import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createAuditEngine} from '../module/audit/engine.mjs'
import {resolveAuditSelection} from '../module/audit/selection.mjs'
const reference=(extra={})=>({key:'key',title:'A Study',authors:['A. Smith'],truncated:true,venue:'Old Journal',year:'2024',raw:'\\bibitem{key}A. Smith et al.\\newblock A Study.\\newblock Old Journal, 2024. DOI:10.1234/x',bibtex:'@article{key,title={A Study},author={A. Smith and others},year={2024},journal={Old Journal},doi={10.1234/x}}',...extra})
const work=(extra={})=>({DOI:'10.1234/x',type:'journal-article',title:['A Study'],author:[{given:'Alice',family:'Smith'},{given:'Bob',family:'Jones'}],published:{'date-parts':[[2024]]},'container-title':['New Journal'],...extra})
const client=extra=>({work:async()=>({message:work()}),search:async()=>({message:{items:[work()]}}),notices:async()=>({message:{items:[],'total-results':0}}),...extra})
test('inline lookup accepts an ordered abbreviated author prefix and reports only stated differences, never a replacement',async()=>{
  let sent
  const result=await createAuditEngine({crossref:client({work:async doi=>{sent=doi;return{message:work()}}})}).checkInline(reference())
  assert.equal(sent,'10.1234/x');assert.equal(result.status,'update');assert.equal(result.readOnly,true)
  assert.equal(result.after,undefined);assert.equal(result.localRepair,undefined);assert.ok(result.reference.includes('Alice'));assert.ok(result.changes.some(change=>change.field==='venue'));assert.ok(!result.changes.some(change=>change.field==='author'||change.field==='publisher'))
  assert.equal(result.health.doi,'10.1234/x');assert.equal(result.health.kind,'unknown')
})
test('wrong title, author order, DOI and year stay candidates rather than matched inline records',async()=>{
  for(const changed of [{title:['Other Study']},{author:[{given:'Bob',family:'Jones'},{given:'Alice',family:'Smith'}]},{DOI:'10.1234/other'},{published:{'date-parts':[[2030]]}}]){
    let notices=0
    const result=await createAuditEngine({crossref:client({work:async()=>({message:work(changed)}),notices:async()=>{notices++;throw Error('No mismatched notice')}})}).checkInline(reference())
    assert.equal(result.status,'unavailable');assert.equal(result.reason,'identity_conflict');assert.equal(result.reference,undefined);assert.equal(result.after,undefined);assert.equal(notices,0)
  }
})
test('a complete author list cannot silently match a longer list, and ambiguous initial matches stay unresolved',async()=>{
  const result=await createAuditEngine({crossref:client()}).checkInline(reference({truncated:false,bibtex:reference().bibtex.replace(' and others','')}))
  assert.equal(result.reason,'identity_conflict')
  const noDoi=reference({bibtex:reference().bibtex.replace(',doi={10.1234/x}','')})
  const ambiguous=await createAuditEngine({crossref:client({search:async()=>({message:{items:[work(),work({DOI:'10.1234/y'})]}})})}).checkInline(noDoi)
  assert.equal(ambiguous.reason,'ambiguous_match');assert.equal(ambiguous.after,undefined)
})
test('inline venue abbreviations compare genuine significant-word/acronym rules without inventing absent fields',async()=>{
  const ref=reference({venue:'EMNLP',bibtex:reference().bibtex.replace('Old Journal','EMNLP')})
  const result=await createAuditEngine({crossref:client({work:async()=>({message:work({'container-title':['Conference on Empirical Methods in Natural Language Processing']})})})}).checkInline(ref)
  assert.equal(result.status,'checked');assert.deepEqual(result.changes,[]);assert.equal(result.after,undefined)
})
test('native inline selection hashes actual prose and rejects fake nested/literal or changed source',()=>{
  const raw=reference().raw,text='\\begin{thebibliography}{9}\n'+raw+'\n\\end{thebibliography}',from=text.indexOf('\\bibitem'),documentId='a'.repeat(24)
  const snapshot={documents:[{id:documentId,path:'main.tex',text,version:7}]},selector={kind:'inline',documentId,key:'key',from,sourceHash:createHash('sha256').update(raw).digest('hex')}
  const selected=resolveAuditSelection(snapshot,selector)
  assert.equal(selected.kind,'inline');assert.equal(selected.sourceText,raw);assert.equal(selected.sourceHash,selector.sourceHash);assert.match(selected.before,/^@/)
  assert.throws(()=>resolveAuditSelection({...snapshot,documents:[{...snapshot.documents[0],text:text.replace('Old Journal','Changed Journal')}]},selector),error=>error.status===409)
  assert.throws(()=>resolveAuditSelection({...snapshot,documents:[{...snapshot.documents[0],text:'\\begin{verbatim}\n'+text+'\n\\end{verbatim}'}]}, {...selector,from:from+17}),error=>error.status===409)
})
