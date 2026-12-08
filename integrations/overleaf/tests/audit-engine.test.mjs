import test from 'node:test'
import assert from 'node:assert/strict'
import { createAuditEngine } from '../module/audit/engine.mjs'
import { crossrefRecord } from '../module/audit/crossref-record.mjs'
import { parseBibEntry } from '../module/audit/proposal.mjs'
import { AuditProviderError } from '../module/audit/errors.mjs'
const before='@article{key,title={A Study},author={Smith, Alice},year={2024},doi={10.1234/x},journal={Old},note={PRIVATE NOTE}}'
const work=(extra={})=>({DOI:'10.1234/x',type:'journal-article',title:['A Study'],author:[{given:'Alice',family:'Smith'}],published:{'date-parts':[[2024]]},'container-title':['New'],...extra})
const noNotices={message:{items:[],'total-results':0}}
const client=(overrides={})=>({work:async()=>({message:work()}),search:async()=>({message:{items:[work()]}}),notices:async()=>noNotices,...overrides})
test('exact DOI check produces a reviewable proposal and bounded source outcomes without sharing local notes',async()=>{
  const calls=[],engine=createAuditEngine({crossref:client({work:async(doi)=>{calls.push(doi);return{message:work()}}})})
  const result=await engine.check(before)
  assert.equal(result.status,'update');assert.match(result.after,/journal=\{New\}/);assert.match(result.after,/note=\{PRIVATE NOTE\}/)
  assert.deepEqual(calls,['10.1234/x']);assert.equal(result.health.kind,'unknown');assert.equal(result.health.stale,false)
  assert.ok(result.sources.some(source=>source.source==='crossref'&&source.outcome==='selected'))
  assert.ok(result.coverage.limitations.includes('publisher-proceedings-refinement'))
})
test('wrong DOI and ambiguous same-title identities never offer an applicable replacement',async()=>{
  const wrong=await createAuditEngine({crossref:client({work:async()=>({message:work({DOI:'10.1234/other'})})})}).check(before)
  assert.equal(wrong.after,undefined);assert.ok(wrong.candidate.reasons.includes('doi'))
  const local=before.replace(',doi={10.1234/x}','')
  const ambiguous=await createAuditEngine({crossref:client({search:async()=>({message:{items:[work(),work({DOI:'10.1234/other'})]}})})}).check(local)
  assert.equal(ambiguous.after,undefined);assert.equal(ambiguous.reason,'ambiguous_match')
})
test('title search filters full ordered identity, preserves preprint provenance and honors explicit preprint state',async()=>{
  let calls=0,query
  const engine=createAuditEngine({arxiv:{configured:true,record:async()=>({arxivId:'2401.00001',publicationDoi:null,bibtex:'@misc{official,title={A Study},author={Smith, Alice},year={2024},eprint={2401.00001}}'})},crossref:client({search:async(input)=>{calls++;query=input;return{message:{items:[work({author:[{given:'Other',family:'Person'}]}),work()]}}}})})
  const local=before.replace(',doi={10.1234/x}',',eprint={2401.00001},archiveprefix={arXiv}')
  const result=await engine.check(local)
  assert.equal(result.status,'update');assert.match(result.after,/eprint=\{2401.00001\}/)
  assert.deepEqual(query,{title:'A Study',authors:'Smith, Alice'})
  const skipped=await engine.check(local.replace(',eprint',',pubstate={preprint},eprint'))
  assert.equal(skipped.status,'skipped');assert.equal(skipped.after,undefined);assert.equal(calls,1)
})
test('provider failures are incomplete checks, retain stale notices, and never expose arbitrary error text',async()=>{
  const old={kind:'retracted',doi:'10.1234/x',source:'crossref',checkedAt:'2024-01-01T00:00:00.000Z',stale:false,limited:false}
  const engine=createAuditEngine({crossref:client({notices:async()=>{throw new AuditProviderError('timeout')}})})
  const result=await engine.check(before,{previousHealth:old})
  assert.equal(result.status,'unavailable');assert.equal(result.health.kind,'retracted');assert.equal(result.health.stale,true)
  assert.ok(result.sources.some(source=>source.purpose==='notices'&&source.outcome==='timeout'))
  const bad=await createAuditEngine({crossref:client({work:async()=>{throw Error('https://SECRET.invalid/?token=PRIVATE')}})}).check(before)
  assert.equal(bad.status,'unavailable');assert.equal(bad.after,undefined);assert.doesNotMatch(JSON.stringify(bad),/SECRET/)
})
test('one entry deadline covers all lookups and cancellation returns without leaving a pending check',async()=>{
  const stalled=client({work:async()=>new Promise(()=>{})})
  const result=await createAuditEngine({crossref:stalled,entryMs:20}).check(before)
  assert.equal(result.reason,'timeout')
  const abort=new AbortController(),pending=createAuditEngine({crossref:stalled}).check(before,{signal:abort.signal})
  abort.abort();await assert.rejects(pending,error=>error.name==='AbortError')
})
test('Crossref structured records produce only bounded literal fields and fixed DOI links',()=>{
  const mapped=crossrefRecord(work({title:['A <i>Study</i>'],publisher:String.raw`A \input{/private} & Co`,URL:'http://127.0.0.1/SECRET'}))
  const bib=parseBibEntry(mapped.bibtex)
  assert.equal(bib.fields.get('title').value,'A Study');assert.equal(bib.fields.get('url').value,'https://doi.org/10.1234/x')
  assert.doesNotMatch(mapped.bibtex,/SECRET|publisher = \{A \\input/)
  for(const bad of [work({DOI:'invalid'}),work({type:'unknown'}),work({title:['x'.repeat(4000)]}),work({author:Array(257).fill({given:'A',family:'B'})})])assert.throws(()=>crossrefRecord(bad),error=>error instanceof AuditProviderError)
  const organization=crossrefRecord(work({author:[{name:'A and B Consortium'}]}))
  assert.equal(parseBibEntry(organization.bibtex).fields.get('author').value,'{A and B Consortium}')
})
test('cached notices for a different DOI cannot be attached to a newly matched paper',async()=>{
  const old={kind:'retracted',doi:'10.1234/another-paper',source:'crossref',checkedAt:'2024-01-01T00:00:00.000Z',stale:false}
  const result=await createAuditEngine({crossref:client({notices:async()=>{throw new AuditProviderError('timeout')}})}).check(before,{previousHealth:old})
  assert.equal(result.health.kind,'unavailable');assert.equal(result.health.doi,'10.1234/x')
})
