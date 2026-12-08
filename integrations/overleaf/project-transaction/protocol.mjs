// SPDX-License-Identifier: AGPL-3.0-only
// Native commit/recovery protocol. No manuscript text is stored in its receipts.
import { createHash,createHmac,timingSafeEqual } from 'node:crypto'
import { createGuardedTransaction } from './guard.mjs'
const digest=value=>createHash('sha256').update(value).digest('hex')
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/.test(value)
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const phases=new Set(['prepared','writing','unknown','applied','not_applied'])
const identity=record=>({schema:1,operationId:record.operationId,projectId:record.projectId,userId:record.userId,documentId:record.documentId,kind:record.kind,variant:record.variant,requestDigest:record.requestDigest,expectedVersion:record.expectedVersion,beforeDocumentHash:record.beforeDocumentHash,afterDocumentHash:record.afterDocumentHash})
const unknown=(operationId,reason='native_outcome_unknown')=>({schema:1,operationId,phase:'unknown',reason,cleanupTarget:false})
function parseReceipt(raw,originKind,variants){
  try{
    const row=JSON.parse(raw)
    if(row?.schema!==1||!uuid(row.operationId)||![row.projectId,row.userId,row.documentId].every(id)||!hash(row.requestDigest)||!hash(row.beforeDocumentHash)||row.afterDocumentHash!==null&&!hash(row.afterDocumentHash)||!Number.isSafeInteger(row.expectedVersion)||row.expectedVersion<0||!['apply','undo'].includes(row.kind)||!variants.includes(row.variant)||!phases.has(row.phase))return null
    if(row.phase==='applied'&&(!Number.isSafeInteger(row.documentVersion)||row.documentVersion<=row.expectedVersion||row.nativeOrigin?.kind!==originKind||!uuid(row.nativeOrigin?.historyClientId)))return null
    return row
  }catch{return null}
}
const view=row=>({schema:1,operationId:row.operationId,phase:row.phase,kind:row.kind,variant:row.variant,documentId:row.documentId,requestDigest:row.requestDigest,beforeDocumentHash:row.beforeDocumentHash,afterDocumentHash:row.afterDocumentHash,expectedVersion:row.expectedVersion,...(row.phase==='applied'?{documentVersion:row.documentVersion,nativeOrigin:row.nativeOrigin}:{}),...(row.reason?{reason:row.reason}:{})})
export function createTransactionProtocol(dependencies={}){
  const {requestDigest,secret,validateRequest,prepare,withProjectLock,drain,readManifest,readDocument,evictDocument,writeDocument,flushDocument,readOperation,now=Date.now,originKind='litralib-audit',variants=['metadata','local'],variantOf=request=>request.entry.variant}=dependencies
  if(typeof secret!=='string'||secret.length<32||![requestDigest,validateRequest,prepare,withProjectLock,drain,readManifest,readDocument,evictDocument,writeDocument,flushDocument,readOperation].every(fn=>typeof fn==='function'))throw Error('Native transaction/receipt dependencies are required')
  if(typeof originKind!=='string'||!/^litralib-[a-z]{1,32}$/.test(originKind)||!Array.isArray(variants)||!variants.length||!variants.every(value=>typeof value==='string'&&/^[a-z]{1,32}$/.test(value))||typeof variantOf!=='function')throw Error('Native transaction origin and variants are required')
  const stamp=()=>new Date(now()).toISOString()
  const signedOrigin=row=>{
    const signer=createHmac('sha256',secret)
    if(originKind!=='litralib-audit')signer.update(originKind+'\0')
    const bytes=signer.update(JSON.stringify(identity(row))).digest().subarray(0,16)
    bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128
    const hex=bytes.toString('hex'),historyClientId=hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20)
    return{kind:originKind,historyClientId}
  }
  function marked(operation,row){
    const meta=operation?.meta,origin=meta?.origin,proof=origin?.historyClientId
    // Real-time overwrites source/user identity; it cannot mint this HMAC before a native commit.
    if(operation?.doc!==row.documentId||operation?.v!==row.expectedVersion||String(meta?.user_id)!==row.userId||meta?.type!=='external'||meta?.source!=null||origin?.kind!==originKind||!uuid(proof))return false
    return timingSafeEqual(Buffer.from(proof.replaceAll('-',''),'hex'),Buffer.from(signedOrigin(row).historyClientId.replaceAll('-',''),'hex'))
  }
  async function store(lease,record,oldRaw){const raw=JSON.stringify(record);await lease.writeReceipt(record.operationId,raw,oldRaw);return raw}
  async function authorize(projectId,userId,lease){await lease.verify();const manifest=await readManifest(projectId,userId,lease.signal);await lease.verify();if(manifest?.projectId!==projectId)throw Error('Native project authorization failed');return manifest}
  async function reconcile(projectId,row,raw,lease){
    if(row.phase==='applied'||row.phase==='not_applied')return view(row)
    let cold=false,clean=false
    try{
      await drain(projectId);await lease.verify()
      const current=await readDocument(projectId,row.documentId,lease.signal);cold=current.alreadyLoaded===false;await lease.verify()
      const operation=await readOperation(projectId,row.documentId,row.expectedVersion);await lease.verify()
      if(marked(operation,row)&&current.version>=row.expectedVersion+1&&
        (current.version!==row.expectedVersion+1||digest(current.text)===row.afterDocumentHash)){
        // Retry a flush, never the edit, after a native500/lost response.
        await flushDocument(projectId,row.documentId);await lease.verify();clean=true
        const applied={...row,phase:'applied',nativeOrigin:signedOrigin(row),documentVersion:row.expectedVersion+1,observedVersion:current.version,checkedAt:stamp()}
        await store(lease,applied,raw);return view(applied)
      }
      if(!operation&&current.version===row.expectedVersion&&digest(current.text)===row.beforeDocumentHash){
        const rejected={...row,phase:'not_applied',reason:'no_native_edit',checkedAt:stamp()}
        await store(lease,rejected,raw);clean=true;return view(rejected)
      }
      return unknown(row.operationId)
    }catch{return unknown(row.operationId)}
    finally{if(cold&&clean){try{await lease.verify();await evictDocument(projectId,row.documentId)}catch{}}}
  }
  return{
    async transact(projectId,request,{signal}={}){
      validateRequest(request)
      const variant=variantOf(request);if(!variants.includes(variant))throw Error('Invalid native transaction variant')
      const fingerprint=requestDigest(projectId,request)
      try{return await withProjectLock(projectId,async lease=>{
        const existing=await lease.readReceipt(request.operationId)
        if(existing){
          await authorize(projectId,request.userId,lease)
          const row=parseReceipt(existing,originKind,variants)
          if(!row||row.projectId!==projectId||row.userId!==request.userId||row.documentId!==request.documentId||row.operationId!==request.operationId||row.requestDigest!==fingerprint)return unknown(request.operationId,'receipt_mismatch')
          return reconcile(projectId,row,existing,lease)
        }
        const expected=request.documents.find(doc=>doc.id===request.documentId)
        const baseline={schema:1,operationId:request.operationId,projectId,userId:request.userId,documentId:request.documentId,kind:request.kind,variant,requestDigest:fingerprint,expectedVersion:expected?.version||0,beforeDocumentHash:expected?.hash||'0'.repeat(64),afterDocumentHash:null,preparedAt:stamp()}
        let raw=null,writeEntered=false
        const guarded=createGuardedTransaction({validateRequest,prepare,withProjectLock:async(_project,operation)=>operation(lease),drain,readManifest,readDocument,evictDocument,
          commit:async plan=>{
            const prepared={...baseline,phase:'prepared',expectedVersion:plan.expectedVersion,beforeDocumentHash:plan.beforeDocumentHash,afterDocumentHash:plan.afterDocumentHash}
            let writing
            try{
              raw=await store(lease,prepared,null)
              writing={...prepared,phase:'writing'};raw=await store(lease,writing,raw)
              await lease.verify();writeEntered=true
              const result=await writeDocument({...plan,origin:signedOrigin(writing)},{projectId,request})
              await lease.verify()
              if(result?.litralibVersionConflict){const rejected={...writing,phase:'not_applied',reason:'precondition',checkedAt:stamp()};raw=await store(lease,rejected,raw);return{...view(rejected),cleanupTarget:false}}
              const current=await readDocument(projectId,plan.documentId,lease.signal),operation=await readOperation(projectId,plan.documentId,plan.expectedVersion)
              await lease.verify()
              if(!marked(operation,writing)||current.version!==plan.expectedVersion+1||digest(current.text)!==plan.afterDocumentHash)return unknown(request.operationId)
              const applied={...writing,phase:'applied',nativeOrigin:signedOrigin(writing),documentVersion:current.version,checkedAt:stamp()}
              raw=await store(lease,applied,raw)
              return{...view(applied),cleanupTarget:true}
            }catch{
              // A failed CAS of this update cannot downgrade a newer applied receipt.
              if(writing&&raw){try{await store(lease,{...writing,phase:'unknown',checkedAt:stamp()},raw)}catch{}}
              return unknown(request.operationId)
            }
          },
        })
        try{return await guarded(projectId,request,{signal})}
        catch(error){
          if(writeEntered||raw)return unknown(request.operationId)
          // Persist the terminal rejection so a delayed duplicate cannot later apply.
          const rejected={...baseline,phase:'not_applied',reason:error.status===422?'incomplete':error.status===413?'too_large':'precondition',checkedAt:stamp()}
          try{await store(lease,rejected,null);return view(rejected)}catch{return unknown(request.operationId)}
        }
      },{signal})}catch{return unknown(request.operationId)}
    },
    async recover(projectId,request,{signal}={}){
      if(!id(projectId)||!request||!uuid(request.operationId)||!id(request.userId)||!id(request.documentId))return unknown(request?.operationId,'invalid_recovery')
      try{return await withProjectLock(projectId,async lease=>{
        await authorize(projectId,request.userId,lease)
        const raw=await lease.readReceipt(request.operationId),row=raw&&parseReceipt(raw,originKind,variants)
        if(!row||row.projectId!==projectId||row.operationId!==request.operationId||row.userId!==request.userId||row.documentId!==request.documentId)return unknown(request.operationId,'receipt_unavailable')
        return reconcile(projectId,row,raw,lease)
      },{signal})}catch{return unknown(request.operationId)}
    },
  }
}
