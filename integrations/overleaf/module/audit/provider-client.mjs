// SPDX-License-Identifier: AGPL-3.0-only
import { AuditProviderError } from './errors.mjs'
import { abortable,deadline } from './async.mjs'
import { normalizeDoi } from './lattice/health.mjs'
const MAX_BYTES=512*1024
function retryAfter(value){
  const raw=String(value||'').slice(0,128),seconds=/^\d+(?:\.\d+)?$/.test(raw)?Number(raw)*1000:Date.parse(raw)-Date.now()
  return Number.isFinite(seconds)?Math.max(0,Math.min(60000,seconds)):1000
}
async function readJson(response,signal){
  const length=response.headers.get('content-length')
  if(length&&/^\d+$/.test(length)&&Number(length)>MAX_BYTES){void response.body?.cancel().catch(()=>{});throw new AuditProviderError('too_large')}
  const type=response.headers.get('content-type')||''
  if(!/(?:application\/json|application\/[^;\s]+\+json)(?:;|$)/i.test(type)){void response.body?.cancel().catch(()=>{});throw new AuditProviderError('malformed')}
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
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)))}catch{throw new AuditProviderError('malformed')}
  }catch(error){void reader.cancel().catch(()=>{});throw error}
  finally{try{reader.releaseLock()}catch{}}
}
export function createCrossrefClient({queue,fetcher=fetch,requestMs=15000,entryMs=45000}={}){
  if(!queue||typeof queue.run!=='function')throw Error('A shared metadata queue is required')
  if(!Number.isInteger(requestMs)||requestMs<1||requestMs>15000||!Number.isInteger(entryMs)||entryMs<1||entryMs>45000)throw Error('Invalid metadata deadline')
  async function request(path,options={}){
    const budget=deadline(options.signal,entryMs)
    try{
      return await queue.run(async lease=>{
        const parent=lease.signal?AbortSignal.any([budget.signal,lease.signal]):budget.signal,timeout=deadline(parent,Math.min(requestMs,entryMs))
        try{
          timeout.signal.throwIfAborted()
          const response=await abortable(fetcher('https://api.crossref.org'+path,{method:'GET',headers:{Accept:'application/json','User-Agent':'LitraLibWriter/0.1 (explicit bibliography review)'},credentials:'omit',redirect:'manual',signal:timeout.signal}),timeout.signal)
          if(response.status>=300&&response.status<400){void response.body?.cancel().catch(()=>{});throw new AuditProviderError('redirect')}
          if(response.status===429){lease.cooldown(retryAfter(response.headers.get('retry-after')));void response.body?.cancel().catch(()=>{});throw new AuditProviderError('rate_limited')}
          if(response.status===404){void response.body?.cancel().catch(()=>{});return null}
          if(!response.ok){void response.body?.cancel().catch(()=>{});throw new AuditProviderError('unavailable')}
          return await readJson(response,timeout.signal)
        }catch(error){
          if(error instanceof AuditProviderError)throw error
          if(options.signal?.aborted)throw new DOMException('Reference lookup canceled.','AbortError')
          if(timeout.signal.aborted)throw new AuditProviderError('timeout')
          throw new AuditProviderError('network')
        }finally{timeout.dispose()}
      },{signal:budget.signal,deadlineMs:entryMs})
    }catch(error){
      if(options.signal?.aborted)throw new DOMException('Reference lookup canceled.','AbortError')
      if(error instanceof AuditProviderError)throw error
      if(budget.signal.aborted)throw new AuditProviderError('timeout')
      throw new AuditProviderError('unavailable')
    }finally{budget.dispose()}
  }
  function doiOf(value){const doi=normalizeDoi(value);if(!doi)throw new AuditProviderError('invalid_identity');return doi}
  return {
    async work(doi,options){return request('/works/'+encodeURIComponent(doiOf(doi)),options)},
    async notices(doi,options){return request('/works?'+new URLSearchParams({filter:'updates:'+doiOf(doi),rows:'20',select:'DOI,URL,update-to'}),options)},
    async search({title,authors}={},options){
      if(typeof title!=='string'||title.trim().length<3||title.length>512||authors!==undefined&&(typeof authors!=='string'||authors.length>512))throw new AuditProviderError('invalid_identity')
      const query=new URLSearchParams({'query.bibliographic':title.trim(),rows:'5'})
      if(authors?.trim())query.set('query.author',authors.trim())
      return request('/works?'+query,options)
    },
  }
}
