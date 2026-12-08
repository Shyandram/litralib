// SPDX-License-Identifier: Apache-2.0
// Port of pinned inline.rs names_agree/person/differences/venue_matches.
import {parseBibEntry} from './bibtex.mjs'
import {decodeAccents,plainBibtex,normalizedTitle,dropsShortName,identityConflicts} from './identity.mjs'
const collapse=value=>value.replace(/\s+/gu,' ').trim()
const sameTitle=(a,b)=>normalizedTitle(a)===normalizedTitle(b)||dropsShortName(a,b)||dropsShortName(b,a)
const preprint=value=>value.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(word=>['arxiv','preprint','corr','biorxiv','medrxiv'].includes(word))
function person(name){
  const decoded=plainBibtex(name)
  if(decoded.includes('\\'))return null
  const folded=decodeAccents(decoded.replace(/[{}]/g,'')).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  let family,given
  if(folded.includes(',')){const at=folded.indexOf(',');family=folded.slice(0,at).trim();given=folded.slice(at+1).trim()}
  else{const words=folded.trim().split(/\s+/u);family=words.pop()||'';given=words.join(' ')}
  family=family.replace(/[^\p{L}\p{N}]/gu,'');const initial=[...given].find(char=>/[\p{L}\p{N}]/u.test(char))
  return family&&initial?family+'\0'+initial:null
}
function people(authors){return collapse(authors.replace(/[{}]/g,'')).split(' and ').map(value=>value.trim()).filter(value=>value&&value!=='others').map(person)}
function namesAgree(reference,authors){
  const listed=reference.authors.map(person),remote=people(authors)
  return listed.length>0&&listed.length<=remote.length&&(reference.truncated||listed.length===remote.length)&&listed.every((name,index)=>name!==null&&name===remote[index])
}
function expandedAuthors(before,record){
  const local=parseBibEntry(before),remote=parseBibEntry(record),field=local.fields.get('author'),author=remote.fields.get('author')
  if(!field||!author?.literal)return before
  const from=local.bodyOffset+field.from,to=local.bodyOffset+field.to
  return before.slice(0,from)+author.raw+before.slice(to)
}
export function inlineIdentityConflicts(reference,record){
  try{
    const remote=parseBibEntry(record);if(remote.limited||!remote.fields.get('title')?.literal||!remote.fields.get('author')?.literal)return['record']
    const value=name=>remote.fields.get(name)?.value||'',title=sameTitle(reference.title,value('title')),authors=namesAgree(reference,value('author'))
    const reasons=identityConflicts(expandedAuthors(reference.bibtex,record),record).filter(name=>name!=='title'&&name!=='author')
    if(!title)reasons.push('title');if(!authors)reasons.push('author')
    return [...new Set(reasons)]
  }catch{return['record']}
}
export function inlineVenueMatches(label,venue){
  const words=text=>text.replace(/[{}]/g,'').replace(/\\&/g,'&').toLowerCase().split(/[\s(),:;/]+/u).map(word=>word.replace(/^\.+|\.+$/g,'')).filter(word=>word&&!['-','--','–'].includes(word))
  const a=words(label),b=words(venue)
  if(!a.length)return preprint(venue)
  if(preprint(label)!==preprint(venue))return false
  if(preprint(label))return true
  if(b.some(word=>word.startsWith('workshop'))&&!a.some(word=>word.startsWith('workshop')))return false
  for(let at=0;at+a.length<=b.length;at++)if(a.every((word,index)=>word===b[at+index]))return true
  if(['neurips','nips'].includes(a.join(' ')))return venue.toLowerCase().includes('neural information processing systems')
  const initials=b.filter(word=>!['of','on','in','and','the','for','&','at'].includes(word)&&!/^\d/.test(word)).map(word=>[...word][0]).join('')
  return a.length===1&&a[0].length>=3&&initials.endsWith(a[0])
}
export function inlineProposal(reference,record){
  const reasons=inlineIdentityConflicts(reference,record),truncated=Buffer.byteLength(record)>16384,preview=truncated?Buffer.from(record).subarray(0,16380).toString('utf8'):record
  if(truncated)reasons.push('record_too_large')
  if(reasons.length)return{status:'unavailable',before:reference.bibtex,readOnly:true,message:'This record does not match the inline title, listed authors or identifiers. Review the candidate manually.',changes:[],candidate:{bibtex:preview,truncated,reasons}}
  const values=parseBibEntry(record).fields,value=name=>values.get(name)?.value||'',changes=[]
  const differ=(field,before,after)=>changes.push({field,before,after})
  const title=value('title').replace(/[{}]/g,'')
  if(title&&!sameTitle(reference.title,title))differ('title',reference.title,title)
  if(value('author')&&!namesAgree(reference,value('author')))differ('author',reference.authors.join(', ')+(reference.truncated?', et al.':''),collapse(value('author')))
  if(value('year')&&reference.year&&value('year')!==reference.year)differ('year',reference.year,value('year'))
  const venue=['journal','journaltitle','booktitle','howpublished'].map(value).find(Boolean)||''
  if(venue&&!inlineVenueMatches(reference.venue,venue))differ('venue',reference.venue,venue.replace(/[{}]/g,''))
  return{status:changes.length?'update':'checked',before:reference.bibtex,readOnly:true,message:changes.length?'Crossref metadata differs from the inline reference. Edit the prose manually.':'The inline reference agrees with this Crossref record. Other providers have not been checked.',changes,reference:record}
}
