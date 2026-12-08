import test from 'node:test'
import assert from 'node:assert/strict'
import {createSsoUsers,externalIdentity,readablePlaceholder} from '../module/sso/users.mjs'
import {validateClaims} from '../module/sso/client.mjs'

const issuer='https://library.test'
const claims=(accountId,extra={})=>({accountId,displayName:accountId,email:'',role:'editor',admin:false,...extra})
const hashPlaceholder=accountId=>externalIdentity(issuer,accountId).slice(0,32)+'@accounts.litralib.invalid'

// Minimal users collection: exact-field queries, $set with the emails.$[old] array filter, unique email.
function fixture(seed=[]){
  const users=seed.map(user=>({...user}))
  let created=0
  const matches=(user,query)=>Object.entries(query).every(([key,value])=>key==='thirdPartyIdentifiers.litralibId'?(user.thirdPartyIdentifiers||[]).some(item=>item.litralibId===value):user[key]===value)
  const collection={
    createIndex:async()=>{},
    findOne:async query=>users.find(user=>matches(user,query)),
    updateOne:async(query,change,options={})=>{
      const user=users.find(item=>matches(item,query));if(!user)return{matchedCount:0}
      const set=change.$set||{}
      if(set.email&&users.some(other=>other!==user&&other.email===set.email))throw Object.assign(Error('duplicate'),{code:11000})
      for(const [key,value] of Object.entries(set)){
        const filtered=/^emails\.\$\[old\]\.(.+)$/.exec(key)
        if(filtered){const from=options.arrayFilters[0]['old.email'];for(const entry of user.emails||[])if(entry.email===from||entry.__renamed)Object.assign(entry,{[filtered[1]]:value,__renamed:true})}
        else user[key]=value
      }
      for(const entry of user.emails||[])delete entry.__renamed
      return{matchedCount:1}
    },
  }
  const createUser=async attributes=>{
    if(users.some(user=>user.email===attributes.email))throw Object.assign(Error('duplicate'),{code:11000})
    const user={...attributes,_id:String(++created).padStart(24,'0'),emails:[{email:attributes.email,reversedHostname:attributes.email.split('@')[1].split('').reverse().join('')}]}
    users.push(user);return user
  }
  return{users,store:createSsoUsers({collection,createUser,issuer})}
}

test('readable placeholder comes from the library username, else an ASCII display name, else nothing',()=>{
  assert.equal(readablePlaceholder({username:'meilin',displayName:'楊'}),'meilin@accounts.litralib.invalid')
  assert.equal(readablePlaceholder({displayName:'Ines Halvorsen'}),'ines-halvorsen@accounts.litralib.invalid')
  assert.equal(readablePlaceholder({displayName:'José'}),'jose@accounts.litralib.invalid')
  assert.equal(readablePlaceholder({displayName:'楊祥恩'}),'')
  assert.equal(readablePlaceholder({displayName:'..--'}),'')
  assert.equal(validateClaims(claims('x',{username:'bad name'})).username,'')
  assert.equal(validateClaims(claims('x',{username:'dow904'})).username,'dow904')
})

test('new accounts get a readable placeholder; a taken name falls back to the hash',async()=>{
  const f=fixture()
  const first=await f.store.provision(claims('acc-1',{username:'meilin'}))
  assert.equal(first.email,'meilin@accounts.litralib.invalid')
  const second=await f.store.provision(claims('acc-2',{username:'meilin'}))
  assert.equal(second.email,hashPlaceholder('acc-2'))
  const unnamed=await f.store.provision(claims('acc-3',{displayName:'楊祥恩'}))
  assert.equal(unnamed.email,hashPlaceholder('acc-3'))
})

test('an account created with the hash placeholder is renamed on its next sign-in, emails entry included',async()=>{
  const old=hashPlaceholder('acc-1'),identity=externalIdentity(issuer,'acc-1')
  const f=fixture([{_id:'9'.repeat(24),email:old,emails:[{email:old,reversedHostname:'x'}],first_name:'meilin',isAdmin:false,thirdPartyIdentifiers:[{providerId:'litralib',issuer,accountId:'acc-1',litralibId:identity,externalUserId:identity}]}])
  const user=await f.store.provision(claims('acc-1',{username:'meilin'}))
  assert.equal(user.email,'meilin@accounts.litralib.invalid')
  assert.deepEqual(user.emails,[{email:'meilin@accounts.litralib.invalid',reversedHostname:'dilavni.bilartil.stnuocca'}])
  assert.equal(String(user._id),'9'.repeat(24))
  // A real address or an already readable one is never touched.
  const again=await f.store.provision(claims('acc-1',{username:'renamed'}))
  assert.equal(again.email,'meilin@accounts.litralib.invalid')
})

test('rename keeps the hash when the readable name belongs to someone else',async()=>{
  const old=hashPlaceholder('acc-2'),identity=externalIdentity(issuer,'acc-2')
  const f=fixture([
    {_id:'1'.repeat(24),email:'meilin@accounts.litralib.invalid',emails:[{email:'meilin@accounts.litralib.invalid'}],thirdPartyIdentifiers:[]},
    {_id:'2'.repeat(24),email:old,emails:[{email:old}],isAdmin:false,thirdPartyIdentifiers:[{providerId:'litralib',issuer,accountId:'acc-2',litralibId:identity,externalUserId:identity}]},
  ])
  const user=await f.store.provision(claims('acc-2',{username:'meilin'}))
  assert.equal(user.email,old)
})
