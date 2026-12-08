// SPDX-License-Identifier: Apache-2.0
// Host adaptation of pinned Lattice papers/ids.rs and citation.rs identity rules.
import {AuditProviderError} from './errors.mjs'
export function parseArxivId(value){
  if(typeof value!=='string'||value.length>512)return null
  let raw=value.trim()
  if(/^https?:\/\//i.test(raw)){
    let url;try{url=new URL(raw)}catch{return null}
    if(url.username||url.password||url.port)return null
    if(['arxiv.org','www.arxiv.org','export.arxiv.org'].includes(url.hostname.toLowerCase())){
      const path=/^\/(?:abs|pdf|html)\/(.+)$/i.exec(url.pathname);if(!path)return null
      try{raw=decodeURIComponent(path[1]).replace(/\.pdf$/i,'')}catch{return null}
    }else if(['doi.org','dx.doi.org'].includes(url.hostname.toLowerCase())){
      try{raw=decodeURIComponent(url.pathname.slice(1))}catch{return null}
      if(!/^10\.48550\/arxiv\./i.test(raw))return null
    }else return null
  }
  raw=raw.replace(/^arxiv\s*:\s*/i,'').replace(/^10\.48550\/arxiv\./i,'').toLowerCase()
  const match=/^(\d{4}\.\d{4,5}|[a-z]+(?:[.-][a-z]+)*\/\d{7})(v[1-9]\d{0,5})?$/.exec(raw)
  if(!match)return null
  const number=match[1].split('/').at(-1),month=Number(number.slice(2,4))
  if(month<1||month>12)return null
  return{base:match[1],version:match[2]||'',id:match[1]+(match[2]||'')}
}
export function arxivReference(entry){
  const invalid=()=>{throw new AuditProviderError('invalid_identity')},references=[]
  const archive=entry.fields.get('archiveprefix'),arxivArchive=archive?.literal&&archive.value.trim().toLowerCase()==='arxiv'
  for(const name of ['eprint','url','doi']){
    const field=entry.fields.get(name);if(!field)continue
    if(name==='eprint'&&!field.literal)invalid()
    const value=field.value||'',parsed=field.literal?parseArxivId(value):null
    const hint=/arxiv(?:[.:/]|\.org)/i.test(value)||name==='eprint'&&arxivArchive
    if(!parsed){if(hint)invalid();continue}
    if(!field.literal)invalid()
    references.push(parsed)
  }
  if(!references.length)return null
  if(archive&&(!archive.literal||archive.value.trim().toLowerCase()!=='arxiv'))invalid()
  const bases=new Set(references.map(value=>value.base)),versions=new Set(references.map(value=>value.version).filter(Boolean))
  if(bases.size!==1||versions.size>1)invalid()
  return references.find(value=>value.version)||references[0]
}
