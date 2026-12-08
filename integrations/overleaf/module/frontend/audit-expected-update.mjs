// SPDX-License-Identifier: AGPL-3.0-only
// Acknowledge one initiated update only after its exact native proof returns.
const active=new Map(),recent=new Map(),key=({projectId,userId,documentId})=>projectId+':'+userId+':'+documentId
function matches(row,update){
  const op=row?.operation,origin=update.meta.origin
  return ['applied','undone'].includes(op?.phase)&&op.expectedVersion===update.v&&op.documentVersion===update.v+1&&op.nativeOrigin?.kind===origin.kind&&op.nativeOrigin?.historyClientId===origin.historyClientId
}
function consume(identity,update){
  const rows=recent.get(identity),index=rows?.findIndex(row=>matches(row,update))??-1
  if(index<0)return false
  rows.splice(index,1);if(!rows.length)recent.delete(identity);return true
}
export function beginExpectedAuditUpdate(scope){
  const identity=key(scope)
  if(active.has(identity))throw Error('A source change is already running for this document.')
  let resolve,finished=false
  const result=new Promise(done=>resolve=done),ticket={result};active.set(identity,ticket)
  function settle(value){
    if(finished)return
    finished=true;clearTimeout(timer);if(active.get(identity)===ticket)active.delete(identity)
    if(['applied','undone'].includes(value?.operation?.phase)){
      const rows=recent.get(identity)||[];rows.push(value);if(rows.length>8)rows.shift();recent.set(identity,rows)
      const expiry=setTimeout(()=>{const rows=recent.get(identity),index=rows?.indexOf(value)??-1;if(index>=0)rows.splice(index,1);if(!rows?.length)recent.delete(identity)},10000);expiry.unref?.()
    }
    resolve(value)
  }
  const timer=setTimeout(()=>settle(null),55000);timer.unref?.()
  return{settle,dispose:()=>settle(null)}
}
// Agent turns save through the native compare-and-set with source "litralib-agent" (their Undo with
// "litralib-agent-undo", so History keeps the two apart). Only the tab of the user who asked expects them (keyed by that user's own id), for a short window while the turn runs; anyone else, including
// collaborators, still gets Overleaf's notice.
export const AGENT_SOURCES=Object.freeze(['litralib-agent','litralib-agent-undo'])
const agentExpected=new Map()
export function expectAgentUpdates(projectId,userId,ms){
  if(typeof projectId!=='string'||typeof userId!=='string')return
  const until=Date.now()+Math.min(60000,Math.max(0,ms)),key=projectId+':'+userId
  if((agentExpected.get(key)??0)<until)agentExpected.set(key,until)
}
// Git pulls and pushes (module/git) write through the same compare-and-set with source "litralib-git": the same rule,
// for the tab of the person whose own pull or push is running (git-panel.jsx).
const gitExpected=new Map()
export function expectGitUpdates(projectId,userId,ms){
  if(typeof projectId!=='string'||typeof userId!=='string')return
  const until=Date.now()+Math.min(60000,Math.max(0,ms)),key=projectId+':'+userId
  if((gitExpected.get(key)??0)<until)gitExpected.set(key,until)
}
export async function acknowledgeAuditUpdate(projectId,documentId,update){
  const meta=update?.meta,origin=meta?.origin
  if(meta?.type==='external'&&AGENT_SOURCES.includes(meta.source)&&origin==null&&typeof meta.user_id==='string'&&(agentExpected.get(projectId+':'+meta.user_id)??0)>Date.now())return true
  if(meta?.type==='external'&&meta.source==='litralib-git'&&origin==null&&typeof meta.user_id==='string'&&(gitExpected.get(projectId+':'+meta.user_id)??0)>Date.now())return true
  if(meta?.type!=='external'||meta.source!=null||!['litralib-audit','litralib-figure'].includes(origin?.kind)||typeof meta.user_id!=='string'||!Number.isSafeInteger(update.v)||update.doc&&update.doc!==documentId)return false
  const identity=key({projectId,documentId,userId:meta.user_id})
  if(consume(identity,update))return true
  const ticket=active.get(identity)
  if(!ticket)return false
  await ticket.result
  return consume(identity,update)
}
