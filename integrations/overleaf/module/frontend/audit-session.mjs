// SPDX-License-Identifier: AGPL-3.0-only
// Project-owned, in-memory audit state. No browser storage or library credentials.
import { findEntryEnd } from '../audit/lattice/bib-entry.mjs'
import { beginExpectedAuditUpdate } from './audit-expected-update.mjs'
import { continuedReview } from './audit-continuity.mjs'
import { publicUrl } from './public-url.mjs'
const requestError=(message,status)=>Object.assign(new Error(message),{status})
const canceled=()=>new DOMException('Reference check canceled.','AbortError')
function entryText(entry){
  const source=entry?.definition?.text,from=entry?.definition?.offset
  if(typeof source!=='string'||!Number.isSafeInteger(from)||from<0)throw Error('Refresh the bibliography before checking this entry.')
  if(entry?.definition?.inline){
    const raw=entry.definition.inline.raw
    if(typeof raw!=='string'||source.slice(from,from+raw.length)!==raw||new TextEncoder().encode(raw).length>16384)throw Error('Refresh the complete inline reference before checking it.')
    return raw
  }
  const header=/^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/.exec(source.slice(from,from+256))
  const bounds=header&&findEntryEnd(source,from+header[0].length-1)
  if(!bounds)throw Error('A complete bibliography entry is required.')
  const raw=source.slice(from,bounds.end+1)
  if(new TextEncoder().encode(raw).length>16384)throw Error('This entry exceeds the 16 KiB check limit.')
  return raw
}
function validRecord(row){return row&&typeof row.id==='string'&&/^[a-f0-9]{64}$/.test(row.id)&&Number.isSafeInteger(row.revision)&&row.revision>0&&row.result&&typeof row.result.before==='string'}
export function createAuditSession({projectId,userId,flush,csrf,current=()=>true,fetcher=fetch,crypto=globalThis.crypto}={}){
  if(!/^[a-f0-9]{24}$/i.test(projectId)||typeof flush!=='function'||typeof csrf!=='function')throw Error('A native writing project is required.')
  let closed=false,epoch=0,busy=false,records=[],capabilities={apply:false,undo:false}
  const controllers=new Set(),path='/project/'+projectId+'/litralib/audit'
  function check(version=epoch){if(closed||!current())throw Error('The paper changed or its review session closed.');if(version!==epoch)throw canceled()}
  function remember(row){if(!validRecord(row))throw Error('The saved reference report was invalid. Refresh it.');const at=records.findIndex(value=>value.id===row.id);if(at<0)records.push(row);else records[at]=row}
  async function request(suffix,body,parent){
    const version=epoch;check(version)
    const controller=new AbortController();controllers.add(controller)
    const signals=[controller.signal,AbortSignal.timeout(50000)];if(parent)signals.push(parent)
    const signal=AbortSignal.any(signals)
    try{
      const response=await fetcher(publicUrl(path+suffix),{method:body?'POST':'GET',credentials:'same-origin',redirect:'follow',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json','X-CSRF-Token':csrf()}: {})},...(body?{body:JSON.stringify(body)}:{}),signal})
      check(version);signal.throwIfAborted()
      if(response.redirected||response.status===401)throw requestError('Sign in to Writer again, then reopen the bibliography.',401)
      if(response.status===403)throw requestError('Your access to this paper changed. Reopen the paper or ask its owner.',403)
      const value=await response.json().catch(()=>null);check(version);signal.throwIfAborted()
      if(!response.ok)throw requestError(typeof value?.error==='string'?value.error.slice(0,400):response.status===429?'Reference checks are busy. Wait and retry.':'The reference check could not finish. Refresh and retry.',response.status)
      return value
    }finally{controllers.delete(controller)}
  }
  const replacement=row=>row.operation&&['pending','unknown'].includes(row.decision)?row.operation.variant:row.appliedVariant||'metadata'
  const after=row=>replacement(row)==='local'?row.result.localRepair?.after:row.result.after
  const snapshots=row=>row.kind==='inline'?[row.sourceText]:['pending','unknown'].includes(row.decision)?[row.result.before,after(row)]:[row.decision==='applied'?after(row):row.result.before]
  function matching(entry,raw){
    return records.filter(row=>row.documentId===entry.definition.id&&row.key===entry.key&&(row.kind==='inline')===Boolean(entry.definition.inline)&&snapshots(row).includes(raw)).sort((a,b)=>Number(['pending','unknown'].includes(b.decision))-Number(['pending','unknown'].includes(a.decision))||String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))||b.revision-a.revision)[0]||null
  }
  async function change(action,row,variant){
    check();if((row?.kind==='inline'||row?.result?.readOnly===true)&&action!=='recover')throw Error('Inline references require manual prose edits; automatic replacements are disabled.')
    if(!validRecord(row)||row.informational&&action!=='recover')throw Error('Refresh or recheck the current entry before changing it.')
    if(busy)throw Error('A reference action is already running.')
    const version=epoch,controller=new AbortController();controllers.add(controller);busy=true
    let ticket
    try{
      if(action!=='recover'){await flush(controller.signal);check(version);controller.signal.throwIfAborted();ticket=beginExpectedAuditUpdate({projectId,userId,documentId:row.documentId})}
      const saved=await request('/'+action,{recordId:row.id,expectedRevision:row.revision,...(action==='apply'?{variant}: {})},controller.signal)
      check(version);remember(saved);ticket?.settle(saved);return saved
    }finally{ticket?.dispose();busy=false;controllers.delete(controller)}
  }
  function cancel(){epoch++;for(const controller of controllers)controller.abort(canceled());controllers.clear()}
  return{
    get capabilities(){return{...capabilities}},
    unresolved:()=>records.filter(row=>['pending','unknown'].includes(row.decision)),
    apply:(row,variant)=>change('apply',row,variant),undo:row=>change('undo',row),recover:row=>change('recover',row),
    cancel,dispose(){closed=true;cancel();records=[]},
    async load(){
      const value=await request('')
      if(!value||!Array.isArray(value.entries)||value.entries.length>200||!value.entries.every(validRecord))throw Error('The saved reference report is unavailable. Retry.')
      const merged=new Map(value.entries.map(row=>[row.id,row]))
      for(const row of records)if(!merged.has(row.id)||merged.get(row.id).revision<row.revision)merged.set(row.id,row)
      capabilities={apply:value.capabilities?.apply===true,undo:value.capabilities?.undo===true}
      records=[...merged.values()];return{...value,entries:[...records]}
    },
    recordFor(entry){
      let raw;try{raw=entryText(entry)}catch{return null}
      return matching(entry,raw)
    },
    reviewFor(entry){
      let raw;try{raw=entryText(entry)}catch{return null}
      const exact=matching(entry,raw);if(exact)return exact
      const previous=records.filter(row=>row.documentId===entry.definition.id&&row.key===entry.key&&(row.kind==='inline')===Boolean(entry.definition.inline)).sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))||b.revision-a.revision)
      if(entry.definition.inline){for(const row of previous){const carried=continuedReview(entry,entry.definition.inline.bibtex,row,row.result.before);if(carried)return carried}}
      for(const row of previous){for(const snapshot of snapshots(row).filter(value=>typeof value==='string')){const carried=continuedReview(entry,raw,row,snapshot);if(carried)return carried}}
      const unresolved=previous.find(row=>['pending','unknown','applied'].includes(row.decision))
      return unresolved?{...unresolved,informational:true}:null
    },
    async keep(row){
      check();if(!validRecord(row))throw Error('Refresh the saved reference before keeping it.')
      const saved=await request('/keep',{recordId:row.id,expectedRevision:row.revision});remember(saved);return saved
    },
    async checkBatch(entries,{confirmed=false,onProgress=()=>{}}={}){
      check()
      if(confirmed!==true)throw Error('Explicitly confirm sharing the selected metadata before an online check.')
      if(!Array.isArray(entries)||!entries.length||entries.length>20)throw Error('Select between 1 and 20 references.')
      if(new Set(entries.map(entry=>entry.definition.id+':'+entry.definition.offset)).size!==entries.length)throw Error('Choose distinct bibliography entries.')
      if(busy)throw Error('A reference check is already running.')
      if(!crypto?.subtle)throw Error('Metadata checks require a secure browser context. Open Writer on HTTPS or loopback.')
      const version=epoch,controller=new AbortController();controllers.add(controller);busy=true
      let next=0,completed=0;const errors=[],saved=[]
      const progress=()=>{check(version);onProgress({completed,total:entries.length,errors:[...errors],records:[...saved]})}
      const recordFor=entry=>{const raw=entryText(entry);return records.find(row=>row.documentId===entry.definition.id&&row.from===entry.definition.offset&&row.key===entry.key&&(row.kind==='inline')===Boolean(entry.definition.inline)&&(row.kind==='inline'?row.sourceText:row.result.before)===raw)}
      try{
        await flush(controller.signal);check(version);controller.signal.throwIfAborted();progress()
        await Promise.all(Array.from({length:Math.min(4,entries.length)},async()=>{
          while(next<entries.length){
            const entry=entries[next++]
            try{
              check(version);controller.signal.throwIfAborted()
              const raw=entryText(entry),encoded=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));check(version)
              const sourceHash=[...new Uint8Array(encoded)].map(value=>value.toString(16).padStart(2,'0')).join('')
              const previous=recordFor(entry)
              const row=await request('/check',{selector:{documentId:entry.definition.id,key:entry.key,from:entry.definition.offset,sourceHash,...(entry.definition.inline?{kind:'inline'}:{})},confirmed:true,consentVersion:2,expectedRevision:previous?.revision||0},controller.signal)
              check(version);remember(row);saved.push(row)
            }catch(error){
              if(controller.signal.aborted||version!==epoch||closed||!current())throw canceled()
              errors.push({documentId:entry.definition.id,from:entry.definition.offset,key:entry.key,message:error instanceof Error?error.message:'Reference check failed.'})
            }
            completed++;progress()
          }
        }))
        return{completed,records:saved,errors}
      }finally{busy=false;controllers.delete(controller)}
    },
  }
}
