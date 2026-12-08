import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { parseCitationHealth, cachedCitationHealth, retainCitationHealth } from '../module/audit/lattice/health.mjs'
const doi='10.1234/example', now=Date.parse('2026-11-08T01:00:00.000Z')
const payload=items=>({message:{items,'total-results':items.length}})
const notice=(type,target=doi,date='2026-11-01T00:00:00Z')=>({DOI:'10.5678/notice',URL:'javascript:alert(1)','update-to':[{DOI:target,type,source:'publisher',updated:{'date-time':date}}]})
test('original exact-DOI notice selection ignores other papers and keeps the most serious/latest notice',()=>{
  const found=parseCitationHealth(payload([notice('retraction','10.1234/unrelated'),notice('correction'),notice('expression_of_concern'),notice('partial_retraction',doi,'2026-11-02T00:00:00Z'),notice('retraction',doi.toUpperCase(),'2026-11-03T00:00:00Z')]),doi,now)
  assert.equal(found.kind,'retracted');assert.equal(found.updateType,'retraction');assert.equal(found.date,'2026-11-03');assert.equal(found.source,'publisher');assert.equal(found.checkedAt,new Date(now).toISOString());assert.equal(found.stale,false)
  assert.equal(found.link,'https://doi.org/10.5678/notice');assert.equal(found.limited,false)
})
test('all pinned notice synonyms retain their original meaning; unknown is never a healthy verdict',()=>{
  const cases={retraction:'retracted',partial_retraction:'retracted',withdrawal:'retracted',removal:'retracted',expression_of_concern:'expressionOfConcern',correction:'corrected',corrigendum:'corrected',erratum:'corrected',addendum:'corrected',clarification:'corrected',new_version:'replaced',new_edition:'replaced',replacement:'replaced',reinstatement:'replaced',something_new:'unknown',constructor:'unknown',toString:'unknown'}
  for(const [type,kind]of Object.entries(cases))assert.equal(parseCitationHealth(payload([notice(type)]),doi,now).kind,kind,type)
  assert.equal(parseCitationHealth(payload([notice('__proto__')]),doi,now).kind,'unknown')
  const noNotice=parseCitationHealth(payload([notice('retraction','10.1234/unrelated')]),doi,now)
  assert.equal(noNotice.kind,'unknown');assert.equal(noNotice.link,undefined)
})
test('malformed responses/identities fail safely; oversized notice lists remain explicitly incomplete',()=>{
  for(const value of [null,{}, {message:{}},{message:{items:'bad'}},payload([null])])assert.throws(()=>parseCitationHealth(value,doi,now),/unavailable/)
  assert.throws(()=>parseCitationHealth(payload([]),'not-a-doi',now),/Invalid DOI/)
  const many={message:{items:[notice('correction')],'total-results':25}}
  assert.equal(parseCitationHealth(many,doi,now).limited,true)
  const expanded=notice('correction');expanded['update-to']=Array.from({length:201},()=>({DOI:'10.1234/other',type:'retraction'}))
  assert.equal(parseCitationHealth(payload([expanded]),doi,now).limited,true)
  const unsafe=notice('correction');unsafe.DOI='not-a-doi';unsafe.URL='http://127.0.0.1/private'
  assert.equal(parseCitationHealth(payload([unsafe]),doi,now).link,undefined)
})
test('expired known notices remain visible on failed refresh and a successful fresh response replaces them',()=>{
  const original=parseCitationHealth(payload([notice('retraction')]),doi,now-25*60*60*1000)
  const cached=cachedCitationHealth(original,now);assert.equal(cached.kind,'retracted');assert.equal(cached.stale,true);assert.equal(original.stale,false)
  const failed=retainCitationHealth(original,null,now);assert.equal(failed.kind,'retracted');assert.equal(failed.stale,true);assert.equal(failed.checkedAt,original.checkedAt)
  const fresh=parseCitationHealth(payload([]),doi,now)
  assert.deepEqual(retainCitationHealth(original,fresh,now),fresh)
  assert.equal(retainCitationHealth(null,null,now).kind,'unavailable')
  assert.equal(cachedCitationHealth(fresh,now).stale,false)
})
test('ported notice code/source and every changed runtime boundary are recorded',async()=>{
  const dir=new URL('../module/audit/lattice/',import.meta.url),manifest=JSON.parse(await fs.readFile(new URL('upstream.json',dir),'utf8'))
  assert.equal(manifest.commit,'c8c19080c177c28439e1dc810c6e5201ad2fb431');assert.equal(manifest.license,'Apache-2.0')
  for(const [name,hash]of Object.entries(manifest.files))assert.equal(createHash('sha256').update(await fs.readFile(new URL(name,dir))).digest('hex'),hash)
  assert.match(manifest.adaptations.join(' '),/port/);assert.match(manifest.adaptations.join(' '),/link|notice|queue/i)
})
