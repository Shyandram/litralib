// SPDX-License-Identifier: AGPL-3.0-only
// Personal review metadata on native Mongo. Never an independent manuscript store.
import { createHash } from 'node:crypto'
import { parseBibEntry } from './bibtex.mjs'
import { savedProposal } from './saved-proposal.mjs'
const MAX_RESULT=48*1024,MAX_ENTRY=16*1024,MAX_REPORT=4*1024*1024,MAX_ROWS=200
const digest=value=>createHash('sha256').update(value).digest('hex')
const copy=value=>JSON.parse(JSON.stringify(value))
const messages=new Map([[400,'Choose a valid saved reference and revision.'],[403,'Project access is required.'],[404,'This saved reference is unavailable.'],[409,'This review changed or has an unresolved operation. Refresh before continuing.'],[413,'The reference report exceeds its supported size.'],[502,'The private reference report is temporarily unavailable.']])
export class AuditStoreError extends Error{
  constructor(status){super(messages.get(status)||messages.get(502));this.name='AuditStoreError';this.status=messages.has(status)?status:502}
}
const fail=status=>{throw new AuditStoreError(status)}
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/i.test(value)?value.toLowerCase():fail(400)
const revision=value=>Number.isSafeInteger(value)&&value>=0?value:fail(400)
const recordId=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)?value:fail(400)
function scopeOf(context){const owner=id(context?.userId),project=id(context?.projectId);return{_id:owner+':'+project,owner,project}}
function bytes(value){try{return Buffer.byteLength(JSON.stringify(value))}catch{fail(400)}}
function validateResult(entry,result,documentBytes){
  if(!entry||typeof entry!=='object'||!result||typeof result!=='object')fail(400)
  const documentId=id(entry.documentId),sourceVersion=revision(entry.sourceVersion),from=revision(entry.from)
  if(typeof entry.key!=='string'||!entry.key||entry.key.length>256||typeof entry.before!=='string'||from>512*1024)fail(400)
  const inline=entry.kind==='inline'
  if(entry.kind!==undefined&&!['bib','inline'].includes(entry.kind))fail(400)
  if(inline){
    if(typeof entry.sourceText!=='string'||!/^\\bibitem(?![A-Za-z@])/.test(entry.sourceText)||result.readOnly!==true||result.after!==undefined||result.localRepair!==undefined)fail(400)
    if(Buffer.byteLength(entry.sourceText)>MAX_ENTRY)fail(413)
    if(result.reference!==undefined){if(typeof result.reference!=='string'||Buffer.byteLength(result.reference)>MAX_ENTRY)fail(413);try{if(parseBibEntry(result.reference).limited)fail(400)}catch{fail(400)}}
  }
  const storedSize=documentBytes(result)
  if(!Number.isSafeInteger(storedSize)||storedSize<0)fail(400)
  if(Buffer.byteLength(entry.before)>MAX_ENTRY||bytes(result)>MAX_RESULT||storedSize>MAX_RESULT)fail(413)
  let parsed;try{parsed=parseBibEntry(entry.before)}catch{fail(400)}
  if(parsed.limited||parsed.key!==entry.key||result.before!==entry.before||!['checked','update','unavailable','skipped'].includes(result.status)||!Array.isArray(result.changes))fail(400)
  if(result.after!==undefined){
    if(typeof result.after!=='string'||Buffer.byteLength(result.after)>MAX_ENTRY)fail(413)
    try{const next=parseBibEntry(result.after);if(next.limited||next.key!==entry.key)fail(400)}catch{fail(400)}
    if(!['update','unavailable'].includes(result.status)||!result.changes.length||result.after===entry.before)fail(400)
  }
  const sourceHash=digest(inline?entry.sourceText:entry.before),identity=digest(documentId+'\0'+entry.key+'\0'+from+'\0'+sourceHash)
  return{id:identity,documentId,key:entry.key,from,sourceVersion,sourceHash,...(inline?{kind:'inline',sourceText:entry.sourceText}:{}),result:copy(result)}
}
export function createAuditStore({collection,authorize,documentBytes=bytes,now=Date.now}={}){
  if(!collection||!['findOne','insertOne','replaceOne'].every(name=>typeof collection[name]==='function')||typeof authorize!=='function'||typeof documentBytes!=='function')throw Error('Native collection and current project authorization are required')
  const options={writeConcern:{w:'majority',j:true,wtimeoutMS:5000}}
  const timestamp=()=>new Date(now()).toISOString()
  async function allowed(context,write=false){if(!await authorize(context,{write}))fail(403)}
  function bounded(report){
    const size=documentBytes(report)
    if(!Number.isSafeInteger(size)||size<0)fail(502)
    // Reserve the native version/origin and final timestamps before a write can start.
    const reserved=report.entries.filter(row=>['pending','unknown'].includes(row.decision)).length*512
    if(report.entries.length>MAX_ROWS||size+reserved>MAX_REPORT||bytes(report)+reserved>MAX_REPORT)fail(413)
  }
  async function load(scope){
    let report;try{report=await collection.findOne(scope,{maxTimeMS:5000})}catch{fail(502)}
    if(!report)return null
    if(report.schema!==1||report._id!==scope._id||report.owner!==scope.owner||report.project!==scope.project||!Number.isSafeInteger(report.revision)||report.revision<1||!Array.isArray(report.entries))fail(502)
    bounded(report)
    return report
  }
  async function mutate(context,write,change){
    const scope=scopeOf(context),canonical={userId:scope.owner,projectId:scope.project}
    for(let attempt=0;attempt<4;attempt++){
      await allowed(canonical,write)
      const current=await load(scope),next=current?copy(current):{...scope,schema:1,revision:0,entries:[]}
      const row=change(next)
      next.revision++;next.updatedAt=timestamp();bounded(next)
      // A lookup may have taken seconds. Recheck before persisting its result/intent.
      await allowed(canonical,write)
      try{
        if(!current){await collection.insertOne(next,options);return copy(row)}
        const saved=await collection.replaceOne({...scope,revision:current.revision},next,options)
        if(saved.matchedCount===1)return copy(row)
      }catch(error){if(error.code!==11000)fail(502)}
    }
    fail(409)
  }
  function currentRow(report,input){
    recordId(input.recordId);revision(input.expectedRevision)
    const row=report.entries.find(entry=>entry.id===input.recordId)
    if(!row)fail(404)
    if(row.revision!==input.expectedRevision)fail(409)
    return row
  }
  const bump=row=>{row.revision++;row.updatedAt=timestamp();return row}
  return{
    async getReport(context){
      const scope=scopeOf(context),canonical={userId:scope.owner,projectId:scope.project}
      await allowed(canonical)
      const report=await load(scope)
      await allowed(canonical)
      return{revision:report?.revision||0,entries:copy(report?.entries||[]),updatedAt:report?.updatedAt||null}
    },
    async saveResult(context,{entry,result,expectedRevision}={}){
      revision(expectedRevision)
      const value=validateResult(entry,result,documentBytes)
      return mutate(context,false,report=>{
        const index=report.entries.findIndex(row=>row.id===value.id),old=report.entries[index]
        if((old?.revision||0)!==expectedRevision||old&&['pending','unknown','applied'].includes(old.decision))fail(409)
        const row={...value,revision:expectedRevision+1,decision:'review',updatedAt:timestamp()}
        if(index<0)report.entries.push(row);else report.entries[index]=row
        return row
      })
    },
    async keep(context,input={}){
      return mutate(context,false,report=>{
        const row=currentRow(report,input)
        if(['pending','unknown','applied'].includes(row.decision))fail(409)
        row.decision='kept';return bump(row)
      })
    },
    // Internal host API only. Public callers never supply operation hashes or replacement text.
    async claimOperation(context,input={}){
      const op=input.operation
      if(!op||typeof op.id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(op.id)||!['apply','undo'].includes(op.kind))fail(400)
      revision(op.expectedVersion);recordId(op.beforeHash);recordId(op.afterHash)
      if(!['metadata','local'].includes(op.variant))fail(400)
      for(const name of ['requestDigest','beforeDocumentHash','afterDocumentHash'])recordId(op[name])
      return mutate(context,true,report=>{
        const row=currentRow(report,input),pair=savedProposal(row,op.variant)
        if(!pair)fail(409)
        const {before,after}=pair
        if(op.kind==='undo'&&op.variant!==row.appliedVariant)fail(409)
        if(op.kind==='apply'&&!['review','kept','undone','conflict'].includes(row.decision)||op.kind==='undo'&&row.decision!=='applied')fail(409)
        const [from,to]=op.kind==='apply'?[before,after]:[after,before]
        if(digest(from)!==op.beforeHash||digest(to)!==op.afterHash||op.expectedVersion<row.sourceVersion)fail(409)
        if(row.operation)row.previousOperation=copy(row.operation)
        row.operation={id:op.id,kind:op.kind,variant:op.variant,expectedVersion:op.expectedVersion,beforeHash:op.beforeHash,afterHash:op.afterHash,requestDigest:op.requestDigest,beforeDocumentHash:op.beforeDocumentHash,afterDocumentHash:op.afterDocumentHash,phase:'pending',createdAt:timestamp()}
        row.decision='pending';return bump(row)
      })
    },
    async finishOperation(context,input={}){
      if(!['applied','undone','conflict','unknown'].includes(input.outcome)||typeof input.operationId!=='string')fail(400)
      return mutate(context,true,report=>{
        const row=currentRow(report,input),op=row.operation
        if(!op||op.id!==input.operationId||!['pending','unknown'].includes(row.decision))fail(409)
        const success=op.kind==='apply'?'applied':'undone'
        if(['applied','undone'].includes(input.outcome)){
          if(input.outcome!==success||!Number.isSafeInteger(input.documentVersion)||input.documentVersion!==op.expectedVersion+1)fail(409)
          if(input.nativeOrigin?.kind!=='litralib-audit'||typeof input.nativeOrigin.historyClientId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.nativeOrigin.historyClientId))fail(409)
          op.documentVersion=input.documentVersion;op.nativeOrigin=copy(input.nativeOrigin)
          if(op.kind==='apply')row.appliedVariant=op.variant
        }
        op.phase=input.outcome;op.finishedAt=timestamp();row.decision=input.outcome==='conflict'&&op.kind==='undo'?'applied':input.outcome
        return bump(row)
      })
    },
  }
}
