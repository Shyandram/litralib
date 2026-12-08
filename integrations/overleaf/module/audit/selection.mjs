// SPDX-License-Identifier: AGPL-3.0-only
// Resolve browser selectors against actual native .bib source; nested fake entries are skipped.
import { inlineReferences } from '../frontend/lattice/audit/inline-references.ts'
import { createHash } from 'node:crypto'
import { findEntryEnd } from './lattice/bib-entry.mjs'
import { parseBibEntry } from './bibtex.mjs'
export class AuditSelectionError extends Error{
  constructor(status=409){super(status===413?'This bibliography entry exceeds the supported size.':'The selected bibliography entry changed or is unavailable. Refresh the bibliography.');this.status=status}
}
function documentFor(snapshot,selector){
  const matches=snapshot?.documents?.filter(document=>document.id===selector.documentId)||[]
  if(matches.length!==1||!(selector.kind==='inline'?/\.tex$/i:/\.bib$/i).test(matches[0].path))throw new AuditSelectionError()
  const document=matches[0],text=document.text
  if(typeof text!=='string'||!Number.isSafeInteger(document.version)||document.version<0)throw new AuditSelectionError()
  return document
}
// Top-level entries of one .bib text ({from, before}); @string/@preamble/@comment and commented lines are skipped.
export function* entries(text){
  let count=0
  for(let at=0;at<text.length;){
    if(text[at]==='%'){const end=text.indexOf('\n',at);if(end<0)break;at=end+1;continue}
    if(text[at]!=='@'){at++;continue}
    const from=at,header=/^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/.exec(text.slice(at,at+256))
    if(!header){at++;continue}
    const bounds=findEntryEnd(text,at+header[0].length-1)
    if(!bounds)break
    at=bounds.end+1
    if(['string','preamble','comment'].includes(header[1].toLowerCase()))continue
    if(++count>10000)throw new AuditSelectionError(413)
    yield{from,before:text.slice(from,at)}
  }
}
function selected(document,key,from,before){
    if(Buffer.byteLength(before)>16384)throw new AuditSelectionError(413)
    let parsed;try{parsed=parseBibEntry(before)}catch{throw new AuditSelectionError()}
    const sourceHash=createHash('sha256').update(before).digest('hex')
    if(parsed.limited||parsed.key!==key)throw new AuditSelectionError()
    return{documentId:document.id,key:parsed.key,from,sourceVersion:document.version,before,sourceHash}
}
export function resolveAuditSelection(snapshot,selector){
  const document=documentFor(snapshot,selector)
  if(selector.kind==='inline'){
    const references=inlineReferences(document.text).references.filter(reference=>reference.offset===selector.from&&reference.key===selector.key)
    if(references.length!==1)throw new AuditSelectionError()
    const inline=references[0],sourceHash=createHash('sha256').update(inline.raw).digest('hex')
    if(sourceHash!==selector.sourceHash)throw new AuditSelectionError()
    return{kind:'inline',documentId:document.id,key:inline.key,from:inline.offset,sourceVersion:document.version,before:inline.bibtex,sourceText:inline.raw,sourceHash,inline}
  }
  for(const entry of entries(document.text)){
    if(entry.from!==selector.from)continue
    const value=selected(document,selector.key,entry.from,entry.before)
    if(value.sourceHash!==selector.sourceHash)throw new AuditSelectionError()
    return value
  }
  throw new AuditSelectionError()
}
export function findAuditSelection(snapshot,selector){
  const document=documentFor(snapshot,selector);let match
  for(const entry of entries(document.text)){
    if(entry.before!==selector.before)continue
    if(match)throw new AuditSelectionError()
    match=selected(document,selector.key,entry.from,entry.before)
  }
  if(!match)throw new AuditSelectionError()
  return match
}
