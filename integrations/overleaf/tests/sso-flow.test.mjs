import test from 'node:test'
import assert from 'node:assert/strict'
import {createSsoFlow} from '../module/sso/flow.mjs'
const code='b'.repeat(43),binding='c'.repeat(43),claims={accountId:'admin',displayName:'Owner',email:'',role:'admin',admin:true},uid='a'.repeat(24)
function response(){return{headers:{},statusCode:200,set(name,value){this.headers[name]=value;return this},cookie(name,value,options){this.cleared={name,value,options};return this},redirect(code,path){this.statusCode=code;this.location=path;return this},status(code){this.statusCode=code;return this},json(value){this.body=value;return this}}}
function fixture(){let now=1000,redeems=0,logins=0,status=claims;const sessions=[];const users={provision:async()=>({_id:uid}),sync:async()=>{}};const client={redeem:async()=>{redeems++;return claims},status:async()=>({admin:{...status,allowed:true}})};const flow=createSsoFlow({client,users,issuer:'https://library.test',publicLibraryOrigin:'https://library.test',now:()=>now,ttlMs:1000,login:async(req,res,user,marker,next)=>{logins++;req.session.nativeLibrarySso=marker;res.redirect(303,next)}});return{flow,client,users,advance:()=>now+=1100,setStatus:value=>status=value,counters:()=>({redeems,logins}),req:()=>({method:'GET',originalUrl:'/writer/litralib/sso?code='+code+'&next=%2Fwriter%2Fproject',headers:{cookie:'litralib_writer_sso='+binding},session:{destroy(cb){sessions.push('destroyed');cb()}}}),sessions}}
test('SSO callback binds cookie, uses native login and immediately redirects with no-referrer/no-store',async()=>{const f=fixture(),req=f.req(),res=response();await f.flow.callback(req,res);assert.deepEqual(f.counters(),{redeems:1,logins:1});assert.equal(res.statusCode,303);assert.equal(res.location,'/writer/project');assert.equal(res.headers['Referrer-Policy'],'no-referrer');assert.equal(res.headers['Cache-Control'],'no-store');assert.equal(res.cleared.options.path,'/writer/litralib/sso');assert.equal(res.cleared.options.maxAge,0);assert.equal(req.session.nativeLibrarySso.accountId,'admin')})
test('invalid browser binding and failed redemption never provision/log in or render credentials',async()=>{for(const missing of[true,false]){const f=fixture(),req=f.req(),res=response();if(missing)req.headers.cookie='';else f.client.redeem=async()=>{throw Error('private failure')};await f.flow.callback(req,res);assert.equal(f.counters().logins,0);assert.equal(res.statusCode,303);assert.equal(res.location,'/writer/login?sso=failed');assert.equal(res.body,undefined);assert.equal(res.cleared.options.maxAge,0)}})
test('status refresh updates role/admin before access and denied/failed expired checks destroy session',async()=>{const f=fixture(),req=f.req(),res=response();await f.flow.callback(req,res);req.nativeUserId=uid;let next=0;await f.flow.gate(req,response(),()=>next++);assert.equal(next,1);f.advance();f.setStatus({...claims,role:'editor',admin:false});await f.flow.gate(req,response(),()=>next++);assert.equal(next,2);assert.equal(req.session.nativeLibrarySso.admin,false);f.advance();f.client.status=async()=>({admin:{allowed:false}});await f.flow.gate(req,response(),()=>next++);assert.equal(next,2);assert.equal(f.sessions.length,1)})
test('unauthenticated Writer content redirects into library sign-in, JSON mutations get401',async()=>{const f=fixture(),req={...f.req(),originalUrl:'/writer/project/'+uid,headers:{accept:'text/html'},nativeUserId:null},res=response();await f.flow.gate(req,res,()=>assert.fail());assert.equal(res.statusCode,303);assert.match(res.location,/^https:\/\/library\.test\/api\/writing\/signin\?next=/);req.method='POST';req.headers.accept='application/json';const denied=response();await f.flow.gate(req,denied,()=>assert.fail());assert.equal(denied.statusCode,401)})

