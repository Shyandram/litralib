// SPDX-License-Identifier: AGPL-3.0-only
// Fixed native internal-service client. Never fall back to unguarded setDoc.
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/.test(value)
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
export function createNativeTransactionClient({origin,fetcher=fetch,family='bibliography',maxRequestBytes=64*1024}={}){
  if(!['bibliography','figure'].includes(family)||!Number.isSafeInteger(maxRequestBytes)||maxRequestBytes<1||maxRequestBytes>2*1024*1024)throw Error('Invalid native transaction client')
  const base=new URL(origin)
  if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.search||base.hash)throw Error('Invalid native document-updater configuration')
  async function request(projectId,suffix,body,{signal}={}){
    if(!id(projectId))throw Error('Invalid native project')
    const url=new URL(base);const [pathname,query]=suffix.split('?');url.pathname=base.pathname.replace(/\/$/,'')+'/project/'+projectId+'/litralib/'+pathname;if(query)url.search=query
    const encoded=body?JSON.stringify(body):undefined
    if(encoded&&Buffer.byteLength(encoded)>maxRequestBytes)throw Error('Native transaction request is too large')
    const response=await fetcher(url,{method:body?'POST':'GET',redirect:'manual',credentials:'omit',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:encoded}:{}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(35000)]):AbortSignal.timeout(35000)})
    if(!response.ok){void response.body?.cancel().catch(()=>{});throw Error('Native transaction status is unavailable')}
    const reader=response.body.getReader(),chunks=[];let size=0
    try{
      while(true){const{done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192)throw Error('Native transaction response is too large');chunks.push(value)}
      return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)))
    }catch{void reader.cancel().catch(()=>{});throw Error('Native transaction status is unavailable')}
    finally{reader.releaseLock()}
  }
  return{
    transact:(projectId,body,options)=>request(projectId,family+'-transaction',body,options),
    recover:(projectId,input,options)=>{
      if(!uuid(input?.operationId)||!id(input?.userId)||!id(input?.documentId))throw Error('Invalid native operation')
      return request(projectId,family+'-operation/'+input.operationId+'?user_id='+input.userId+'&doc_id='+input.documentId,undefined,options)
    },
  }
}
