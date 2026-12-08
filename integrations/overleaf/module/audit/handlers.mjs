// SPDX-License-Identifier: AGPL-3.0-only
// Registered only behind native login/project-read/CSRF/rate-limit middleware.
import {parseBibEntry} from './bibtex.mjs'
import {arxivReference} from './arxiv-identity.mjs'
import { deadline,abortable } from './async.mjs'
import { AuditStoreError } from './store.mjs'
import { ProjectGuardError } from './project-guard.mjs'
import { resolveAuditSelection,AuditSelectionError } from './selection.mjs'
const validId=value=>typeof value==='string'&&/^[a-f0-9]{24}$/i.test(value)
const validHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const validRevision=value=>Number.isSafeInteger(value)&&value>=0
const strict=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key))
class AuditRequestError extends Error{
  constructor(status,message){super(message);this.status=status}
}
function inputError(){throw new AuditRequestError(400,'Choose a current reference and explicitly confirm metadata sharing.')}
export function createAuditHandlers({readRequest,userId,store,readSources,engine,operations,canWrite=()=>false}={}){
  if(![readRequest,userId,store,readSources,engine].every(fn=>typeof fn==='function'))throw Error('Native audit handler dependencies are required')
  const active=new Map();let total=0
  function handler(action,operation){return async(req,res)=>{
    res.set('Cache-Control','private, no-store')
    const canceled=new AbortController(),budget=deadline(canceled.signal,45000),signal=budget.signal
    const close=()=>{if(!res.writableEnded)canceled.abort(new DOMException('Reference lookup canceled.','AbortError'))}
    res.once('close',close)
    let admitted=false,activeKey
    try{
      const parsed=readRequest(req,action),projectId=parsed?.params?.Project_id,ownerId=String(userId(req)||'')
      if(!validId(projectId)||!validId(ownerId))inputError()
      const scope={userId:ownerId.toLowerCase(),projectId:projectId.toLowerCase()},body=parsed.body||{}
      const current=async()=>{signal.throwIfAborted();const api=await abortable(store(req,scope),signal);signal.throwIfAborted();return api}
      if(action==='check'){
        if(!strict(body,['selector','confirmed','expectedRevision','consentVersion'])||body.confirmed!==true||!validRevision(body.expectedRevision)||body.consentVersion!==undefined&&body.consentVersion!==2)inputError()
        const s=body.selector
        if(!strict(s,['documentId','key','from','sourceHash','kind'])||!validId(s.documentId)||typeof s.key!=='string'||!s.key||s.key.length>256||!validRevision(s.from)||s.from>512*1024||!validHash(s.sourceHash)||s.kind!==undefined&&!['bib','inline'].includes(s.kind))inputError()
        activeKey=scope.userId+':'+scope.projectId
        if(total>=16||(active.get(activeKey)||0)>=4)throw new AuditRequestError(429,'Reference checks are busy. Wait for a running check or cancel it.')
        total++;active.set(activeKey,(active.get(activeKey)||0)+1);admitted=true
      }else if(['apply','undo','recover'].includes(action)){
        if(!strict(body,action==='apply'?['recordId','expectedRevision','variant']:['recordId','expectedRevision'])||!validHash(body.recordId)||!validRevision(body.expectedRevision)||action==='apply'&&!['metadata','local'].includes(body.variant))inputError()
      }else if(action==='keep'){
        if(!strict(body,['recordId','expectedRevision'])||!validHash(body.recordId)||!validRevision(body.expectedRevision))inputError()
      }
      const api=await current()
      await operation({scope,body,api,signal,req,res})
    }catch(error){
      if(res.destroyed||canceled.signal.aborted)return
      const known=error instanceof AuditRequestError||error instanceof AuditStoreError||error instanceof AuditSelectionError||error instanceof ProjectGuardError
      const status=signal.aborted?504:known?error.status:502
      res.status(status).json({error:signal.aborted?'Reference check took too long. Retry.':known?error.message:'The reference report is unavailable. Refresh and retry.'})
    }finally{
      if(admitted){total--;const left=(active.get(activeKey)||1)-1;if(left)active.set(activeKey,left);else active.delete(activeKey)}
      budget.dispose();res.off('close',close)
    }
  }}
  return{
    ...(operations?Object.fromEntries(['apply','undo','recover'].map(action=>[action,handler(action,async({scope,body,api,signal,res})=>{
      const row=await operations[action](scope,body,{api,signal})
      if(!res.destroyed)res.json(row)
    })])):{}),
    report:handler('report',async({scope,api,signal,req,res})=>{
      const report=await abortable(api.getReport(scope),signal);signal.throwIfAborted()
      const writable=Boolean(operations)&&await canWrite(req,scope);signal.throwIfAborted()
      res.json({...report,capabilities:{onlineCheck:true,keep:true,apply:writable,undo:writable}})
    }),
    check:handler('check',async({scope,body,api,signal,res})=>{
      const snapshot=await abortable(readSources(scope.projectId),signal);signal.throwIfAborted()
      const entry=resolveAuditSelection(snapshot,body.selector)
      const parsedEntry=parseBibEntry(entry.before),preprint=parsedEntry.fields.get('pubstate')
      let needsArxivConsent=false
      if(!(preprint?.literal&&preprint.value.trim().toLowerCase()==='preprint')){
        try{needsArxivConsent=Boolean(arxivReference(parsedEntry))}catch{needsArxivConsent=true}
      }
      if(needsArxivConsent&&body.consentVersion!==2)throw new AuditRequestError(400,'Refresh Writer and explicitly agree to arXiv metadata sharing before this check.')
      const report=await abortable(api.getReport(scope),signal)
      const saved=report.entries.find(row=>row.documentId===entry.documentId&&row.key===entry.key&&row.from===entry.from&&row.sourceHash===entry.sourceHash&&(row.kind||'bib')===(entry.kind||'bib'))
      if((saved?.revision||0)!==body.expectedRevision||saved&&['pending','unknown','applied'].includes(saved.decision))throw new AuditStoreError(409)
      signal.throwIfAborted()
      const checker=engine(),options={signal,previousHealth:saved?.result?.health}
      const result=await abortable(entry.kind==='inline'?checker.checkInline(entry.inline,options):checker.check(entry.before,options),signal)
      signal.throwIfAborted()
      const refreshed=await abortable(readSources(scope.projectId),signal)
      const current=resolveAuditSelection(refreshed,body.selector)
      signal.throwIfAborted()
      result.coverage={...result.coverage,source:[...new Set([...(snapshot.limited||[]),...(refreshed.limited||[])])]}
      const stored=await abortable(api.saveResult(scope,{entry:current,result,expectedRevision:body.expectedRevision}),signal)
      signal.throwIfAborted();res.json(stored)
    }),
    keep:handler('keep',async({scope,body,api,signal,res})=>{
      const row=await abortable(api.keep(scope,{recordId:body.recordId,expectedRevision:body.expectedRevision}),signal)
      signal.throwIfAborted();res.json(row)
    }),
  }
}
