// SPDX-License-Identifier: AGPL-3.0-only
import {createHash,randomUUID} from 'node:crypto'
import {SsoError,validateClaims} from './client.mjs'
export const externalIdentity=(issuer,accountId)=>createHash('sha256').update(issuer+'\0'+accountId).digest('hex')
const placeholderDomain='@accounts.litralib.invalid'
// Readable non-routable address from the library username (or an ASCII display name); '' when neither gives a handle.
export function readablePlaceholder({username,displayName}={}){
  const local=String(username||displayName||'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9._-]+/g,'-').replace(/\.{2,}/g,'.').replace(/-{2,}/g,'-').replace(/^[-._]+|[-._]+$/g,'').slice(0,64).replace(/[-._]+$/,'')
  return local?local+placeholderDomain:''
}
const hostname=email=>email.split('@')[1].split('').reverse().join('')
export function createSsoUsers({collection,createUser,issuer,toId=value=>value}={}){
  if(!collection||typeof createUser!=='function'||typeof issuer!=='string')throw Error('Native user collection/creator and issuer required')
  let ready
  const ensure=()=>ready??=(async()=>{try{await collection.createIndex({'thirdPartyIdentifiers.litralibId':1},{name:'litralib_sso_identity_v1',unique:true,partialFilterExpression:{'thirdPartyIdentifiers.litralibId':{$type:'string'}},maxTimeMS:5000})}catch{ready=undefined;throw new SsoError()}})()
  const selector=accountId=>({'thirdPartyIdentifiers.litralibId':externalIdentity(issuer,accountId)})
  async function sync(userId,input){
    const next=input.allowed===false?{isAdmin:false,adminRoles:[]}:(()=>{const claims=validateClaims(input);return{isAdmin:claims.admin,adminRoles:[],first_name:claims.displayName||claims.accountId,last_name:''}})()
    const result=await collection.updateOne({_id:toId(userId),...selector(input.accountId)},{$set:next,$unset:{hashedPassword:''}},{writeConcern:{w:'majority',j:true,wtimeoutMS:5000},maxTimeMS:5000})
    if(result.matchedCount!==1)throw new SsoError(403)
  }
  return{sync,async provision(input){
    const claims=validateClaims(input);await ensure();const identity=selector(claims.accountId),fallback=externalIdentity(issuer,claims.accountId).slice(0,32)+'@accounts.litralib.invalid'
    let user=await collection.findOne(identity,{maxTimeMS:5000})
    if(!user){
      let email=claims.email.toLowerCase()||readablePlaceholder(claims)||fallback
      if(email!==fallback&&await collection.findOne({email},{projection:{_id:1},maxTimeMS:5000}))email=fallback
      const attributes={email,first_name:claims.displayName||claims.accountId,last_name:'',holdingAccount:false,analyticsId:randomUUID(),isAdmin:claims.admin,thirdPartyIdentifiers:[{providerId:'litralib',issuer,accountId:claims.accountId,litralibId:identity['thirdPartyIdentifiers.litralibId'],externalUserId:identity['thirdPartyIdentifiers.litralibId']}]}
      for(let attempt=0;attempt<2&&!user;attempt++){
        try{user=await createUser({...attributes,email:attempt?fallback:email})}
        catch(error){user=await collection.findOne(identity,{maxTimeMS:5000});if(!user&&(error.code!==11000||attempt===1))throw new SsoError()}
      }
    }
    if(!user?._id)throw new SsoError()
    // Accounts created with the hash placeholder get the readable one once it is free; a taken name keeps the hash.
    const readable=readablePlaceholder(claims)
    if(user.email===fallback&&readable&&readable!==fallback&&!await collection.findOne({email:readable},{projection:{_id:1},maxTimeMS:5000})){
      try{await collection.updateOne({_id:toId(String(user._id)),...identity,email:fallback},{$set:{email:readable,'emails.$[old].email':readable,'emails.$[old].reversedHostname':hostname(readable)}},{arrayFilters:[{'old.email':fallback}],writeConcern:{w:'majority',j:true,wtimeoutMS:5000},maxTimeMS:5000})}
      catch(error){if(error.code!==11000)throw new SsoError()}
    }
    await sync(String(user._id),{...claims,allowed:true})
    const current=await collection.findOne({_id:toId(String(user._id)),...identity},{maxTimeMS:5000})
    if(!current)throw new SsoError()
    return current
  }}
}
