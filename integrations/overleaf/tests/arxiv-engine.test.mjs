import test from 'node:test'
import assert from 'node:assert/strict'
import {createAuditEngine} from '../module/audit/engine.mjs'
import {AuditProviderError} from '../module/audit/errors.mjs'
const before='@misc{key,title={A Study},author={Alice Smith and Bob Jones},year={2024},eprint={2401.12345v2},archiveprefix={arXiv},howpublished={arXiv preprint},note={PRIVATE KEEP}}'
const official=(extra={})=>({arxivId:'2401.12345v2',bibtex:'@misc{arxivRecord,title={A Study},author={Alice Smith and Bob Jones},year={2024},eprint={2401.12345},archiveprefix={arXiv}}',publicationDoi:'10.1234/published',journalReference:'Author supplied journal claim',...extra})
const work=(extra={})=>({DOI:'10.1234/published',type:'journal-article',title:['A Study'],author:[{given:'Alice',family:'Smith'},{given:'Bob',family:'Jones'}],published:{'date-parts':[[2025]]},'container-title':['Verified Journal'],...extra})
const crossref=extra=>({work:async()=>({message:work()}),search:async()=>({message:{items:[work()]}}),notices:async()=>({message:{items:[],'total-results':0}}),...extra})
const arxiv=extra=>({configured:true,record:async()=>official(),...extra})
test('official arXiv identity precedes a separately dereferenced publication DOI and preserves local provenance',async()=>{
  const calls=[],result=await createAuditEngine({arxiv:arxiv({record:async id=>{calls.push('arxiv:'+id);return official()}}),crossref:crossref({work:async doi=>{calls.push('crossref:'+doi);return{message:work()}},search:async()=>assert.fail('Exact publication DOI must not become a search')})}).check(before)
  assert.deepEqual(calls,['arxiv:2401.12345v2','crossref:10.1234/published']);assert.equal(result.status,'update')
  assert.match(result.after,/eprint=\{2401.12345v2\}/);assert.match(result.after,/note=\{PRIVATE KEEP\}/);assert.doesNotMatch(result.after,/Author supplied journal claim|howpublished=/)
  assert.match(result.after,/Verified Journal/);assert.equal(result.health.doi,'10.1234/published')
  assert.ok(result.sources.some(row=>row.source==='arxiv'&&row.outcome==='matched'));assert.ok(!result.coverage.limitations.includes('arxiv-record-refinement'))
})
test('wrong official arXiv ID, version, title or authors blocks publication queries and all replacements',async()=>{
  for(const changed of [{arxivId:'2401.54321v2'},{arxivId:'2401.12345v1'},{bibtex:official().bibtex.replace('A Study','Different Study')},{bibtex:official().bibtex.replace('Bob Jones','Other Person')},{publicationDoi:'10.1234/conflicting'}]){
    let queries=0
    const local=changed.publicationDoi?before.replace(',note=',',doi={10.1234/published},note='):before
    const result=await createAuditEngine({arxiv:arxiv({record:async()=>official(changed)}),crossref:crossref({work:async()=>queries++,search:async()=>queries++})}).check(local)
    assert.equal(result.status,'unavailable');assert.equal(result.after,undefined);assert.equal(queries,0)
  }
})
test('a different Crossref DOI cannot satisfy the arXiv publication DOI hint even with matching title and authors',async()=>{
  const result=await createAuditEngine({arxiv:arxiv(),crossref:crossref({work:async()=>({message:work({DOI:'10.1234/other'})})})}).check(before)
  assert.equal(result.after,undefined);assert.equal(result.reason,'identity_conflict');assert.ok(result.candidate.reasons.includes('doi'))
})
test('without a DOI hint the query uses official metadata, and journal text alone cannot promote publication',async()=>{
  let query
  const result=await createAuditEngine({arxiv:arxiv({record:async()=>official({publicationDoi:null})}),crossref:crossref({search:async input=>{query=input;return{message:{items:[work()]}}}})}).check(before.replace('A Study','DINO: A Study'))
  assert.deepEqual(query,{title:'A Study',authors:'Alice Smith and Bob Jones'});assert.equal(result.status,'update');assert.match(result.after,/Verified Journal/)
  const miss=await createAuditEngine({arxiv:arxiv({record:async()=>official({publicationDoi:null})}),crossref:crossref({search:async()=>({message:{items:[]}})})}).check(before)
  assert.equal(miss.after,undefined);assert.equal(miss.reason,'no_match')
})
test('unconfigured, absent and timed out arXiv results stay incomplete without blind publication fallback',async()=>{
  for(const provider of [undefined,arxiv({configured:false}),arxiv({record:async()=>null}),arxiv({record:async()=>{throw new AuditProviderError('timeout')}})]){
    let calls=0
    const result=await createAuditEngine({arxiv:provider,crossref:crossref({work:async()=>calls++,search:async()=>calls++})}).check(before)
    assert.equal(result.after,undefined);assert.equal(calls,0);assert.ok(result.sources.some(row=>row.source==='arxiv'))
    assert.ok(['not_configured','arxiv_no_match','timeout'].includes(result.reason))
  }
})
test('explicit preprint state and contradictory source IDs never request publication metadata',async()=>{
  let calls=0
  const engine=createAuditEngine({arxiv:arxiv({record:async()=>{calls++;return official()}}),crossref:crossref()})
  const skip=await engine.check(before.replace(',note=',',pubstate={preprint},note='));assert.equal(skip.status,'skipped');assert.equal(calls,0)
  const conflict=await engine.check(before.replace(',note=',',url={https://arxiv.org/abs/2401.54321},note='));assert.equal(conflict.reason,'invalid_identity');assert.equal(conflict.after,undefined);assert.equal(calls,0)
})
test('abbreviated inline authors must also agree with the complete official arXiv author list',async()=>{
  const reference={title:'A Study',authors:['A. Smith'],truncated:true,venue:'arXiv',year:'2024',bibtex:before.replace('Alice Smith and Bob Jones','A. Smith and others')}
  const good=await createAuditEngine({arxiv:arxiv(),crossref:crossref()}).checkInline(reference)
  assert.equal(good.readOnly,true);assert.equal(good.after,undefined);assert.ok(good.reference?.includes('Verified Journal'))
  const bad=await createAuditEngine({arxiv:arxiv(),crossref:crossref({work:async()=>({message:work({author:[{given:'Alice',family:'Smith'},{given:'Other',family:'Person'}]})})})}).checkInline(reference)
  assert.equal(bad.after,undefined);assert.equal(bad.reference,undefined);assert.ok(bad.candidate.reasons.includes('author'))
})

test('explicit preprint state also skips an arXiv HTML URL without an eprint field',async()=>{
  let calls=0
  const local='@misc{key,title={A Study},author={Alice Smith and Bob Jones},year={2024},url={https://arxiv.org/html/2401.12345v2},pubstate={preprint}}'
  const result=await createAuditEngine({arxiv:arxiv({record:async()=>{calls++;return official()}}),crossref:crossref()}).check(local)
  assert.equal(result.status,'skipped');assert.equal(calls,0)
})
