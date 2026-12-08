// SPDX-License-Identifier: Apache-2.0
// Port of pinned citation_audit/inline.rs read_item/segments/author_list/plain.
// Native offsets use the shared inert-source scan rather than desktop filesystem reads.
import {sourceVisibility} from '../../source-visibility.ts'
import {indexedGroupEnd} from '../../source-group-boundaries.ts'
import {lineCounter} from '../context/latex-text.ts'
import {decodeAccents,plainBibtex} from './author-names.ts'
export type InlineReference = {offset:number;line:number;key:string;text:string;raw:string;title:string;authors:string[];truncated:boolean;venue:string;year:string;doi?:string;arxiv?:string;bibtex:string}
const collapse=(value:string)=>value.replace(/\s+/gu,' ').trim()
const sentence=(value:string)=>value.trim().replace(/\.+$/,'').trim().replace(/^``/,'').replace(/''$/,'').replace(/^"+|"+$/g,'').trim()
function withoutComments(source:string){
  return source.split('\n').map(line=>{
    let escaped=false
    for(let at=0;at<line.length;at++){const char=line[at];if(char==='%'&&!escaped)return line.slice(0,at);escaped=char==='\\'&&!escaped}
    return line
  }).join('\n')
}
const plain=(value:string)=>collapse(decodeAccents(value).replace(/\{\}/g,'').replace(/\\&/g,'&').replace(/\\%/g,'%').replace(/~/g,' ').replace(/\\(?:[A-Za-z]+\*?|[^A-Za-z\s])/g,'').replace(/[{}]/g,'')).normalize('NFC')
function segments(body:string){
  if(body.includes('\\newblock'))return body.split('\\newblock').map(value=>value.trim()).filter(Boolean)
  const lines=['']
  for(const line of body.match(/[^\n]*\n|[^\n]+$/g)||[]){lines[lines.length-1]+=line;if(line.trimEnd().endsWith('.'))lines.push('')}
  const grouped=lines.filter(value=>value.trim())
  if(grouped.length>=3)return grouped
  const text=collapse(body),parts:string[]=[];let start=0
  for(let at=text.indexOf('. ');at>=0;at=text.indexOf('. ',at+2)){
    const prefix=text.slice(0,at),last=Math.max(prefix.lastIndexOf(' '),prefix.lastIndexOf(','),prefix.lastIndexOf('-')),word=text.slice(last+1,at)
    const initial=[...word].length===1&&/^\p{Lu}$/u.test(word)
    if(!initial&&at>=start){parts.push(text.slice(start,at+1).trim());start=at+2}
  }
  parts.push(text.slice(start).trim());return parts.filter(Boolean)
}
function authorList(value:string){
  let text=sentence(plain(value)),truncated=false
  for(const marker of ['et al.','et al','and others','others'])if(text.endsWith(marker)){truncated=true;text=text.slice(0,-marker.length).trimEnd().replace(/,+$/,'').trimEnd();break}
  const parts=text.split(' and ').map(value=>value.trim())
  const authors=parts.length>1&&parts.every(value=>(value.match(/,/g)||[]).length===1)?parts:text.split(',').flatMap(value=>value.split(' and ')).map(value=>value.trim().replace(/^and /,'').trim()).filter(Boolean)
  return{authors,truncated}
}
function detailsVenue(details:string){
  const emphasized=/\\(?:emph|textit|textsl)\s*\{([^}]*)\}/.exec(details)
  if(emphasized)return sentence(plain(emphasized[1]))
  return sentence(plain(details).replace(/^In /,'').split(',')[0].replace(/\b(?:19|20)\d{2}\b/g,'').trim())
}
const literal=(value:string)=>value.replace(/[\\{}%&#_$^~]/g,char=>({'\\':'\\textbackslash{}','{':'\\{','}':'\\}','%':'\\%','&':'\\&','#':'\\#','_':'\\_','$':'\\$','^':'\\textasciicircum{}','~':'\\textasciitilde{}'}[char]!))
function readItem(source:string,visible:string,from:number,headerEnd:number,end:number,line:number):InlineReference|null{
  let at=headerEnd
  while(/\s/.test(visible[at]||'')&&at<end)at++
  if(visible[at]==='['){const next=indexedGroupEnd(visible,at,'[',']');if(!next||next>end)return null;at=next;while(at<end&&/\s/.test(visible[at]))at++}
  const keyEnd=indexedGroupEnd(visible,at)
  if(!keyEnd||keyEnd>end)return null
  const key=visible.slice(at+1,keyEnd-1).trim()
  if(!key||key.length>256||/[\s{},\\]/.test(key))return null
  const raw=source.slice(from,end).trimEnd(),body=withoutComments(source.slice(keyEnd,end)).trim()
  const urlPattern=/\\(?:url|href)\s*\{([^}]*)\}/g
  const urls=[...body.matchAll(urlPattern)].map(found=>found[1].trim())
  const withoutUrls=body.replace(urlPattern,'')
  urls.push(...[...withoutUrls.matchAll(/https?:\/\/[^\s}{,]+/g)].map(found=>found[0]))
  const publishedDoi=(value:string)=>{const doi=plainBibtex(value).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').replace(/[.,;]+$/,'').toLowerCase();return /^10\.\d{4,9}\/[^\s{}\\]+$/.test(doi)&&!doi.startsWith('10.48550/')?doi:undefined}
  const doi=urls.map(publishedDoi).find(Boolean)||publishedDoi(/\bdoi\s*:\s*(10\.\d{4,9}\/[^\s,;}]+)/i.exec(body)?.[1]||'')
  const arxiv=/(?:arxiv[.:\s]+|arxiv\.org\/(?:abs|pdf|html)\/)((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?)/i.exec(urls.join(' ')+' '+plain(body))?.[1]
  const parts=segments(withoutUrls),{authors,truncated}=authorList(parts[0]||''),title=sentence(plain(parts[1]||'')),details=parts.slice(2).join(' '),venue=detailsVenue(details)
  const years=[...details.replace(/\d{4}\.\d{4,5}(?:v\d+)?/g,'').matchAll(/\b(?:19|20)\d{2}\b/g)],year=years.at(-1)?.[0]||''
  const values=new Map<string,string>(),add=(name:string,value:string|undefined)=>{if(value)values.set(name,value)}
  add('author',authors.join(' and ')+(truncated&&authors.length?' and others':''));add('title',title);add('year',year);add('url',urls[0]);add('doi',doi)
  if(arxiv){add('eprint',arxiv);add('archiveprefix','arXiv')}
  const preprint=venue.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(word=>['arxiv','preprint','corr','biorxiv','medrxiv'].includes(word))
  const kind=!venue||preprint?'misc':/journal|transactions/i.test(venue)?'article':'inproceedings'
  add(kind==='misc'?'howpublished':kind==='article'?'journal':'booktitle',venue)
  const bibtex='@'+kind+'{'+key+',\n'+[...values].sort(([a],[b])=>a.localeCompare(b)).map(([name,value])=>'  '+name+' = {'+literal(value)+'},').join('\n')+'\n}'
  return{offset:from,line,key,text:collapse(body),raw,title,authors,truncated,venue,year,...(doi?{doi}:{}),...(arxiv?{arxiv}:{}),bibtex}
}
export function inlineReferences(source:string,limit=10000){
  const references:InlineReference[]=[],limited:string[]=[],note=(value:string)=>{if(limited.length<8&&!limited.includes(value))limited.push(value)}
  const visibility=sourceVisibility(source),visible=visibility.visible,lineAt=lineCounter(source)
  if(visibility.limited)note('Some inline source groups are incomplete or unsupported.')
  let list=false,item:{from:number;headerEnd:number}|null=null
  function finish(end:number){
    if(!item)return
    if(end-item.from>16384){note('Inline reference exceeds the 16 KiB review limit.');item=null;return}
    const reference=readItem(source,visible,item.from,item.headerEnd,end,lineAt(item.from))
    if(reference)references.push(reference);else note('Some inline bibliography keys or optional labels could not be read.')
    item=null
  }
  for(let at=0;at<visible.length;){
    if(references.length>=limit){note('Inline references exceed the remaining source definition limit.');break}
    const char=visible[at]
    if(char==='{'){const end=indexedGroupEnd(visible,at);if(end){at=end;continue};note('An inline source group is unfinished.');break}
    if(char!=='\\'){at++;continue}
    const command=/^\\([A-Za-z@]+|.)/.exec(visible.slice(at,at+128))
    if(!command){at++;continue}
    const from=at;at+=command[0].length
    if(command[1]==='begin'||command[1]==='end'){
      while(at<visible.length&&/\s/.test(visible[at]))at++
      const end=indexedGroupEnd(visible,at)
      if(!end)continue
      const environment=visible.slice(at+1,end-1);at=end
      if(environment!=='thebibliography')continue
      if(command[1]==='begin'){
        if(list){finish(from);note('Nested inline bibliography lists are unsupported.')}
        list=true
      }else{if(list)finish(from);list=false}
    }else if(command[1]==='bibitem'&&list){
      finish(from);item={from,headerEnd:at}
      let next=at;while(next<visible.length&&/\s/.test(visible[next]))next++
      if(visible[next]==='['){const end=indexedGroupEnd(visible,next,'[',']');if(end){next=end;while(next<visible.length&&/\s/.test(visible[next]))next++}}
      const end=indexedGroupEnd(visible,next);if(end)at=end
    }
  }
  if(list){finish(visible.length);note('An inline bibliography list has no closing environment.')}
  return{references:references.slice(0,limit),limited}
}
