// SPDX-License-Identifier: AGPL-3.0-only
import {carryOver,auditKey} from './lattice/audit-carry-over.ts'
import {bibliographyFields} from './bibliography-fields.ts'
// A host fingerprint compares parsed literal values, including private fields.
// It is used for informational continuity only, never native write authorization.
function fingerprint(raw){
  const header=/^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/.exec(raw)
  if(!header)return undefined
  const parsed=bibliographyFields(raw.slice(header[0].length,-1))
  if(parsed.limited||[...parsed.values.values()].some(field=>!field.literal))return undefined
  return JSON.stringify([header[1].toLowerCase(),[...parsed.values].sort(([a],[b])=>a.localeCompare(b)).map(([name,field])=>[name,field.value.replace(/\s+/gu,' ').trim()])])
}
export function continuedReview(entry,raw,row,snapshot){
  const current={path:entry.definition.id,key:entry.key,bibtex:raw,fingerprint:fingerprint(raw)}
  const prior=new Map([[auditKey(current),{snapshot,fingerprint:fingerprint(snapshot),result:row.result,applied:row.decision==='applied',kept:row.decision==='kept'}]])
  const carried=carryOver([current],prior)
  return carried.results[0]?{...row,informational:true,formatted:true}:null
}
