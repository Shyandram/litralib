// SPDX-License-Identifier: AGPL-3.0-only
import {callbackInput,safeWriterNext,SsoError,validateClaims} from './client.mjs'
export function createSsoFlow({client,users,login,issuer,authority=issuer,publicLibraryOrigin,base='/writer/',secure=true,now=Date.now,ttlMs=300000,onFailure=()=>{},admit=async()=>{}}={}){
  if(!client||!users||typeof login!=='function'||!Number.isSafeInteger(ttlMs)||ttlMs<1000||ttlMs>300000)throw Error('Native SSO dependencies required')
  const privateHeaders=res=>{res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer')}
  const signIn=next=>publicLibraryOrigin+'/api/writing/signin?next='+encodeURIComponent(safeWriterNext(next,base))
  const destroy=req=>new Promise(resolve=>req.session?.destroy?req.session.destroy(()=>resolve()):resolve())
  const marker=(claims,userId)=>({issuer,authority,accountId:claims.accountId,userId:String(userId),role:claims.role,admin:claims.admin,...(claims.session===undefined?{}:{session:claims.session}),verifiedAt:now()})
  const expired=value=>!value||value.issuer!==issuer||typeof value.verifiedAt!=='number'||value.verifiedAt>now()||now()-value.verifiedAt>=ttlMs
  async function deny(req,res){await destroy(req);privateHeaders(res);if(req.method==='GET'&&!String(req.headers.accept||'').includes('application/json')){try{return res.redirect(303,signIn(req.originalUrl))}catch{return res.redirect(303,base+'login?sso=expired')}}return res.status(401).json({error:'Sign in with your LitraLib account to continue.'})}
  return{
    // After Writer's own sign-out: end the account's LitraLib sessions (best effort) and return where to send the browser.
    async signOut(accountId){if(accountId)try{await client.signout(accountId)}catch(error){onFailure({phase:'signout',status:Number.isInteger(error?.status)?error.status:503})}return publicLibraryOrigin+'/'},
    begin(req,res){privateHeaders(res);try{return res.redirect(303,signIn(req.query?.next))}catch{return res.redirect(303,base+'login?sso=failed')}},
    async callback(req,res){
      privateHeaders(res);res.cookie('litralib_writer_sso','',{path:base+'litralib/sso',maxAge:0,httpOnly:true,sameSite:'lax',secure})
      let phase='callback'
      try{
        phase='admission';await admit(req)
        phase='callback';const input=req.litralibSsoCallback||callbackInput(req.originalUrl,req.headers.cookie)
        if(input.error)throw new SsoError(400)
        phase='redeem'; const claims=validateClaims(await client.redeem(input))
        phase='provision'; const user=await users.provision(claims)
        phase='session'; await login(req,res,user,marker(claims,user._id),safeWriterNext(input.next,base))
      }catch(error){onFailure({phase,status:Number.isInteger(error?.status)?error.status:503});if(!res.headersSent)res.redirect(303,base+'login?sso=failed')}
    },
    async gate(req,res,next){
      const relative=req.path||new URL(req.originalUrl,'http://writer.invalid').pathname.slice(base.length-1)
      if(req.method==='GET'&&relative==='/login'||relative==='/logout')return next()
      const userId=req.nativeUserId,value=req.session?.nativeLibrarySso
      if(!userId){privateHeaders(res);if(req.method!=='GET'||String(req.headers.accept||'').includes('application/json'))return res.status(401).json({error:'Sign in with your LitraLib account to continue.'});try{return res.redirect(303,signIn(req.originalUrl))}catch{return res.redirect(303,base+'login')}}
      if(!value||value.issuer!==issuer||value.authority!==authority||value.userId!==String(userId))return deny(req,res)
      if(!expired(value))return next()
      try{
        const status=(await client.status([value.accountId]))[value.accountId]
        if(!status?.allowed){await users.sync(String(userId),{accountId:value.accountId,allowed:false});return deny(req,res)}
        const claims=validateClaims({...status,accountId:value.accountId,email:''})
        // Signed out of LitraLib (or its password changed) since this Writer session began: sign out here too. A session
        // from before versions existed adopts the current one, so upgrading signs nobody out.
        if(value.session!==undefined&&claims.session!==value.session)return deny(req,res)
        await users.sync(String(userId),{...claims,allowed:true})
        req.session.nativeLibrarySso=marker(claims,userId)
        const sessionUser=req.session.user||req.session.passport?.user
        if(sessionUser){sessionUser.isAdmin=claims.admin;sessionUser.adminRoles=[];sessionUser.first_name=claims.displayName;sessionUser.last_name=''}
        if(req.user){req.user.isAdmin=claims.admin;req.user.adminRoles=[];req.user.first_name=claims.displayName}
        return next()
      }catch{return deny(req,res)}
    },
  }
}
