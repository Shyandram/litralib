import test from 'node:test'
import assert from 'node:assert/strict'
import { identityConflicts, authorNames } from '../module/audit/identity.mjs'
import * as proposals from '../module/audit/proposal.mjs'
const {proposeMetadata,parseBibEntry,cleanupBibliography}=proposals
const bib=(fields,kind='article')=>`@${kind}{localKey, ${fields}}`
const base='title={A Study}, author={Smith, Alice and R{\\\'e}, Bob}, year={2024}, journal={Old Journal}, doi={10.1234/x}'
const remote='title={A Study}, author={Alice Smith and Bob Ré}, year={2025}, journal={New Journal}, doi={https://doi.org/10.1234/X}'
test('genuine ordered author identity permits TeX accents/name order and rejects different or repeated people',()=>{
  assert.deepEqual(identityConflicts(bib(base),bib(remote)),[])
  assert.ok(identityConflicts(bib(base),bib(remote.replace('Alice Smith and Bob Ré','Bob Ré and Alice Smith'))).includes('author'))
  assert.ok(identityConflicts(bib(base),bib(remote.replace('Bob Ré','Bob Ré and Alice Smith'))).includes('author'))
  assert.notDeepEqual(authorNames('{A and B}'),authorNames('A and B'),'Corporate groups are not separate people')
})
test('title names, DOI/year/type and Findings identity evidence cannot be silently changed',()=>{
  for(const [change,reason]of [[remote.replace('10.1234/X','10.1234/other'),'doi'],[remote.replace('2025','2030'),'year'],[remote.replace('A Study','A Different Study'),'title']])assert.ok(identityConflicts(bib(base),bib(change)).includes(reason))
  assert.ok(identityConflicts(bib(base,'book'),bib(remote)).includes('ENTRYTYPE'))
  const acl='title={A Study},author={Alice Smith and Bob Ré},year={2024},doi={10.18653/v1/2024.findings-test.1},booktitle={Main Conference}'
  assert.ok(identityConflicts(bib(acl,'inproceedings'),bib(acl,'inproceedings')).includes('venue'))
  assert.deepEqual(identityConflicts(bib(base.replace('A Study','SOLO: A Study')),bib(remote)),[])
  assert.ok(identityConflicts(bib(base.replace('A Study','SOLO: A Study')),bib(remote.replace('A Study','OTHER: A Study'))).includes('title'))
})
test('proposal changes allowed metadata while retaining exact local expressions, protection and comments',()=>{
  const before='@article{localKey,\n  title={{A Study}}, % title stays protected\n  author={Smith, Alice and R{\\\'e}, Bob},\n  year = {2024},\n  journal = venueMacro,\n  month = jan,\n  note = {Private local note},\n  custom = localMacro # { suffix}\n}'
  const result=proposeMetadata(before,bib(remote))
  assert.equal(result.status,'update');assert.equal(result.before,before)
  assert.ok(result.after.includes('title={{A Study}}, % title stays protected'))
  for(const original of ['month = jan','note = {Private local note}','custom = localMacro # { suffix}','author={Smith, Alice and R{\\\'e}, Bob}'])assert.ok(result.after.includes(original),original)
  assert.ok(result.changes.some(change=>change.field==='journal'));assert.ok(result.changes.some(change=>change.field==='doi'))
  assert.equal(parseBibEntry(result.after).key,'localKey')
})
test('field boundaries exclude trailing comments and allow safe insertion without swallowing delimiters',()=>{
  const before=bib(base.replace('journal={Old Journal}, doi={10.1234/x}','journal={Old Journal} % retained\n'))
  const result=proposeMetadata(before,bib(remote))
  assert.equal(result.status,'update');assert.ok(result.after.includes('% retained'))
  const entry=parseBibEntry(result.after);assert.equal(entry.fields.get('doi').value,'10.1234/x')
  assert.equal(entry.limited,false)
})
test('BibLaTeX aliases are updated in place and unsafe source/identity ambiguity never offers an applicable replacement',()=>{
  const before=bib(base.replace('year={2024}','date={2024-05}').replace('journal={Old Journal}','journaltitle={Old Journal}'))
  const result=proposeMetadata(before,bib(remote));assert.equal(result.status,'update')
  const after=parseBibEntry(result.after);assert.equal(after.fields.get('date').value,'2025');assert.equal(after.fields.has('year'),false);assert.equal(after.fields.get('journaltitle').value,'New Journal');assert.equal(after.fields.has('journal'),false)
  for(const bad of [bib(base+', title={duplicate}'),bib(base.replace('title={A Study}','title=unknownMacro')),bib(base+', ???')]){const check=proposeMetadata(bad,bib(remote));assert.equal(check.status,'unavailable');assert.equal(check.after,undefined)}
})
test('remote text cannot inject executable TeX and metadata candidates retain local citation keys',()=>{
  const unsafe=remote.replace('New Journal',String.raw`A \input{/private} & unsafe journal`)
  const result=proposeMetadata(bib(base),bib(unsafe).replace('localKey','remoteKey'))
  assert.equal(result.status,'update');assert.equal(parseBibEntry(result.after).key,'localKey')
  assert.doesNotMatch(result.after,/journal\s*=\s*\{A \\input\{/)
  assert.match(result.after,/textbackslash/)
})

test('published upgrade removes obsolete venue/preprint fields but retains provenance and comments',()=>{
  const before=bib('title={A Study},author={Alice Smith and Bob Ré},year={2024},journal={arXiv preprint},primaryclass={cs.AI},eprint={2401.00001},archiveprefix={arXiv},howpublished={arXiv preprint 2401.00001},note={Private note}')
  const after=proposeMetadata(before,bib(remote.replace('journal={New Journal}','booktitle={Conference}'),'inproceedings'),{published:true})
  assert.equal(after.status,'update')
  const entry=parseBibEntry(after.after)
  for(const key of ['journal','primaryclass','howpublished'])assert.equal(entry.fields.has(key),false,key)
  for(const key of ['eprint','archiveprefix','note'])assert.ok(entry.fields.has(key),key)
  assert.equal(entry.fields.get('booktitle').value,'Conference')
  assert.ok(after.changes.some(change=>change.field==='journal'&&change.after===''))
})
test('source typography can correct unprotected casing but retains already protected title words',()=>{
  const result=proposeMetadata(bib(base.replace('A Study','Imagenet Study')),bib(remote.replace('A Study','ImageNet Study')))
  assert.equal(result.status,'update');assert.match(result.after,/ImageNet Study/)
  const protectedResult=proposeMetadata(bib(base.replace('A Study','{Imagenet} Study')),bib(remote.replace('A Study','ImageNet Study')))
  assert.match(protectedResult.after,/\{Imagenet\} Study/)
})
test('identity conflicts retain only a bounded non-applicable candidate',()=>{
  const result=proposeMetadata(bib(base),'x'.repeat(20000))
  assert.equal(result.status,'unavailable');assert.equal(result.after,undefined)
  assert.ok(Buffer.byteLength(result.candidate.bibtex)<=16384)
  assert.equal(result.candidate.truncated,true)
})
test('genuine local cleanup protects mixed case, deduplicates only exact names and removes annual volumes',()=>{
  const before='@article{key, title={ImageNet and {BERT} Few-Shot Learners},author={Smith, Alice and Alice Smith and Li Wang and Wang Li and Research Team},journal={TMLR},year={2024},volume={2024},month=jan,note={Keep me}}'
  const result=cleanupBibliography(before);assert.equal(result.status,'update')
  const entry=parseBibEntry(result.after)
  assert.equal(entry.fields.get('title').value,'{ImageNet} and {BERT} Few-Shot Learners')
  assert.equal(entry.fields.get('author').value,'Smith, Alice and Li Wang and Wang Li and {Research Team}')
  assert.equal(entry.fields.has('volume'),false);assert.match(result.after,/month=jan/);assert.match(result.after,/note=\{Keep me\}/)
  assert.equal(cleanupBibliography(before.replace('TMLR','Another Journal')).changes.some(c=>c.field==='volume'),false)
  assert.equal(cleanupBibliography(bib('title=titleMacro,author=authorMacro,year={2024}')).status,'checked')
  const invalid=bib(base+',???');assert.equal(cleanupBibliography(invalid).status,'unavailable')
})
test('literal escapes and accents compare safely while unknown identity commands stay non-applicable',()=>{
  const local=bib('title={R{\\\'e} & Co},author={Alice Smith},year={2024},doi={10.1234/x},journal={Old}')
  const remote=bib('title={Ré \\& Co},author={Alice Smith},year={2024},doi={10.1234/x},journal={New \\& Co}')
  const result=proposeMetadata(local,remote)
  assert.equal(result.status,'update')
  assert.match(result.after,/journal=\{New \\& Co\}/)
  assert.doesNotMatch(result.after,/textbackslash/)
  assert.equal(proposeMetadata(local,remote.replace('Ré \\& Co',String.raw`Ré \input{secret}`)).status,'unavailable')
})
