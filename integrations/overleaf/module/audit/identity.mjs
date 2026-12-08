// SPDX-License-Identifier: Apache-2.0
// Port of pinned Lattice citation_audit/identity.rs; see lattice/upstream.json.
import { parseBibEntry } from './bibtex.mjs'
import { normalizeDoi } from './lattice/health.mjs'
import {decodeAccents,plainBibtex,authorNames} from '../frontend/lattice/audit/author-names.ts'
export {decodeAccents,plainBibtex,authorNames}
const plain=plainBibtex
const normalize=value=>value.toLowerCase().replace(/\s+/gu,' ').trim()
export const normalizedTitle=value=>normalize(plain(value).replace(/[{}]/g,''))
export const entryDoi=entry=>{for(const field of ['doi','url']){const value=entry.fields.get(field);if(value?.literal){const doi=normalizeDoi(plain(value.value));if(doi)return doi}}return null}
export function arxivIdentity(entry){const values=['eprint','url','doi'].map(key=>entry.fields.get(key)?.value||'');for(const value of values){const match=/(?:^|arxiv[.:/]|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?/i.exec(value);if(match)return match[1].toLowerCase()}return null}
export function dropsShortName(local,remote){const title=local.replace(/[{}]/g,''),at=title.indexOf(':');if(at<0)return false;const head=title.slice(0,at),rest=title.slice(at+1);return head.trim().split(/\s+/).length<=3&&/[A-Za-z0-9]/.test(head)&&Boolean(rest.trim())&&normalizedTitle(rest)===normalizedTitle(remote)}
export function identityConflicts(before,remote){
  let local,other;try{local=parseBibEntry(before);other=parseBibEntry(remote)}catch{return['record']}
  const conflicts=[],value=(entry,key)=>entry.fields.get(key)?.value||'',title=value(local,'title'),remoteTitle=value(other,'title')
  if(['book','booklet','collection','inbook','incollection'].includes(local.kind)&&['article','inproceedings','conference','proceedings'].includes(other.kind))conflicts.push('ENTRYTYPE')
  if(!remoteTitle||local.fields.get('title')?.literal===false||/\\/.test(plain(title))||/\\/.test(plain(remoteTitle))||title&&normalizedTitle(title)!==normalizedTitle(remoteTitle)&&!dropsShortName(title,remoteTitle))conflicts.push('title')
  const doi=entryDoi(local),remoteDoi=entryDoi(other),localArxiv=arxivIdentity(local),remoteArxiv=arxivIdentity(other),sameIdentifier=doi&&doi===remoteDoi||localArxiv&&localArxiv===remoteArxiv
  if(!title&&!sameIdentifier)conflicts.push('title')
  if(doi&&!doi.startsWith('10.48550/')&&doi!==remoteDoi)conflicts.push('doi')
  if(localArxiv&&remoteArxiv&&localArxiv!==remoteArxiv)conflicts.push('arxiv')
  const year=entry=>{const field=entry.fields.get('year')||entry.fields.get('date');return field?.literal&&/^\d{4}(?:-|$)/.test(field.value.trim())?Number(field.value.trim().slice(0,4)):null}
  if(year(local)!==null&&year(other)!==null&&Math.abs(year(local)-year(other))>2)conflicts.push('year')
  const venue=['booktitle','journal','journaltitle'].map(key=>value(other,key)).find(Boolean)||''
  if(remoteDoi?.startsWith('10.18653/v1/')&&remoteDoi.includes('.findings-')&&!/\bfindings\b/i.test(venue))conflicts.push('venue')
  const authors=value(local,'author'),remoteAuthors=value(other,'author'),names=authorNames(authors),otherNames=authorNames(remoteAuthors)
  if(!names.length||local.fields.get('author')?.literal===false||other.fields.get('author')?.literal===false||/\\/.test(plain(authors))||/\\/.test(plain(remoteAuthors))||JSON.stringify(names)!==JSON.stringify(otherNames)||new Set(otherNames).size!==otherNames.length)conflicts.push('author')
  return [...new Set(conflicts)]
}
