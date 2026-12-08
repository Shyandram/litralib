// SPDX-License-Identifier: Apache-2.0
// Port of pinned Lattice papers/citation.rs official-record identity/rendering rules.
// Uses bounded official Atom metadata instead of desktop HTML; publication hints stay separate.
import {AuditProviderError} from './errors.mjs'
import {parseArxivId} from './arxiv-identity.mjs'
import {encodeBibtexLiteral} from './proposal.mjs'
import {normalizeDoi} from './lattice/health.mjs'
const ATOM='http://www.w3.org/2005/Atom',ARXIV='http://arxiv.org/schemas/atom'
const malformed=()=>new AuditProviderError('malformed')
function namespace(node,name,uri=ATOM){if(!node||typeof node!=='object'||Array.isArray(node)||node.$ns?.local!==name||node.$ns?.uri!==uri)throw malformed();return node}
function one(node,name,{uri=ATOM,optional=false}={}){
  const values=node[name]
  if(values===undefined&&optional)return null
  if(!Array.isArray(values)||values.length!==1)throw malformed()
  return namespace(values[0],name,uri)
}
function text(node,max){
  if(!node||Object.keys(node).some(key=>!['_','$','$ns'].includes(key))||typeof node._!=='string'||node._.length>max)throw malformed()
  const value=node._.replace(/\s+/gu,' ').trim()
  if(!value||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw malformed()
  return value
}
export async function parseArxivRecord(xml,requested,{Parser}={}){
  const identity=parseArxivId(requested)
  if(!identity)throw new AuditProviderError('invalid_identity')
  if(typeof xml!=='string'||Buffer.byteLength(xml)>512*1024)throw new AuditProviderError('too_large')
  if(typeof Parser!=='function'||/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml))throw malformed()
  try{
    const parser=new Parser({xmlns:true,strict:true,explicitArray:true,explicitCharkey:true,tagNameProcessors:[name=>name.replace(/^.*:/,'')]})
    let depth=0,nodes=0
    const opening=parser.saxParser.onopentag,closing=parser.saxParser.onclosetag
    parser.saxParser.onopentag=function(node){if(++depth>32||++nodes>10000)throw malformed();return opening.call(this,node)}
    parser.saxParser.onclosetag=function(node){const result=closing.call(this,node);depth--;return result}
    const document=await parser.parseStringPromise(xml),feed=namespace(document?.feed,'feed')
    if(Object.keys(document).length!==1)throw malformed()
    if(feed.entry===undefined)return null
    if(!Array.isArray(feed.entry)||feed.entry.length!==1)throw malformed()
    const entry=namespace(feed.entry[0],'entry'),id=parseArxivId(text(one(entry,'id'),512))
    if(!id||id.base!==identity.base||identity.version&&id.version!==identity.version)throw malformed()
    const title=text(one(entry,'title'),2048),published=text(one(entry,'published'),64)
    if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(published)||!Number.isFinite(Date.parse(published))||new Date(published).toISOString().slice(0,10)!==published.slice(0,10))throw malformed()
    if(!Array.isArray(entry.author)||!entry.author.length||entry.author.length>256)throw malformed()
    const authors=entry.author.map(author=>text(one(namespace(author,'author'),'name'),512))
    const doiNode=one(entry,'doi',{uri:ARXIV,optional:true}),journalNode=one(entry,'journal_ref',{uri:ARXIV,optional:true})
    let publicationDoi=doiNode?normalizeDoi(text(doiNode,512)):null
    if(doiNode&&!publicationDoi)throw malformed()
    if(publicationDoi?.startsWith('10.48550/'))publicationDoi=null
    const fields=new Map([['title',encodeBibtexLiteral(title)],['author',authors.map(encodeBibtexLiteral).join(' and ')],['year',published.slice(0,4)],['url','https://arxiv.org/abs/'+id.id],['eprint',id.base],['archiveprefix','arXiv'],['howpublished','arXiv preprint arXiv:'+id.base]])
    const category=one(entry,'primary_category',{uri:ARXIV,optional:true})
    if(category){const term=category.$?.term?.value;if(typeof term!=='string'||!/^[-A-Za-z0-9.]{1,64}$/.test(term))throw malformed();fields.set('primaryclass',term)}
    const bibtex='@misc{arxivRecord,\n'+[...fields].map(([key,value])=>'  '+key+' = {'+value+'},').join('\n')+'\n}'
    if(Buffer.byteLength(bibtex)>16384)throw new AuditProviderError('too_large')
    return{arxivId:id.id,bibtex,publicationDoi,journalReference:journalNode?text(journalNode,2048):null}
  }catch(error){if(error instanceof AuditProviderError)throw error;throw malformed()}
}
