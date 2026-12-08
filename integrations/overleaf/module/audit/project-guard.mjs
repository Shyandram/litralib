// SPDX-License-Identifier: AGPL-3.0-only
// Pure native transaction guard. The caller must hold/verify the drained project lock.
import { createHash } from 'node:crypto'
import { parseBibEntry } from './bibtex.mjs'
import { findEntryEnd } from './lattice/bib-entry.mjs'
import { identityConflicts,plainBibtex } from './identity.mjs'
import { normalizeDoi } from './lattice/health.mjs'
import { cleanupBibliography } from './proposal.mjs'
const MAX_DOC=512*1024,MAX_TOTAL=4*1024*1024,MAX_ENTRY=16384
const digest=value=>createHash('sha256').update(value).digest('hex')
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/.test(value)
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const version=value=>Number.isSafeInteger(value)&&value>=0
const allowed=new Set(['title','author','year','date','journal','journaltitle','booktitle','publisher','volume','number','pages','doi','url'])
export class ProjectGuardError extends Error{
  constructor(status=409){super(status===400?'Invalid bibliography transaction.':status===413?'The complete bibliography exceeds the supported size.':status===422?'Bibliography identity or proposal coverage is incomplete. Review the source manually.':'The project bibliography changed or has a conflicting identity. Refresh before applying.');this.status=status}
}
const fail=status=>{throw new ProjectGuardError(status)}
function path(value){return typeof value==='string'&&value.length<=8192&&!/[\\\x00-\x1f\x7f]/.test(value)&&value.split('/').every(part=>part&&part!=='.'&&part!=='..')&&/\.bib$/i.test(value)}
function parse(raw){try{const entry=parseBibEntry(raw);if(entry.limited)fail(422);return entry}catch(error){if(error instanceof ProjectGuardError)throw error;fail(422)}}
function identifier(entry){
  if(['crossref','xref','xdata'].some(name=>entry.fields.has(name)))fail(422)
  const identifiers=new Set()
  for(const name of ['doi','url']){
    const field=entry.fields.get(name)
    if(!field)continue
    if(!field.literal)fail(422)
    let value=plainBibtex(field.value).trim()
    if(!value)continue
    if(/\\/.test(value))fail(422)
    const resolver=/^https?:\/\/(?:dx\.)?doi\.org\//i.test(value)
    if(resolver){try{value=decodeURIComponent(value.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,''))}catch{fail(422)}}
    const doi=normalizeDoi(value)
    if(doi)identifiers.add(doi)
    else if(name==='doi'||resolver)fail(422)
  }
  if(identifiers.size>1)fail(422)
  return [...identifiers][0]||null
}
function entries(text){
  const rows=[];let headers=0
  for(let at=0;at<text.length;){
    if(text[at]==='%'){const end=text.indexOf('\n',at);if(end<0)break;at=end+1;continue}
    if(text[at]!=='@'){at++;continue}
    const from=at,header=/^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/.exec(text.slice(at,at+256))
    if(!header)fail(422)
    const bounds=findEntryEnd(text,at+header[0].length-1)
    if(!bounds)fail(422)
    at=bounds.end+1
    if(++headers>10000)fail(413)
    if(['string','preamble','comment'].includes(header[1].toLowerCase()))continue
    const raw=text.slice(from,at)
    if(Buffer.byteLength(raw)>MAX_ENTRY)fail(413)
    const entry=parse(raw)
    rows.push({from,raw,entry,doi:identifier(entry)})
  }
  return rows
}
function proposal(entry){
  if(!entry||!['metadata','local'].includes(entry.variant)||typeof entry.key!=='string'||!entry.key||entry.key.length>256||!version(entry.from)||entry.from>MAX_DOC)fail(400)
  if(typeof entry.before!=='string'||typeof entry.after!=='string')fail(400)
  if(Buffer.byteLength(entry.before)>MAX_ENTRY||Buffer.byteLength(entry.after)>MAX_ENTRY)fail(413)
  const before=parse(entry.before),after=parse(entry.after)
  if(before.key!==entry.key||after.key!==entry.key||entry.before===entry.after)fail(422)
  if(entry.variant==='local'){
    if(cleanupBibliography(entry.before).after!==entry.after)fail(422)
  }else{
    if(identityConflicts(entry.before,entry.after).length)fail(422)
    for(const name of new Set([...before.fields.keys(),...after.fields.keys()])){
      if(before.fields.get(name)?.raw===after.fields.get(name)?.raw)continue
      if(['primaryclass','howpublished'].includes(name)&&!after.fields.has(name))continue
      if(!allowed.has(name))fail(422)
    }
  }
  return{before,after}
}
export function validateTransactionRequest(request){
  if(!request||!id(request.userId)||!id(request.documentId)||!['apply','undo'].includes(request.kind)||typeof request.operationId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request.operationId)||!hash(request.manifestRevision))fail(400)
  if(!Array.isArray(request.documents)||!request.documents.length||request.documents.length>80)fail(400)
  const seen=new Set()
  for(const doc of request.documents){if(!doc||!id(doc.id)||!version(doc.version)||!hash(doc.hash)||seen.has(doc.id))fail(400);seen.add(doc.id)}
  proposal(request.entry)
  return request
}
export function prepareGuardedReplacement({manifest,snapshots,request}){
  validateTransactionRequest(request)
  if(!manifest||!Array.isArray(manifest.documents)||!Array.isArray(manifest.limited)||manifest.limited.length)fail(422)
  if(!id(manifest.projectId)||manifest.revision!==request.manifestRevision)fail(409)
  const metadata={documents:manifest.documents,limited:manifest.limited}
  if(Buffer.byteLength(JSON.stringify(metadata))>256*1024||manifest.documents.length>80)fail(413)
  if(digest(JSON.stringify(metadata))!==manifest.revision)fail(409)
  if(!Array.isArray(snapshots)||snapshots.length!==manifest.documents.length||snapshots.length!==request.documents.length)fail(409)
  const expected=new Map(request.documents.map(doc=>[doc.id,doc])),actual=new Map(),ids=new Set(),paths=new Set()
  let total=0
  for(const item of manifest.documents){
    if(!item||!id(item.id)||!path(item.path)||ids.has(item.id)||paths.has(item.path))fail(422)
    ids.add(item.id);paths.add(item.path)
  }
  for(const document of snapshots){
    const required=expected.get(document.id),meta=manifest.documents.find(item=>item.id===document.id)
    if(!required||!meta||actual.has(document.id)||document.path!==meta.path||document.version!==required.version||typeof document.text!=='string')fail(409)
    const size=Buffer.byteLength(document.text)
    if(size>MAX_DOC||(total+=size)>MAX_TOTAL)fail(413)
    if(digest(document.text)!==required.hash)fail(409)
    actual.set(document.id,{...document,rows:entries(document.text)})
  }
  const target=actual.get(request.documentId)
  if(!target)fail(409)
  const from=request.entry.from,[before,after]=request.kind==='apply'?[request.entry.before,request.entry.after]:[request.entry.after,request.entry.before]
  const selected=target.rows.find(row=>row.from===from&&row.raw===before&&row.entry.key===request.entry.key)
  if(!selected)fail(409)
  const next=parse(after),nextDoi=identifier(next)
  let keyMatches=0,recordCount=0
  for(const doc of actual.values())for(const row of doc.rows){
    if(++recordCount>10000)fail(413)
    if(row.entry.key.toLowerCase()===request.entry.key.toLowerCase())keyMatches++
    if(doc.id===target.id&&row===selected)continue
    if(nextDoi&&row.doi===nextDoi)fail(409)
  }
  if(keyMatches!==1)fail(409)
  const text=target.text.slice(0,from)+after+target.text.slice(from+before.length)
  if(Buffer.byteLength(text)>MAX_DOC||total-Buffer.byteLength(target.text)+Buffer.byteLength(text)>MAX_TOTAL)fail(413)
  return{operationId:request.operationId,userId:request.userId,documentId:target.id,expectedVersion:target.version,newLines:text.split('\n'),beforeDocumentHash:digest(target.text),afterDocumentHash:digest(text),origin:{kind:'litralib-audit'}}
}
