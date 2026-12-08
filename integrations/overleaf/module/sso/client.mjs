// SPDX-License-Identifier: AGPL-3.0-only
const roles=new Set(['admin','editor-pro','editor'])
const account=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(value)
const nonce=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value)
export class SsoError extends Error {
  constructor(status=503){super(status===400?'This sign-in request is invalid or expired. Start again from Writer.':status===403?'This library account cannot use Writer.':'Library sign-in is unavailable. Try again shortly.');this.status=status}
}
const fail=status=>{throw new SsoError(status)}
export function validateClaims(value){
  if(!value||!account(value.accountId)||!roles.has(value.role)||typeof value.admin!=='boolean'||value.admin!==(value.role==='admin'))fail(403)
  if(typeof value.displayName!=='string'||value.displayName.length>255||/[\x00-\x1f\x7f]/.test(value.displayName))fail(403)
  const email=value.email??''
  if(typeof email!=='string'||email.length>254||email&&(!/^[^@\s<>]+@[^@\s<>]+$/.test(email)||/[\x00-\x1f\x7f]/.test(email)))fail(403)
  // Optional library username (additive in v1): only a plain ASCII handle is kept, for a readable placeholder email.
  const username=typeof value.username==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value.username)?value.username:''
  // Library session version (additive): every LitraLib sign-out bumps it, and Writer signs out when it changes.
  const session=Number.isSafeInteger(value.session)&&value.session>=0?value.session:undefined
  return{accountId:value.accountId,displayName:value.displayName,email,role:value.role,admin:value.admin,username,...(session===undefined?{}:{session})}
}
export function safeWriterNext(value,base='/writer/'){
  if(value===undefined||value===null||value==='')return base+'project'
  if(typeof value!=='string'||value.length>600||!value.startsWith(base)||value.includes('//')||/[\\\x00-\x1f\x7f#]/.test(value))fail(400)
  const pathname=value.split('?')[0]
  let decoded;try{decoded=decodeURIComponent(pathname)}catch{fail(400)}
  if(/%|\\|[\x00-\x1f\x7f]/.test(decoded)||/%2f|%5c/i.test(pathname)||decoded.split('/').some(part=>part==='.'||part==='..')||!decoded.startsWith(base))fail(400)
  if(/^(?:login|logout|litralib\/(?:sso|signin))(?:\/|$)/i.test(decoded.slice(base.length)))fail(400)
  return value
}
export function callbackInput(raw,cookieHeader){
  if(typeof raw!=='string'||raw.length>6144||typeof cookieHeader!=='string'||cookieHeader.length>16384)fail(400)
  let url;try{url=new URL(raw,'http://writer.invalid')}catch{fail(400)}
  const query=url.searchParams,code=query.get('code')
  const bindings=cookieHeader.split(';').map(value=>value.trim()).filter(value=>value.startsWith('litralib_writer_sso='))
  if(query.getAll('code').length!==1||query.getAll('next').length>1||!nonce(code)||bindings.length!==1)fail(400)
  const binding=bindings[0].slice('litralib_writer_sso='.length)
  if(!nonce(binding))fail(400)
  return{code,binding,next:safeWriterNext(query.get('next'))}
}
export function createSsoClient({origin,secret,fetcher=fetch,timeoutMs=4000}={}){
  let url;try{url=new URL(origin)}catch{fail(503)}
  if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||typeof secret!=='string'||!/^[a-f0-9]{64}$/i.test(secret)||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>4000)fail(503)
  async function request(route,body){
    try{
      const signal=AbortSignal.timeout(timeoutMs),response=await fetcher(url.origin+'/api/writing/sso/'+route,{method:'POST',headers:{Authorization:'Bearer '+secret,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',credentials:'omit',signal})
      if(!response.ok){await response.body?.cancel();fail(response.status===410||response.status===400?400:response.status===403?403:503)}
      const chunks=[];let bytes=0
      if(!response.body)fail(503)
      for await(const chunk of response.body){signal.throwIfAborted();bytes+=chunk.byteLength;if(bytes>65536)fail(503);chunks.push(chunk)}
      const envelope=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if(!envelope||!Object.hasOwn(envelope,'data'))fail(503)
      return envelope.data
    }catch(error){if(error instanceof SsoError)throw error;fail(503)}
  }
  return{
    async redeem(input){if(!nonce(input?.code)||!nonce(input?.binding))fail(400);return validateClaims(await request('redeem',{code:input.code,binding:input.binding}))},
    async status(ids){
      if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(id=>!account(id))||new Set(ids).size!==ids.length)fail(400)
      const result=await request('status',{accountIds:ids}),accounts=result?.accounts,output=Object.create(null)
      if(!accounts||typeof accounts!=='object'||Array.isArray(accounts))fail(503)
      for(const id of ids){
        if(!Object.hasOwn(accounts,id)||!accounts[id]||typeof accounts[id].allowed!=='boolean')fail(503)
        output[id]=accounts[id].allowed?{...validateClaims({...accounts[id],accountId:id,email:''}),allowed:true}:{allowed:false}
      }
      return output
    },
    // Writer's sign-out ends the account's LitraLib sessions too. True when the library signed it out.
    async signout(id){if(!account(id))fail(400);return(await request('signout',{accountId:id}))?.signedOut===true},
  }
}
