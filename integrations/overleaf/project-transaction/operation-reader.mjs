// SPDX-License-Identifier: AGPL-3.0-only
// Read one bounded native operation at its exact version; never return its manuscript op body.
const MAX_BYTES=2*512*1024+65536
const LUA=`
local current=tonumber(redis.call('get',KEYS[1]) or '')
if not current then return {0} end
local length=redis.call('llen',KEYS[2])
local index=tonumber(ARGV[1])-(current-length)
if index<0 or index>=length then return {0} end
local encoded=redis.call('lindex',KEYS[2],index)
if not encoded then return {0} end
if string.len(encoded)>${MAX_BYTES} then return {2} end
return {1,encoded}
`
class OperationEvidenceError extends Error{constructor(){super('Native operation evidence is unavailable.')}}
export function createOperationReader({redis,keys}){
  return async(_projectId,docId,version)=>{
    if(typeof docId!=='string'||!/^[a-f0-9]{24}$/.test(docId)||!Number.isSafeInteger(version)||version<0)throw new OperationEvidenceError()
    try{
      const result=await redis.eval(LUA,2,keys.docVersion({doc_id:docId}),keys.docOps({doc_id:docId}),String(version))
      if(result?.[0]===0)return null
      if(result?.[0]!==1||typeof result[1]!=='string')throw new OperationEvidenceError()
      const operation=JSON.parse(result[1]),meta=operation?.meta,origin=meta?.origin
      if(operation?.doc!==docId||operation?.v!==version||!meta||typeof meta!=='object')throw new OperationEvidenceError()
      return{doc:docId,v:version,meta:{
        user_id:typeof meta.user_id==='string'?meta.user_id:undefined,
        type:meta.type==='external'?'external':undefined,
        source:meta.source==null?null:'[present]',
        origin:{kind:typeof origin?.kind==='string'?origin.kind.slice(0,80):undefined,historyClientId:typeof origin?.historyClientId==='string'&&/^[a-f0-9-]{36}$/i.test(origin.historyClientId)?origin.historyClientId:undefined},
      }}
    }catch{throw new OperationEvidenceError()}
  }
}
