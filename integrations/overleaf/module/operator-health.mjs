// SPDX-License-Identifier: AGPL-3.0-only
// Read-only operator CLI, not an HTTP endpoint; never prints credentials.
import net from 'node:net'
import {createSsoClient} from './sso/client.mjs'
import mongodb from 'mongodb-legacy'
import Settings from '@overleaf/settings'
import RedisWrapper from '../../app/src/infrastructure/RedisWrapper.mjs'
const base=Number(process.env.LITRALIB_WRITING_PORT_BASE),production=process.env.LITRALIB_WRITING_PROFILE==='production'
const mongo=new mongodb.MongoClient(process.env.MONGO_URL,{serverSelectionTimeoutMS:5000})
try {
  if(!Number.isSafeInteger(base))throw Error('Missing explicit port profile')
  for(let port=base;port<=base+15;port++)await new Promise((resolve,reject)=>{
    const socket=net.connect(port,'127.0.0.1');socket.setTimeout(3000)
    socket.once('connect',()=>{socket.destroy();resolve()});socket.once('error',reject);socket.once('timeout',()=>{socket.destroy();reject(Error('Listener timed out'))})
  })
  await mongo.connect();await mongo.db().command({ping:1})
  if(production&&!await mongo.db().collection('users').findOne(Settings.litralibSsoEnabled?{isAdmin:true,'thirdPartyIdentifiers.providerId':'litralib'}:{isAdmin:true},{projection:{_id:1}}))throw Error('Sign in as the library administrator before release')
  if(Settings.litralibSsoEnabled){
    const admin=await mongo.db().collection('users').findOne({isAdmin:true,'thirdPartyIdentifiers.providerId':'litralib'},{projection:{thirdPartyIdentifiers:1}})
    const binding=admin?.thirdPartyIdentifiers?.find(value=>value.providerId==='litralib'&&value.issuer===process.env.LITRALIB_PUBLIC_URL)
    if(!binding?.accountId)throw Error('Library administrator must sign in before release')
    const client=createSsoClient({origin:process.env.LITRALIB_URL,secret:process.env.PAPERLIB_WRITER_SSO_SECRET}),status=(await client.status([binding.accountId]))[binding.accountId]
    if(!status.allowed||status.role!=='admin'||!status.admin)throw Error('Library sign-in authority is unavailable')
  }
  await new Promise((resolve,reject)=>RedisWrapper.client('health_check').healthCheck(error=>error?reject(error):resolve()))
  const baseUrl=`http://127.0.0.1:${base}${Settings.publicPath}`
  // With library sign-in, /login sends people straight on to it; the button page is only the ?sso=failed fallback.
  if(Settings.litralibSsoEnabled){
    const direct=await fetch(baseUrl+'login',{redirect:'manual',signal:AbortSignal.timeout(5000)});await direct.body?.cancel()
    if(![302,303].includes(direct.status)||!direct.headers.get('location')?.startsWith(Settings.publicPath+'litralib/signin'))throw Error('Library sign-in redirect unavailable')
  }
  const login=await fetch(baseUrl+'login'+(Settings.litralibSsoEnabled?'?sso=failed':''),{redirect:'manual',signal:AbortSignal.timeout(5000)})
  if(login.status!==200||login.headers.get('x-content-type-options')!=='nosniff')throw Error('Gateway login/headers unavailable')
  const cookies=login.headers.getSetCookie()
  if(production&&!cookies.some(cookie=>/;\s*Secure(?:;|$)/i.test(cookie)&&/;\s*HttpOnly(?:;|$)/i.test(cookie)&&cookie.includes('Path=/writer/')))throw Error('Secure mounted session cookie missing')
  if(Settings.litralibSsoEnabled){const html=await login.text();if(!html.includes('Sign in with LitraLib')||/name=["']password["']/.test(html))throw Error('Library-only sign-in unavailable')}else await login.body?.cancel()
  if(production)for(const route of['register','launchpad','health_check/mongo','metrics']){
    const response=await fetch(baseUrl+route,{redirect:'manual',signal:AbortSignal.timeout(5000)})
    await response.body?.cancel();if(response.status!==404)throw Error('Nonpublic route reachable')
  }
  console.log('Writer listeners, Mongo, Redis, gateway and account/security profile are healthy.')
  await mongo.close();process.exit(0)
} catch {
  await mongo.close().catch(()=>{});console.error('Writer health check failed. Inspect private service logs and the documented deployment prerequisites.');process.exit(1)
}
