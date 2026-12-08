// SPDX-License-Identifier: AGPL-3.0-only
// Server-owned proposal variants. Browser callers select a saved variant, never text.
import { parseBibEntry } from './bibtex.mjs'
import { cleanupBibliography } from './proposal.mjs'
export function savedProposal(row,variant){
  if(row?.kind==='inline'||row?.result?.readOnly===true)return null
  const before=row?.result?.before,after=variant==='metadata'?row?.result?.after:variant==='local'?row?.result?.localRepair?.after:undefined
  if(typeof before!=='string'||typeof after!=='string'||before===after||Buffer.byteLength(before)>16384||Buffer.byteLength(after)>16384)return null
  try{
    const a=parseBibEntry(before),b=parseBibEntry(after)
    if(a.limited||b.limited||a.key!==row.key||b.key!==row.key)return null
    if(variant==='local'&&cleanupBibliography(before).after!==after)return null
    return{before,after}
  }catch{return null}
}
