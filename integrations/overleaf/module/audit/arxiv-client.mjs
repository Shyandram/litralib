// SPDX-License-Identifier: AGPL-3.0-only
// Exact official metadata only; both native admission and host-wide arXiv gate are required.
import {AuditProviderError} from './errors.mjs'
import {deadline,abortable} from './async.mjs'
import {parseArxivId} from './arxiv-identity.mjs'
import {parseArxivRecord} from './arxiv-record.mjs'
const MAX_BYTES=512*1024
const cancel=async response=>{try{await response.body?.cancel()}catch{}}
async function readXml(response,signal){
  const length=response.headers.get('content-length'),type=response.headers.get('content-type')||''
  if(length&&/^\d+$/.test(length)&&Number(length)>MAX_BYTES){await cancel(response);throw new AuditProviderError('too_large')}
  if(!/^(?:application\/(?:atom\+xml|xml)|text\/xml)(?:;|$)/i.test(type)){await cancel(response);throw new AuditProviderError('malformed')}
  if(!response.body?.getReader)throw new AuditProviderError('malformed')
  const reader=response.body.getReader(),chunks=[];let size=0
  try{
    while(true){
      const {done,value}=await abortable(reader.read(),signal)
      if(done)break
      size+=value.byteLength
      if(size>MAX_BYTES)throw new AuditProviderError('too_large')
      chunks.push(value)
    }
    try{return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size))}catch{throw new AuditProviderError('malformed')}
  }catch(error){try{await reader.cancel()}catch{};throw error}
  finally{try{reader.releaseLock()}catch{}}
}
function retryAfter(value){
  const raw=String(value||'').slice(0,128),time=/^\d+(?:\.\d+)?$/.test(raw)?Number(raw)*1000:Date.parse(raw)-Date.now()
  return Number.isFinite(time)?Math.max(0,Math.min(60000,time)):3000
}
export function createArxivClient({queue,gate,Parser,fetcher=fetch,requestMs=15000,entryMs=45000}={}){
  if(!queue||typeof queue.run!=='function'||!gate||typeof gate.run!=='function'||typeof Parser!=='function')throw Error('Bounded arXiv queue, host gate and native XML parser are required')
  if(!Number.isInteger(requestMs)||requestMs<1||requestMs>15000||!Number.isInteger(entryMs)||entryMs<1||entryMs>45000)throw Error('Invalid arXiv deadline')
  return {configured:gate.configured===true,async record(value,options={}){
    const identity=parseArxivId(value)
    if(!identity)throw new AuditProviderError('invalid_identity')
    if(gate.configured!==true)throw new AuditProviderError('not_configured')
    const budget=deadline(options.signal,entryMs)
    try{
      return await queue.run(lease=>gate.run(async({signal})=>{
        const request=deadline(signal,requestMs)
        try{
          request.signal.throwIfAborted()
          const query=new URLSearchParams({id_list:identity.id,max_results:'1'})
          // Await fetch abort settlement instead of racing it and releasing the host lock early.
          const response=await fetcher('https://export.arxiv.org/api/query?'+query,{method:'GET',headers:{Accept:'application/atom+xml','User-Agent':'LitraLibWriter/0.1 (explicit bibliography review)'},credentials:'omit',redirect:'manual',signal:request.signal})
          if(response.status>=300&&response.status<400){await cancel(response);throw new AuditProviderError('redirect')}
          if(response.status===429){lease.cooldown?.(retryAfter(response.headers.get('retry-after')));await cancel(response);throw new AuditProviderError('rate_limited')}
          if(response.status===404){await cancel(response);return null}
          if(!response.ok){await cancel(response);throw new AuditProviderError('unavailable')}
          const xml=await readXml(response,request.signal),record=await parseArxivRecord(xml,identity.id,{Parser})
          request.signal.throwIfAborted()
          return record
        }catch(error){
          if(error instanceof AuditProviderError)throw error
          if(request.signal.aborted){if(request.signal.reason instanceof AuditProviderError)throw request.signal.reason;throw new AuditProviderError('timeout')}
          throw new AuditProviderError('network')
        }finally{request.dispose()}
      },{signal:lease.signal?AbortSignal.any([lease.signal,budget.signal]):budget.signal,deadlineMs:entryMs}),{signal:budget.signal,deadlineMs:entryMs})
    }catch(error){
      if(options.signal?.aborted)throw new DOMException('Reference lookup canceled.','AbortError')
      if(error instanceof AuditProviderError)throw error
      if(budget.signal.aborted)throw new AuditProviderError('timeout')
      throw new AuditProviderError('unavailable')
    }finally{budget.dispose()}
  }}
}