test('callback throttling and limiter failures still clear binding and redirect without rendering a code URL',async()=>{
  for(const reason of [{remainingPoints:0},Error('Redis unavailable')]){
    let redeemed=0
    const flow=createSsoFlow({client:{redeem:async()=>{redeemed++;return claims}},users:{provision:async()=>({_id:uid})},issuer:'https://library.test',publicLibraryOrigin:'https://library.test',login:async()=>{},admit:async()=>{throw reason}})
    const req={method:'GET',originalUrl:'/writer/litralib/sso?code='+code,headers:{cookie:'litralib_writer_sso='+binding},session:{}},res=response()
    await flow.callback(req,res)
    assert.equal(redeemed,0);assert.equal(res.statusCode,303);assert.equal(res.location,'/writer/login?sso=failed');assert.equal(res.headers['Referrer-Policy'],'no-referrer');assert.equal(res.headers['Cache-Control'],'no-store');assert.equal(res.cleared.options.maxAge,0);assert.equal(res.body,undefined)
  }
})

test('signing out of LitraLib signs Writer out at the next check, and an expired page goes straight back through LitraLib sign-in',async()=>{
  const f=fixture()
  f.client.redeem=async()=>({...claims,session:4});f.setStatus({...claims,session:4})
  const req=f.req();await f.flow.callback(req,response());req.nativeUserId=uid
  assert.equal(req.session.nativeLibrarySso.session,4)
  let next=0;f.advance();await f.flow.gate(req,response(),()=>next++);assert.equal(next,1,'same library session: Writer continues')
  f.advance();f.setStatus({...claims,session:5})
  req.originalUrl='/writer/project/'+uid;req.headers={accept:'text/html'}
  const res=response();await f.flow.gate(req,res,()=>next++)
  assert.equal(next,1);assert.deepEqual(f.sessions,['destroyed'])
  assert.equal(res.statusCode,303);assert.equal(res.location,'https://library.test/api/writing/signin?next='+encodeURIComponent('/writer/project/'+uid),'no Writer login page in between')
  const json=response();req.session={destroy(cb){cb()}};req.session.nativeLibrarySso={};req.headers={accept:'application/json'}
  await f.flow.gate(req,json,()=>next++);assert.equal(json.statusCode,401)
})

test('signing out of Writer asks LitraLib to sign the account out and lands on the LitraLib home, even when the library is down',async()=>{
  const calls=[],failures=[]
  const flow=createSsoFlow({client:{signout:async id=>{calls.push(id);if(id==='down')throw Object.assign(Error('x'),{status:503});return true}},users:{},issuer:'https://library.test',publicLibraryOrigin:'https://library.test',login:async()=>{},onFailure:value=>failures.push(value)})
  assert.equal(await flow.signOut('acct-1'),'https://library.test/')
  assert.equal(await flow.signOut('down'),'https://library.test/')
  assert.equal(await flow.signOut(undefined),'https://library.test/')
  assert.deepEqual(calls,['acct-1','down']);assert.deepEqual(failures,[{phase:'signout',status:503}])
})

test('a Writer session from before session versions adopts the current version instead of signing out',async()=>{
  const f=fixture(),req=f.req();await f.flow.callback(req,response());req.nativeUserId=uid
  assert.equal(Object.hasOwn(req.session.nativeLibrarySso,'session'),false)
  f.advance();f.setStatus({...claims,session:9});let next=0
  await f.flow.gate(req,response(),()=>next++);assert.equal(next,1);assert.equal(req.session.nativeLibrarySso.session,9)
  f.advance();f.setStatus({...claims,session:10});await f.flow.gate(req,response(),()=>next++);assert.equal(next,1,'then a sign-out still ends it')
})
