import test from 'node:test'
import assert from 'node:assert/strict'
import { createManifestHandler } from '../module/audit/manifest-handler.mjs'
const id=n=>n.toString(16).padStart(24,'0'),projectId=id(1),userId=id(2)
const tree={_id:projectId,rootFolder:[{_id:id(3),docs:[{_id:id(4),name:'refs.bib',lines:['PRIVATE MANUSCRIPT']}]}]}
const response=()=>({statusCode:200,set(){return this},status(value){this.statusCode=value;return this},json(body){this.body=body;return this}})
const request=()=>({parsed:{params:{project_id:projectId},query:{user_id:userId}}})
test('the private metadata route returns no manuscript and checks native write access twice',async()=>{
  let authorized=0,reads=0
  const handler=createManifestHandler({readRequest:req=>req.parsed,canWrite:async()=>{authorized++;return true},getProject:async()=>{reads++;return tree}}),res=response()
  await handler(request(),res);assert.equal(res.statusCode,200);assert.equal(authorized,2);assert.equal(reads,1)
  assert.deepEqual(res.body.documents,[{id:id(4),path:'refs.bib'}]);assert.doesNotMatch(JSON.stringify(res.body),/PRIVATE MANUSCRIPT/)
})
test('revocation during metadata reading prevents a manifest response',async()=>{
  let calls=0
  const handler=createManifestHandler({readRequest:req=>req.parsed,canWrite:async()=>++calls===1,getProject:async()=>tree}),res=response()
  await handler(request(),res);assert.equal(res.statusCode,403);assert.equal(res.body.documents,undefined)
})
test('invalid identity or denied writers do not read project metadata',async()=>{
  let reads=0
  const handler=createManifestHandler({readRequest:req=>req.parsed,canWrite:async()=>false,getProject:async()=>{reads++;return tree}})
  const res=response();await handler(request(),res);assert.equal(res.statusCode,403)
  const bad=request();bad.parsed.query.user_id={$ne:null};const invalid=response();await handler(bad,invalid);assert.equal(invalid.statusCode,400);assert.equal(reads,0)
})
test('native schema rejection remains a safe400 response without exposing parser details',async()=>{
  const handler=createManifestHandler({readRequest:()=>{throw Error('PRIVATE parser details')},canWrite:async()=>assert.fail('Invalid request authorized'),getProject:async()=>assert.fail('Invalid request read metadata')}),res=response()
  await handler(request(),res);assert.equal(res.statusCode,400);assert.doesNotMatch(JSON.stringify(res.body),/PRIVATE/)
})
