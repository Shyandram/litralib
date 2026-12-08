import test from 'node:test'
import assert from 'node:assert/strict'
import {createNativeTransactionClient} from '../module/audit/native-transactions.mjs'
const projectId='a'.repeat(24),input={operationId:'00000000-0000-4000-8000-000000000001',userId:'b'.repeat(24),documentId:'c'.repeat(24)}
test('native client fixes the service URL, preserves recovery query and uses only guarded endpoints',async()=>{
  const calls=[],client=createNativeTransactionClient({origin:'http://127.0.0.1:18323',fetcher:async(url,options)=>{calls.push([String(url),options]);return Response.json({schema:1,phase:'unknown'})}})
  await client.transact(projectId,{...input,kind:'apply'});await client.recover(projectId,input)
  assert.equal(calls[0][0],`http://127.0.0.1:18323/project/${projectId}/litralib/bibliography-transaction`);assert.equal(calls[0][1].method,'POST');assert.equal(calls[0][1].redirect,'manual')
  assert.match(calls[1][0],new RegExp('/bibliography-operation/'+input.operationId+'\\?user_id='+input.userId+'&doc_id='+input.documentId+'$'));assert.equal(calls[1][1].method,'GET')
})
test('missing or redirected native service never falls back; over-budget responses are refused',async()=>{
  for(const status of [302,404,500,200]){
    let calls=0;const client=createNativeTransactionClient({origin:'http://127.0.0.1:18323',fetcher:async()=>{calls++;return new Response('x'.repeat(8193),{status})}})
    await assert.rejects(client.transact(projectId,{}));assert.equal(calls,1)
  }
})
test('figure native client selects its dedicated guarded routes and bounded larger patch allowance',async()=>{
  const calls=[],client=createNativeTransactionClient({origin:'http://127.0.0.1:18323',family:'figure',maxRequestBytes:2*1024*1024,fetcher:async(url,request)=>{calls.push([String(url),request]);return Response.json({schema:1,phase:'unknown'})}})
  await client.transact(projectId,{...input,patch:'x'.repeat(65536)});await client.recover(projectId,input)
  assert.ok(calls[0][0].endsWith('/litralib/figure-transaction'));assert.match(calls[1][0],/\/litralib\/figure-operation\//)
  await assert.rejects(client.transact(projectId,{patch:'x'.repeat(2*1024*1024)}),/too large/);assert.equal(calls.length,2)
})
