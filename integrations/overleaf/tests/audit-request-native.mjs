import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createAuditRequestReader } from '../module/audit/request.mjs'
const upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url),here=createRequire(import.meta.url)
here(new URL('.pnp.cjs',upstream).pathname).setup()
const native=createRequire(new URL('services/web/package.json',upstream))('@overleaf/validation-tools')
const reader=createAuditRequestReader(native)
test('actual native parseReq reads validated values without touching locked input accessors',()=>{
  const req={[Symbol.for('overleaf.lockdown.installed')]:true,[Symbol.for('overleaf.lockdown.rawParams')]:{Project_id:'a'.repeat(24)},[Symbol.for('overleaf.lockdown.rawBody')]:{confirmed:true},[Symbol.for('overleaf.lockdown.rawQuery')]:{}}
  for(const key of ['body','params','query'])Object.defineProperty(req,key,{get(){throw Error('Locked native input')}})
  assert.equal(reader(req).params.Project_id,'a'.repeat(24));assert.equal(reader(req).body.confirmed,true)
})
test('actual native validation rejects malformed project identity with a safe error',()=>{
  assert.throws(()=>reader({params:{Project_id:{$ne:null}},body:{}}),error=>error.status===400)
})
