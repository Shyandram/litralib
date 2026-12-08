// SPDX-License-Identifier: Apache-2.0
// Native surgical merge port of pinned Lattice citation_audit/proposal.rs.
import { parseBibEntry } from './bibtex.mjs'
import { authorNames,plainBibtex,dropsShortName,entryDoi,identityConflicts,normalizedTitle } from './identity.mjs'
export { parseBibEntry } from './bibtex.mjs'
const MERGED=['title','author','year','journal','booktitle','publisher','volume','number','pages','doi','url']
const normalized=value=>value.toLowerCase().replace(/\s+/gu,' ').trim()
const pageRange=value=>value.trim().replace(/^([A-Za-z]*\d+)\s*(?:-{1,3}|[–—−])\s*([A-Za-z]*\d+)$/,'$1--$2')
function same(field,a,b){if(field==='title')return a.includes('{')&&normalizedTitle(a)===normalizedTitle(b)||a.replace(/[{}]/g,'').replace(/\s+/gu,' ').trim()===b.replace(/[{}]/g,'').replace(/\s+/gu,' ').trim()||dropsShortName(a,b);if(field==='author')return JSON.stringify(authorNames(a))===JSON.stringify(authorNames(b));if(field==='pages')return normalized(pageRange(a))===normalized(pageRange(b));return normalized(a)===normalized(b)}
export const encodeBibtexLiteral=value=>plainBibtex(value).replace(/\s+/gu,' ').trim().replace(/[\\{}%&#_$^~]/g,char=>({'\\':'\\textbackslash{}','{':'\\{','}':'\\}','%':'\\%','&':'\\&','#':'\\#','_':'\\_','$':'\\$','^':'\\textasciicircum{}','~':'\\textasciitilde{}'}[char]))
function boundedCandidate(value){
  if(typeof value!=='string')return ''
  if(Buffer.byteLength(value)<=16384)return value
  return Buffer.from(value.slice(0,16384)).subarray(0,16380).toString('utf8')
}
// Ported word-boundary rule from citation_audit/bibtex.rs.
export const isPreprintVenue=value=>value.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(word=>['arxiv','preprint','corr','biorxiv','medrxiv'].includes(word))
function edits(text,changes){for(const change of [...changes].sort((a,b)=>b.from-a.from))text=text.slice(0,change.from)+change.insert+text.slice(change.to);return text}
export function proposeMetadata(before,remote,{published=false}={}){
  const unavailable=(reasons,message='Paper identity or source could not be confirmed. Review the candidate manually.')=>({status:'unavailable',before,message,changes:[],candidate:{bibtex:boundedCandidate(remote),truncated:typeof remote!=='string'||Buffer.byteLength(remote)>16384,reasons}})
  let local,other;try{local=parseBibEntry(before);other=parseBibEntry(remote)}catch{return unavailable(['record'])}
  if(local.limited||other.limited)return unavailable(['unparsed-fields'],'Some bibliography fields are incomplete. Refresh or repair them before accepting changes.')
  const reasons=identityConflicts(before,remote)
  if(reasons.length)return unavailable(reasons)
  const replacements=new Map(),changes=[]
  for(const field of MERGED){
    let target=field,incoming=other.fields.get(field)?.value
    if(field==='year'&&!incoming)incoming=other.fields.get('date')?.value?.slice(0,4)
    if(field==='journal'&&!incoming)incoming=other.fields.get('journaltitle')?.value
    if(field==='journal'&&local.fields.has('journaltitle')&&!local.fields.has('journal'))target='journaltitle'
    if(field==='year'&&local.fields.has('date')&&!local.fields.has('year')){target='date';const date=other.fields.get('date')?.value;if(date)incoming=date;else if(incoming&&local.fields.get('date').value.trim().startsWith(incoming.trim()))incoming=local.fields.get('date').value}
    if(!incoming?.trim())continue
    if(field==='doi')incoming=entryDoi(other)||incoming
    if(field==='pages')incoming=pageRange(incoming)
    const previous=local.fields.get(target)?.value||''
    if(field==='doi'&&entryDoi(local)===entryDoi(other)&&local.fields.has('doi'))continue
    if(same(field,previous,incoming))continue
    replacements.set(target,incoming);changes.push({field:target,before:previous,after:incoming})
  }
  const remove = field => {
    const existing=local.fields.get(field)
    if(existing&&!replacements.has(field)){
      replacements.set(field,null);changes.push({field,before:existing.value,after:''})
    }
  }
  if(published||local.kind!==other.kind){
    if(!other.fields.has('journal')&&!other.fields.has('journaltitle')){remove('journal');remove('journaltitle')}
    if(!other.fields.has('booktitle'))remove('booktitle')
  }
  remove('primaryclass')
  const publication=['journal','journaltitle','booktitle'].some(field=>{
    const current=replacements.has(field)?replacements.get(field):local.fields.get(field)?.literal?local.fields.get(field).value:null
    return current&&!isPreprintVenue(current)
  })
  if(publication&&normalized(local.fields.get('pubstate')?.value||'')!=='preprint'&&local.fields.get('howpublished')?.literal&&/arxiv|preprint/i.test(local.fields.get('howpublished').value))remove('howpublished')
  const kind=other.kind==='article'&&other.fields.has('booktitle')&&!other.fields.has('journal')&&!other.fields.has('journaltitle')?'inproceedings':other.kind
  let next=local.raw
  const patches=[]
  for(const [field,value]of replacements){
    const existing=local.fields.get(field)
    if(!existing)continue
    if(value===null){
      patches.push({from:local.bodyOffset+existing.nameFrom,to:local.bodyOffset+existing.to,insert:''})
      if(existing.comma!==null)patches.push({from:local.bodyOffset+existing.comma,to:local.bodyOffset+existing.comma+1,insert:''})
    }else patches.push({from:local.bodyOffset+existing.from,to:local.bodyOffset+existing.to,insert:'{'+encodeBibtexLiteral(value)+'}'})
  }
  if(local.kind!==kind){patches.push({from:local.kindFrom,to:local.kindTo,insert:kind});changes.unshift({field:'ENTRYTYPE',before:local.kind,after:kind})}
  next=edits(next,patches)
  const missing=[...replacements].filter(([field,value])=>value!==null&&!local.fields.has(field))
  if(missing.length){
    let current=parseBibEntry(next),tail=[...current.fields.values()].at(-1),newline=next.includes('\r\n')?'\r\n':'\n'
    if(tail&&tail.comma===null){next=edits(next,[{from:current.bodyOffset+tail.to,to:current.bodyOffset+tail.to,insert:','}]);current=parseBibEntry(next)}
    const prefix=next.slice(0,current.end),lastLine=prefix.lastIndexOf('\n')+1,at=/^[\t ]*$/.test(prefix.slice(lastLine))?lastLine:current.end
    const insert=(at>0&&next[at-1]==='\n'?'':newline)+missing.map(([field,value])=>'  '+field+' = {'+encodeBibtexLiteral(value)+'},').join(newline)+newline
    next=edits(next,[{from:at,to:at,insert}])
  }
  try{const checked=parseBibEntry(next);if(checked.limited||checked.key!==local.key||identityConflicts(local.raw,next).length)return unavailable(['unsafe-proposal'],'A safe replacement could not be constructed. Review the source manually.')}catch{return unavailable(['unsafe-proposal'])}
  if(!changes.length)return{status:'checked',before,message:'No metadata replacement is needed.',changes:[]}
  if(Buffer.byteLength(next)>16384)return unavailable(['size'])
  return{status:'update',before,after:next,message:'Review the metadata differences before accepting a replacement.',changes}
}

// Literal local repairs from pinned proposal.rs; unknown expressions stay untouched.
function protectedTitle(title){
  const words=[];let start=null,depth=0,escaped=false
  for(let at=0;at<title.length;at++){
    const char=title[at]
    if(escaped)escaped=false
    else if(char==='\\')escaped=true
    else if(char==='{')depth++
    else if(char==='}')depth--
    if(depth<0)return null
    if(/\s/u.test(char)&&depth===0){if(start!==null){words.push([start,at]);start=null}}
    else if(start===null)start=at
  }
  if(depth!==0)return null
  if(start!==null)words.push([start,title.length])
  const patches=[]
  for(const[from,to]of words){
    const text=title.slice(from,to),core=text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,'')
    if(!core||/[{}\\$]/.test(text)||!core.split(/[-/]/).some(part=>[...part].slice(1).some(char=>/\p{Lu}/u.test(char))))continue
    const at=from+text.indexOf(core)
    patches.push({from:at,to:at+core.length,insert:'{'+core+'}'})
  }
  return patches.length?edits(title,patches):null
}
function deduplicatedAuthors(field){
  if(!field?.literal||!/^\{|^"/.test(field.raw))return null
  const body=field.value,names=[];let depth=0,start=0
  for(let at=0;at<body.length;at++){
    if(body[at]==='\\'){at++;continue}
    if(body[at]==='{')depth++;else if(body[at]==='}')depth--
    if(depth<0||depth===0&&body[at]==='#')return null
    if(depth===0&&/^and$/i.test(body.slice(at,at+3))&&/\s/.test(body[at-1]||'')&&/\s/.test(body[at+3]||'')){names.push(body.slice(start,at).trim());start=at+3;at+=2}
  }
  if(depth)return null
  names.push(body.slice(start).trim())
  const kept=[],seen=new Set()
  for(const name of names){
    if(!name)return null
    const parts=name.split(',')
    const key=normalized(!/[{}]/.test(name)&&parts.length===2?parts[1].trim()+' '+parts[0].trim():name)
    if(seen.has(key))continue
    seen.add(key)
    const corporate=!/[{},\\]/.test(name)&&name.split(/\s+/u).length>1&&/\s(?:Team|Consortium|Collaboration)$/.test(name)
    kept.push(corporate?'{'+name+'}':name)
  }
  return JSON.stringify(kept)===JSON.stringify(names)?null:kept.join(' and ')
}
export function cleanupBibliography(before){
  const unavailable=()=>({status:'unavailable',before,message:'Local cleanup requires one complete, parsed bibliography entry.',changes:[]})
  let local;try{local=parseBibEntry(before)}catch{return unavailable()}
  if(local.limited)return unavailable()
  const patches=[],changes=[]
  const replace=(name,value)=>{
    const field=local.fields.get(name)
    patches.push({from:local.bodyOffset+field.from,to:local.bodyOffset+field.to,insert:'{'+value+'}'})
    changes.push({field:name,before:field.value,after:value})
  }
  const title=local.fields.get('title')
  if(title?.literal&&(title.raw==='{'+title.value+'}'||title.raw==='"'+title.value+'"')){
    const protectedValue=protectedTitle(title.value)
    if(protectedValue!==null)replace('title',protectedValue)
  }
  const authors=deduplicatedAuthors(local.fields.get('author'))
  if(authors!==null)replace('author',authors)
  const venue=local.fields.get('journal')||local.fields.get('journaltitle')||local.fields.get('booktitle')
  const annual=venue?.literal&&['tmlr','transactions on machine learning research','transactions on machine learning research (tmlr)','iclr','international conference on learning representations','international conference on learning representations (iclr)'].includes(normalized(venue.value))
  const year=local.fields.get('year'),volume=local.fields.get('volume')
  if(annual&&year?.literal&&volume?.literal&&/^\d{4}$/.test(year.value)&&volume.value===year.value){
    patches.push({from:local.bodyOffset+volume.nameFrom,to:local.bodyOffset+volume.to,insert:''})
    if(volume.comma!==null)patches.push({from:local.bodyOffset+volume.comma,to:local.bodyOffset+volume.comma+1,insert:''})
    changes.push({field:'volume',before:volume.value,after:''})
  }
  if(!changes.length)return{status:'checked',before,message:'No local cleanup is needed.',changes:[]}
  const after=edits(local.raw,patches)
  try{const entry=parseBibEntry(after);if(entry.limited||entry.key!==local.key)return unavailable()}catch{return unavailable()}
  return{status:'update',before,after,message:'Review these local bibliography repairs. No external metadata is used.',changes}
}
