// SPDX-License-Identifier: AGPL-3.0-only
import { bibliographyFields } from '../frontend/bibliography-fields.ts'
import { findEntryEnd } from './lattice/bib-entry.mjs'
export function parseBibEntry(input){
  if(typeof input!=='string'||Buffer.byteLength(input)>16384)throw Error('Bibliography entry exceeds the supported size.')
  const raw=input.trim(),header=/^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/.exec(raw)
  if(!header||['string','preamble','comment'].includes(header[1].toLowerCase()))throw Error('A complete bibliography entry is required.')
  const open=header[0].length-1,bounds=findEntryEnd(raw,open)
  if(!bounds||raw.slice(bounds.end+1).trim())throw Error('Exactly one complete bibliography entry is required.')
  const body=raw.slice(open+1,bounds.end),key=/^\s*([^\s,{}()]+)\s*,/.exec(body)?.[1]
  if(!key||key.length>256)throw Error('A supported bibliography key is required.')
  const parsed=bibliographyFields(body)
  return{raw,key,kind:header[1].toLowerCase(),kindFrom:1,kindTo:1+header[1].length,bodyOffset:open+1,end:bounds.end,fields:parsed.values,limited:parsed.limited}
}
