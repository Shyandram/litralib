// SPDX-License-Identifier: AGPL-3.0-only
// Shared native services for guarded operations. All listeners remain private native APIs.
const Settings=require('@overleaf/settings')
const Redis=require('@overleaf/redis-wrapper')
const RedisLocker=require('@overleaf/redis-wrapper/RedisLocker')
const {parseReq,z}=require('@overleaf/validation-tools')
const DocumentManager=require('../DocumentManager').promises
const UpdateManager=require('../UpdateManager').promises
const RedisManager=require('../RedisManager').promises
const HistoryConversions=require('../HistoryConversions')
const Profiler=require('../Profiler')
const {createProjectLease}=require('./lease.mjs')
const {createTransactionProtocol}=require('./protocol.mjs')
const {createOperationReader}=require('./operation-reader.mjs')
const bounded={enableOfflineQueue:false,maxRetriesPerRequest:0,commandTimeout:1000,connectTimeout:1000}
function client(configuration){const result=Redis.createClient({...configuration,...bounded,redisOptions:{...configuration.redisOptions,...bounded},slotsRefreshTimeout:1000});result.on('error',()=>{});return result}
const lockClient=client(Settings.redis.lock),docClient=client(Settings.redis.documentupdater)
const locker=new RedisLocker({rclient:lockClient,getKey:projectId=>Settings.redis.lock.key_schema.projectBlockingKey({project_id:projectId}),wrapTimeoutError:error=>error,metricsPrefix:'litralib-audit',lockTTLSeconds:Settings.redisLockTTLSeconds||30})
async function readManifest(projectId,userId,parent,manifestPath){
  const url=new URL('/internal/litralib/project/'+projectId+'/'+manifestPath,Settings.apis.web.url)
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('Invalid native web API configuration')
  url.searchParams.set('user_id',userId)
  const signal=parent?AbortSignal.any([parent,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000)
  const response=await fetch(url,{redirect:'manual',credentials:'omit',headers:{Accept:'application/json',Authorization:'Basic '+Buffer.from(Settings.apis.web.user+':'+Settings.apis.web.pass).toString('base64')},signal})
  if(!response.ok){void response.body?.cancel().catch(()=>{});throw Error('Native project metadata is unavailable')}
  const reader=response.body.getReader(),chunks=[];let size=0
  try{while(true){const{done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>256*1024)throw Error('Native metadata response is too large');chunks.push(value)}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)))}
  catch(error){void reader.cancel().catch(()=>{});throw Error('Native project metadata is unavailable')}
  finally{reader.releaseLock()}
}
async function readDocument(projectId,docId){
  const doc=await DocumentManager.getDoc(projectId,docId)
  const lines=Array.isArray(doc.lines)?doc.lines:HistoryConversions.fromHistoryOT(doc.lines).lines
  if(!Array.isArray(lines)||!lines.every(line=>typeof line==='string'))throw Error('Native document is unavailable')
  return{version:doc.version,text:lines.join('\n'),alreadyLoaded:doc.alreadyLoaded}
}
function createNativeProtocol({manifestPath='bibliography-manifest',receiptNamespace='audit',...options}={}){
  if(!['bibliography-manifest','figure-manifest'].includes(manifestPath))throw Error('Invalid private native manifest')
  return createTransactionProtocol({
    ...options,secret:Settings.apis.web.pass,withProjectLock:createProjectLease({locker,redis:lockClient,receiptNamespace}),
    drain:projectId=>UpdateManager.fetchAndApplyProjectUpdates(projectId,new Profiler(options.originKind||'litralib-audit',{project_id:projectId})),
    readManifest:(projectId,userId,signal)=>readManifest(projectId,userId,signal,manifestPath),readDocument,
    evictDocument:(projectId,docId)=>RedisManager.removeDocFromMemory(projectId,docId),
    writeDocument:(plan,{projectId,request})=>DocumentManager.setDoc(projectId,plan.documentId,plan.newLines,plan.origin,plan.userId,request.kind==='undo',true,false,plan.expectedVersion),
    flushDocument:(projectId,docId)=>DocumentManager.flushDocIfLoaded(projectId,docId),
    readOperation:createOperationReader({redis:docClient,keys:Settings.redis.documentupdater.key_schema}),
  })
}
const objectId=z.string().regex(/^[a-f0-9]{24}$/),operationId=z.string().uuid()
const recoverySchema=z.object({params:z.object({project_id:objectId,operation_id:operationId}),query:z.object({user_id:objectId,doc_id:objectId})})
function createNativeEndpoints({protocol,transactionSchema,maxBytes=64*1024,label='bibliography'}){
  if(!['bibliography','figure'].includes(label)||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>2*1024*1024)throw Error('Invalid native transaction endpoint')
  function endpoint(recovery){return async(req,res)=>{
    res.set('Cache-Control','private, no-store')
    const abort=new AbortController(),close=()=>{if(!res.writableEnded)abort.abort()};res.once('close',close)
    let projectId
    try{
      const parsed=parseReq(req,recovery?recoverySchema:transactionSchema),params=parsed.params
      projectId=params.project_id
      const request=recovery?{operationId:params.operation_id,userId:parsed.query.user_id,documentId:parsed.query.doc_id}:parsed.body
      if(!recovery&&Buffer.byteLength(JSON.stringify(request))>maxBytes)return res.status(413).json({phase:'unknown',error:'Native '+label+' request exceeds its supported size.'})
      const result=await protocol[recovery?'recover':'transact'](projectId,request,{signal:abort.signal})
      if(!res.destroyed){const{cleanupTarget,...body}=result;res.json(body)}
    }catch(error){if(!res.destroyed)res.status([400,409,413,422].includes(error.status)?error.status:400).json({phase:'unknown',error:'Native '+label+' request could not be completed. Refresh its operation status.'})}
    finally{res.off('close',close);if(projectId)void UpdateManager.continueProcessingUpdatesWithLock(projectId).catch(()=>{})}
  }}
  return{transact:endpoint(false),recover:endpoint(true)}
}
module.exports={createNativeProtocol,createNativeEndpoints}
