// SPDX-License-Identifier: AGPL-3.0-only
// Crossref JSON -> one literal, bounded BibTeX record. No remote URL or markup is used.
import { AuditProviderError } from './errors.mjs'
import { normalizeDoi } from './lattice/health.mjs'
import { encodeBibtexLiteral } from './proposal.mjs'
const TYPES=new Map(Object.entries({
  'journal-article':'article','proceedings-article':'inproceedings',
  'book-chapter':'incollection','book-section':'incollection',
  book:'book',monograph:'book','edited-book':'book',
  report:'techreport',dissertation:'phdthesis','posted-content':'misc',
}))
const entities=new Map(Object.entries({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}))
function text(value,max=2048){
  if(typeof value!=='string'||value.length>max)throw new AuditProviderError('malformed')
  // Crossref titles can contain JATS/HTML inline formatting. Keep text only.
  const plain=value.replace(/<\/?(?:i|b|em|strong|sub|sup|span|jats:[a-z-]+)(?:\s[^<>]*)?>/gi,'')
  if(/<\/?[a-z][^>]*>/i.test(plain))throw new AuditProviderError('malformed')
  return plain.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(all,code)=>{
    if(code[0]!=='#')return entities.get(code.toLowerCase())??all
    const point=code[1]?.toLowerCase()==='x'?parseInt(code.slice(2),16):Number(code.slice(1))
    return point>=32&&point<=0x10ffff&&!(point>=0xd800&&point<=0xdfff)?String.fromCodePoint(point):all
  }).replace(/\s+/gu,' ').trim()
}
function first(value,max){
  if(value===undefined)return ''
  if(!Array.isArray(value)||value.some(item=>typeof item!=='string'))throw new AuditProviderError('malformed')
  return value[0]===undefined?'':text(value[0],max)
}
function yearOf(item){
  for(const name of ['published-print','published-online','published','issued']){
    const year=item[name]?.['date-parts']?.[0]?.[0]
    if(Number.isSafeInteger(year)&&year>=1000&&year<=9999)return String(year)
  }
  return ''
}
export function crossrefRecord(item){
  if(!item||typeof item!=='object'||Array.isArray(item))throw new AuditProviderError('malformed')
  const doi=normalizeDoi(item.DOI),kind=TYPES.get(item.type)
  if(!doi||!kind)throw new AuditProviderError('malformed')
  let title=first(item.title),subtitle=first(item.subtitle)
  if(!title)throw new AuditProviderError('malformed')
  if(subtitle&&!title.endsWith(subtitle))title=title.replace(/:\s*$/,'')+': '+subtitle
  if(title.length>2048)throw new AuditProviderError('malformed')
  const fields=new Map([['title',encodeBibtexLiteral(title)]])
  if(item.author!==undefined){
    if(!Array.isArray(item.author)||item.author.length>256)throw new AuditProviderError('malformed')
    const authors=item.author.map(author=>{
      if(!author||typeof author!=='object'||Array.isArray(author))throw new AuditProviderError('malformed')
      if(author.name&&!author.given&&!author.family)return'{'+encodeBibtexLiteral(text(author.name,512))+'}'
      const family=text(author.family||'',512),given=text(author.given||'',512)
      if(!family&&!given)throw new AuditProviderError('malformed')
      return encodeBibtexLiteral(family&&given?family+', '+given:family||given)
    })
    if(authors.length)fields.set('author',authors.join(' and '))
  }
  const year=yearOf(item),venue=first(item['container-title'])
  if(year)fields.set('year',year)
  if(venue&&kind==='article')fields.set('journal',encodeBibtexLiteral(venue))
  if(venue&&['inproceedings','incollection'].includes(kind))fields.set('booktitle',encodeBibtexLiteral(venue))
  for(const [field,key]of [['publisher','publisher'],['volume','volume'],['number','issue'],['pages','page']]){
    if(item[key]!==undefined){const value=text(item[key],field==='publisher'?2048:256);if(value)fields.set(field,encodeBibtexLiteral(value))}
  }
  fields.set('doi',encodeBibtexLiteral(doi))
  // Dot segments never become navigation; URL percent signs must remain literal BibTeX.
  const path=doi.split('/').some(part=>part==='.'||part==='..')?encodeURIComponent(doi):doi.split('/').map(encodeURIComponent).join('/')
  fields.set('url',encodeBibtexLiteral('https://doi.org/'+path))
  const bibtex='@'+kind+'{crossrefRecord,\n'+[...fields].map(([key,value])=>'  '+key+' = {'+value+'},').join('\n')+'\n}'
  if(Buffer.byteLength(bibtex)>16384)throw new AuditProviderError('too_large')
  return{bibtex,doi,kind,published:item.type!=='posted-content'}
}
