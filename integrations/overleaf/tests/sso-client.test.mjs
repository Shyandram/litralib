import test from 'node:test'
import assert from 'node:assert/strict'
import {createSsoClient,validateClaims,safeWriterNext,callbackInput} from '../module/sso/client.mjs'
const origin='http://127.0.0.1:18319',secret='a'.repeat(64),code='b'.repeat(43),binding='c'.repeat(43)
const claims={accountId:'admin',displayName:'Library owner',email:'',role:'admin',admin:true,username:'admin'}
test('SSO client uses only fixed private endpoints and bounded binding-bound secret redemption',async()=>{
  let seen
  const client=createSsoClient({origin,secret,fetcher:async(url,options)=>{seen={url,options};return Response.json({data:claims})}})
  assert.deepEqual(await client.redeem({code,binding}),claims)
  assert.equal(seen.url,origin+'/api/writing/sso/redeem')
  assert.equal(seen.options.headers.Authorization,'Bearer '+secret)
  assert.deepEqual(JSON.parse(seen.options.body),{code,binding})
  assert.equal(seen.options.redirect,'error');assert.equal(seen.options.credentials,'omit')
  for(const bad of ['https://remote.example','http://127.0.0.1:18319/path','http://user:pass@127.0.0.1:18319'])assert.throws(()=>createSsoClient({origin:bad,secret}))
  await assert.rejects(client.redeem({code,binding:'wrong'}))
})
test('SSO role/admin claims are exact and unknown or contradictory identities cannot grant access',()=>{
  assert.deepEqual(validateClaims(claims),claims)
  for(const role of ['editor','editor-pro'])assert.equal(validateClaims({...claims,accountId:'11111111-2222-4333-8444-555555555555',role,admin:false}).role,role)
  for(const bad of [{...claims,role:'user'},{...claims,role:'editor'},{...claims,admin:false},{...claims,accountId:'../admin'},{...claims,displayName:'x'.repeat(300)}])assert.throws(()=>validateClaims(bad))
})
test('SSO status handles disabled accounts and rejects malformed, oversized or unavailable responses safely',async()=>{
  const good=createSsoClient({origin,secret,fetcher:async()=>Response.json({data:{accounts:{admin:{allowed:false},editor:{allowed:true,role:'editor',admin:false,displayName:'Editor'}}}})})
  assert.equal((await good.status(['admin'])).admin.allowed,false)
  assert.equal((await good.status(['editor'])).editor.role,'editor')
  for(const response of [new Response('oops'),Response.json({accounts:{}}),new Response('s'.repeat(65537)),new Response('secret error text',{status:500})]){
    const bad=createSsoClient({origin,secret,fetcher:async()=>response})
    await assert.rejects(bad.status(['admin']),error=>!error.message.includes(secret)&&!error.message.includes('secret error text'))
  }
})
test('SSO next and callback parameters cannot escape the mount, ambiguously decode, or repeat code/binding',()=>{
  assert.equal(safeWriterNext('/writer/project/abc?x=1'),'/writer/project/abc?x=1')
  assert.equal(safeWriterNext(undefined),'/writer/project')
  for(const bad of ['https://evil.test','//evil.test','/writer/../api/session','/writer/%2e%2e/api','/writer/project%2f..%2f..','/writer/litralib/sso','/writer/login','/writer/project\\x','/writer/project\n'])assert.throws(()=>safeWriterNext(bad))
  assert.deepEqual(callbackInput('/writer/litralib/sso?code='+code,'other=x; litralib_writer_sso='+binding),{code,binding,next:'/writer/project'})
  assert.throws(()=>callbackInput('/writer/litralib/sso?code='+code+'&code='+code,'litralib_writer_sso='+binding))
})

test('callback rejects missing or ambiguous browser binding cookies',()=>{
  for(const cookie of ['', 'litralib_writer_sso=wrong', 'litralib_writer_sso='+binding+'; litralib_writer_sso='+binding])assert.throws(()=>callbackInput('/writer/litralib/sso?code='+code,cookie))
})

test('library session versions pass through only as whole numbers, and sign-out posts the account to the fixed endpoint',async()=>{
  assert.equal(validateClaims({...claims,session:3}).session,3)
  for(const session of [-1,1.5,'3',null,2**60])assert.equal(Object.hasOwn(validateClaims({...claims,session}),'session'),false)
  assert.equal(Object.hasOwn(validateClaims(claims),'session'),false,'a library without versions still works')
  const statusClient=createSsoClient({origin,secret,fetcher:async()=>Response.json({data:{accounts:{editor:{allowed:true,role:'editor',admin:false,displayName:'Editor',session:7}}}})})
  assert.equal((await statusClient.status(['editor'])).editor.session,7)
  let seen
  const client=createSsoClient({origin,secret,fetcher:async(url,options)=>{seen={url,body:JSON.parse(options.body),auth:options.headers.Authorization};return Response.json({data:{signedOut:true}})}})
  assert.equal(await client.signout('editor'),true)
  assert.deepEqual(seen,{url:origin+'/api/writing/sso/signout',body:{accountId:'editor'},auth:'Bearer '+secret})
  await assert.rejects(client.signout('bad id!'),{status:400})
  const down=createSsoClient({origin,secret,fetcher:async()=>new Response('no',{status:500})})
  await assert.rejects(down.signout('editor'),{status:503})
})
