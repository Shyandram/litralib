// SPDX-License-Identifier: AGPL-3.0-only
import mongodb from 'mongodb-legacy'
import logger from '@overleaf/logger'
import {RateLimiter} from '../../../app/src/infrastructure/RateLimiter.mjs'
import Settings from '@overleaf/settings'
import {getCollectionInternal} from '../../../app/src/infrastructure/mongodb.mjs'
import UserCreator from '../../../app/src/Features/User/UserCreator.mjs'
import SessionManager from '../../../app/src/Features/Authentication/SessionManager.mjs'
import AuthenticationController from '../../../app/src/Features/Authentication/AuthenticationController.mjs'
import {createSsoClient} from './client.mjs'
import {createSsoUsers} from './users.mjs'
import {createSsoFlow} from './flow.mjs'
import {ssoTtl} from './config.mjs'
const callbackLimiter=new RateLimiter('litralib-sso-callback',{points:30,duration:60})
let flow
export function nativeSsoFlow(){
  if(!Settings.litralibSsoEnabled)return null
  return flow??=(async()=>{
    const client=createSsoClient({origin:process.env.LITRALIB_URL,secret:process.env.PAPERLIB_WRITER_SSO_SECRET})
    const users=createSsoUsers({collection:await getCollectionInternal('users'),createUser:attributes=>UserCreator.promises.createNewUser(attributes,{confirmedAt:new Date()}),issuer:process.env.LITRALIB_PUBLIC_URL,toId:value=>new mongodb.ObjectId(value)})
    return createSsoFlow({client,users,issuer:process.env.LITRALIB_PUBLIC_URL,authority:process.env.LITRALIB_URL,publicLibraryOrigin:process.env.LITRALIB_PUBLIC_URL,base:Settings.publicPath,secure:Settings.secureCookie,ttlMs:ssoTtl(),admit:req=>callbackLimiter.consume(String(SessionManager.getLoggedInUserId(req.session)||req.ip),1,{method:'sso'}),onFailure:details=>logger.warn(details,'LitraLib sign-in refused'),
      async login(req,res,user,marker,next){
        req.session.nativeLibrarySso=marker;req.session.postLoginRedirect=next
        AuthenticationController.setAuditInfo(req,{method:'LitraLib SSO'})
        const redirect=res.redirect
        res.redirect=function(...args){return redirect.call(this,303,typeof args[0]==='number'?args[1]:args[0])}
        await AuthenticationController.promises.finishLogin(user,req,res)
      },
    })
  })().catch(error=>{flow=undefined;throw error})
}
export async function nativeSsoCallback(req,res){try{await(await nativeSsoFlow()).callback(req,res)}catch{res.cookie('litralib_writer_sso','',{path:Settings.publicPath+'litralib/sso',maxAge:0,httpOnly:true,sameSite:'lax',secure:Settings.secureCookie});res.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer').redirect(303,Settings.publicPath+'login?sso=failed')}}
// Writer sign-out signs LitraLib out too; returns the LitraLib home to land on (also when the library can't be reached).
export async function nativeSsoSignOut(accountId){try{return await(await nativeSsoFlow()).signOut(accountId)}catch{return process.env.LITRALIB_PUBLIC_URL+'/'}}
export async function nativeSsoBegin(req,res){try{(await nativeSsoFlow()).begin(req,res)}catch{res.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer').redirect(303,Settings.publicPath+'login?sso=failed')}}
export async function nativeSsoGate(req,res,next){
  try{req.nativeUserId=SessionManager.getLoggedInUserId(req.session);await(await nativeSsoFlow()).gate(req,res,next)}catch{res.status(503).json({error:'Library sign-in is temporarily unavailable.'})}
}
