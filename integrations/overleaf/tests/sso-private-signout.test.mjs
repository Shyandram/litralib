import test from 'node:test'
import assert from 'node:assert/strict'
import {createPrivateSignOut} from '../module/sso/private-signout.mjs'
function response(){return{headers:{},statusCode:200,set(name,value){this.headers[name]=value;return this},status(code){this.statusCode=code;return this},json(body){this.body=body;return this}}}
test('LitraLib sign-out removes that account\'s Writer sessions, only with the private secret and a valid account',async()=>{
  const removed=[],handler=createPrivateSignOut({authorized:req=>req.ok===true,userForAccount:async id=>id==='admin'?'a'.repeat(24):null,removeSessions:async id=>{removed.push(id);return 2}})
  const call=async(req)=>{const res=response();await handler(req,res);return res}
  assert.equal((await call({ok:false,body:{accountId:'admin'}})).statusCode,401)
  assert.equal((await call({ok:true,body:{accountId:'x;y'}})).statusCode,400)
  assert.deepEqual((await call({ok:true,body:{accountId:'00000000-0000-4000-8000-000000000000'}})).body,{signedOut:0},'no Writer user yet')
  const done=await call({ok:true,body:{accountId:'admin'}});assert.deepEqual(done.body,{signedOut:2});assert.equal(done.headers['Cache-Control'],'no-store')
  assert.deepEqual(removed,['a'.repeat(24)])
  const broken=createPrivateSignOut({authorized:()=>true,userForAccount:async()=>{throw Error('db')},removeSessions:async()=>0}),res=response();await broken({body:{accountId:'admin'}},res);assert.equal(res.statusCode,502)
})
