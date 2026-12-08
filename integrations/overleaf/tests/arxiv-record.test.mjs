import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {parseBibEntry} from '../module/audit/bibtex.mjs'
import {parseArxivId,arxivReference} from '../module/audit/arxiv-identity.mjs'
import {parseArxivRecord} from '../module/audit/arxiv-record.mjs'
const here=createRequire(import.meta.url),upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url)
here(new URL('.pnp.cjs',upstream).pathname).setup()
const {Parser}=createRequire(new URL('services/web/package.json',upstream))('xml2js')
import {atom} from './arxiv-fixtures.mjs'
const parse=(xml,id='2401.12345')=>parseArxivRecord(xml,id,{Parser})
test('arXiv identifiers preserve explicit versions and reject contradictory source identities',()=>{
  for(const [raw,want] of [['arXiv:2401.12345v2','2401.12345v2'],['https://arxiv.org/pdf/hep-th/9901001v3.pdf?download=1','hep-th/9901001v3'],['https://doi.org/10.48550/arXiv.2401.12345','2401.12345']])assert.equal(parseArxivId(raw)?.id,want)
  for(const raw of ['2413.12345','2401.12345v0','https://arxiv.org.evil/abs/2401.12345','https://user@arxiv.org/abs/2401.12345','https://arxiv.org:8443/abs/2401.12345','2401.12345/private'])assert.equal(parseArxivId(raw),null)
  const ref=raw=>arxivReference(parseBibEntry(raw))
  assert.equal(ref('@misc{k,eprint={2401.12345},url={https://arxiv.org/abs/2401.12345v2},archiveprefix={arXiv}}').id,'2401.12345v2')
  for(const fields of ['eprint={2401.12345},url={https://arxiv.org/abs/2401.54321}','eprint={2401.12345v1},doi={10.48550/arXiv.2401.12345v2}','eprint=unknown,archiveprefix={arXiv}','eprint=unknown','eprint={2401.12345},archiveprefix={HAL}'])assert.throws(()=>ref('@misc{k,'+fields+'}'),error=>error.code==='invalid_identity')
})
test('official Atom metadata renders a safe preprint without promoting author supplied publication hints',async()=>{
  const record=await parse(atom({title:'A &amp; B Study'})),fields=parseBibEntry(record.bibtex).fields
  assert.equal(record.arxivId,'2401.12345v2');assert.equal(record.publicationDoi,'10.1234/published')
  assert.equal(fields.get('author').value,'Alice Smith and Bob Jones');assert.equal(fields.get('title').value,String.raw`A \& B Study`)
  assert.equal(fields.get('year').value,'2024');assert.equal(fields.get('eprint').value,'2401.12345')
  assert.equal(fields.get('doi'),undefined);assert.equal(fields.get('journal'),undefined)
  assert.equal(fields.get('url').value,'https://arxiv.org/abs/2401.12345v2')
  assert.equal(record.journalReference,'Author supplied journal claim')
  assert.equal(await parse('<feed xmlns="http://www.w3.org/2005/Atom"/>'),null)
  await parse(atom(),'2401.12345v2')
})
test('Atom identity, namespaces, ambiguous fields, XML declarations/entities and structural bounds fail closed',async()=>{
  for(const xml of [atom({id:'2401.54321v2'}),atom().replace('<title>A Study</title>','<title>A Study</title><title>Other</title>'),atom().replace('http://www.w3.org/2005/Atom','https://evil.invalid'),atom().replace('http://arxiv.org/schemas/atom','https://evil.invalid'),atom({authors:[]}),atom({doi:'invalid'}),atom({title:'<b>Hidden markup</b>'}),'<bad>', '<!DOCTYPE feed [<!ENTITY secret SYSTEM "file:///etc/passwd">]>'+atom({title:'&secret;'}),atom({title:'<x>'.repeat(40)+'text'+'</x>'.repeat(40)}),atom({authors:Array(257).fill('Alice Smith')})])await assert.rejects(parse(xml),error=>['malformed','too_large'].includes(error.code))
  await assert.rejects(parse(atom(),'2401.12345v1'),error=>error.code==='malformed')
  await assert.rejects(parse(atom({title:'x'.repeat(512*1024)})),error=>error.code==='too_large')
})
