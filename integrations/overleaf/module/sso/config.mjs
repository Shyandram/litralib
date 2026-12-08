// SPDX-License-Identifier: AGPL-3.0-only
export const ssoEnabled=(env=process.env)=>env.LITRALIB_WRITING_PROFILE==='production'||env.LITRALIB_WRITING_SSO_ENABLED==='1'
export function ssoTtl(env=process.env){const raw=env.LITRALIB_WRITING_SSO_TTL_MS??'300000',value=Number(raw);if(!/^\d+$/.test(String(raw))||!Number.isSafeInteger(value)||value<1000||value>300000)throw Error('SSO lifetime may only be tightened to1000–300000ms');return value}
export function serviceEnvironment(base,service,{enabled=false,secret}={}){
  if(!enabled||!['web','real-time'].includes(service))return{...base}
  if(typeof secret!=='string'||!/^[a-f0-9]{64}$/i.test(secret))throw Error('PAPERLIB_WRITER_SSO_SECRET must be configured privately')
  return{...base,PAPERLIB_WRITER_SSO_SECRET:secret}
}
