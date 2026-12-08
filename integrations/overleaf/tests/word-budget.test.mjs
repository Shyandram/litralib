import test from 'node:test'
import assert from 'node:assert/strict'
import {wordcountFingerprint} from '../module/checklist/wordcount-proof.mjs'
import {createWordMeasurement} from '../module/checklist/measurement.mjs'
const body=()=>({compile:{rootResourcePath:'main.tex',options:{syncType:'full',imageName:'native'},resources:[{path:'main.tex',content:'One two three.'},{path:'parts/child.tex',content:'Four five.'},{path:'figure.pdf',url:'http://history/blob/immutable-hash',modified:1}]}})
const scope={projectId:'a'.repeat(24),userId:'b'.repeat(24)},counts=()=>({textWords:5,headWords:2,outside:1,errors:0,messages:''})
test('full resource fingerprint is order independent and binds root, included text, image and immutable asset identity',()=>{
  const first=body(),reordered=body();reordered.compile.resources.reverse();assert.equal(wordcountFingerprint(first),wordcountFingerprint(reordered))
  for(const change of[value=>value.compile.rootResourcePath='parts/child.tex',value=>value.compile.resources[1].content+=' Changed',value=>value.compile.options.imageName='other',value=>value.compile.resources[2].url+='-other']){const next=body();change(next);assert.notEqual(wordcountFingerprint(first),wordcountFingerprint(next))}
  for(const change of[value=>value.compile.options.syncType='incremental',value=>value.compile.resources.push(value.compile.resources[0]),value=>value.compile.resources[0].path='../escape',value=>value.compile.resources[0].url='http://extra']){const next=body();change(next);assert.throws(()=>wordcountFingerprint(next))}
})
function fixture(){let snapshots=0,changed=false,allowed=true,receiptMismatch=false,partial=false;const first=body()
  const api=createWordMeasurement({authorize:async()=>allowed,build:async()=>{snapshots++;const next=body();if(changed&&snapshots>1)next.compile.resources[1].content+=' Changed';return next},count:async request=>({texcount:{...counts(),...(partial?{errors:1,messages:'!!! unrecognized macro !!!'}:{})},writerCount:{version:1,root:request.compile.rootResourcePath,fingerprint:receiptMismatch?'0'.repeat(64):wordcountFingerprint(request)}}),now:()=>0})
  return{api,change:()=>changed=true,revoke:()=>allowed=false,mismatch:()=>receiptMismatch=true,partial:()=>partial=true,first}}
test('measurement sums the original Lattice text/header/caption semantics only for a matching current native receipt',async()=>{
  const f=fixture(),result=await f.api(scope,new AbortController().signal);assert.equal(result.words.total,8);assert.equal(result.words.source,'texcount');assert.equal(result.root,'main.tex');assert.equal(result.measuredAt,'1970-01-01T00:00:00.000Z')
})
test('changed resources, wrong receipts, partial results, revoked scope and cancellation never yield a budget pass',async()=>{
  for(const mutate of['change','mismatch','partial','revoke']){const f=fixture();f[mutate]();await assert.rejects(f.api(scope,new AbortController().signal))}
  const f=fixture(),controller=new AbortController();controller.abort();await assert.rejects(f.api(scope,controller.signal))
  let checks=0;const api=createWordMeasurement({authorize:async()=>++checks===1,build:async()=>body(),count:async request=>({texcount:counts(),writerCount:{version:1,root:'main.tex',fingerprint:wordcountFingerprint(request)}})});await assert.rejects(api(scope,new AbortController().signal),/access|permission/i)
})
test('canceling during a native snapshot wait stops the measurement without waiting for that read',async()=>{
  const controller=new AbortController(),api=createWordMeasurement({authorize:async()=>true,build:()=>new Promise(()=>{}),count:async()=>assert.fail()})
  const pending=api(scope,controller.signal);await new Promise(resolve=>setImmediate(resolve));controller.abort(Error('request closed'))
  await Promise.race([assert.rejects(pending,/closed/),new Promise((_,reject)=>setTimeout(()=>reject(Error('canceled snapshot remained pending')),50))])
})
