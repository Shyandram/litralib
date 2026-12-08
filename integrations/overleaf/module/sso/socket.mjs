// SPDX-License-Identifier: AGPL-3.0-only
import {createSsoClient} from './client.mjs'
import {ssoEnabled,ssoTtl} from './config.mjs'
export function isSsoSocketCurrent(socket,{enabled=ssoEnabled(),now=Date.now}={}){
  return !enabled||Number.isFinite(socket.litralibSsoDeadline)&&socket.litralibSsoDeadline>now()
}
export async function watchSsoSocket(socket,initial,{client,issuer,authority,ttlMs=300000,now=Date.now,readSession,invalidate=async()=>{},schedule=true}={}){
  let stopped=false,renewTimer,expiryTimer,pending
  function clear(){clearTimeout(renewTimer);clearTimeout(expiryTimer)}
  async function stop(){
    if(stopped)return;stopped=true;clear();socket.litralibSsoDeadline=0
    try{socket.emit('connectionRejected',{message:'Sign in with LitraLib again.'});socket.disconnect()}catch{}
    try{await invalidate()}catch{}
  }
  socket.once('disconnect',()=>{stopped=true;clear();socket.litralibSsoDeadline=0})
  function bounded(work){let timer;return Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('SSO session timeout')),Math.min(4000,Math.max(100,Math.floor(ttlMs/3))))})]).finally(()=>clearTimeout(timer))}
  function refresh(given){
    return pending??=(async()=>{
      try{
        const session=given??await bounded(readSession()),value=session?.nativeLibrarySso,user=session?.user||session?.passport?.user
        if(!value||value.issuer!==issuer||value.authority!==authority||!user?._id||value.userId!==String(user._id))return stop()
        const status=(await client.status([value.accountId]))[value.accountId]
        if(stopped)return
        if(!status?.allowed||status.role!==value.role||status.admin!==value.admin||value.session!==undefined&&status.session!==value.session)return stop()
        const deadline=now()+ttlMs;socket.litralibSsoDeadline=deadline;clear()
        if(schedule){
          expiryTimer=setTimeout(()=>void stop(),ttlMs);expiryTimer.unref?.()
          renewTimer=setTimeout(()=>void refresh(),Math.max(100,ttlMs-Math.min(10000,Math.floor(ttlMs/2))));renewTimer.unref?.()
        }
      }catch{await stop()}
    })().finally(()=>{pending=undefined})
  }
  await refresh(initial)
  return stopped?null:{refresh,stop}
}
let nativeClient
export async function guardNativeSocket(socket,session,{readSession,invalidate}={}){
  if(!ssoEnabled())return true
  const ttlMs=ssoTtl()
  try{
    nativeClient??=createSsoClient({origin:process.env.LITRALIB_URL,secret:process.env.PAPERLIB_WRITER_SSO_SECRET,timeoutMs:Math.min(4000,Math.max(100,Math.floor(ttlMs/3)))})
    return Boolean(await watchSsoSocket(socket,session,{client:nativeClient,issuer:process.env.LITRALIB_PUBLIC_URL,authority:process.env.LITRALIB_URL,ttlMs,readSession,invalidate}))
  }catch{return false}
}
