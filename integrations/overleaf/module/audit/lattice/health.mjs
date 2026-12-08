// SPDX-License-Identifier: Apache-2.0
// Port of pinned Lattice citation_health.rs notice selection/cache semantics.
// Network, persistence and display-link adaptations are recorded in upstream.json.
const TTL_MS=24*60*60*1000
const KINDS=new Map(Object.entries({retraction:'retracted',partial_retraction:'retracted',withdrawal:'retracted',removal:'retracted',expression_of_concern:'expressionOfConcern',correction:'corrected',corrigendum:'corrected',erratum:'corrected',addendum:'corrected',clarification:'corrected',new_version:'replaced',new_edition:'replaced',replacement:'replaced',reinstatement:'replaced'}))
const severity=kind=>({retracted:4,expressionOfConcern:3,corrected:2,replaced:2}[kind]||1)
const asciiLower=value=>value.replace(/[A-Z]/g,char=>char.toLowerCase())
export function normalizeDoi(value){
  if(typeof value!=='string')return null
  const doi=asciiLower(value.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').replace(/^doi:\s*/i,''))
  return doi.length<=512&&/^10\.\d{4,9}\/\S+$/.test(doi)?doi:null
}
const text=(value,limit)=>typeof value==='string'?value.slice(0,limit):undefined
function dateOf(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value))return undefined
  const date=value.slice(0,10),parsed=Date.parse(date)
  return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===date?date:undefined
}
const base=(kind,now)=>({kind,source:'crossref',checkedAt:new Date(now).toISOString(),stale:false,limited:false})
export function parseCitationHealth(payload,identity,now=Date.now()){
  const doi=normalizeDoi(identity)
  if(!doi)throw Error('Invalid DOI.')
  const items=payload?.message?.items
  if(!Array.isArray(items)||items.some(item=>!item||typeof item!=='object'||Array.isArray(item)))throw Error('Citation notice metadata is unavailable.')
  let selected=null,limited=items.length>20||(Number.isFinite(payload.message['total-results'])&&payload.message['total-results']>items.length)
  for(const item of items.slice(0,20)){
    if(item['update-to']!==undefined&&!Array.isArray(item['update-to']))throw Error('Citation notice metadata is unavailable.')
    const updates=item['update-to']||[]
    if(updates.length>200)limited=true
    for(const update of updates.slice(0,200)){
      if(!update||typeof update!=='object'||Array.isArray(update))throw Error('Citation notice metadata is unavailable.')
      if(normalizeDoi(update.DOI)!==doi)continue
      const updateType=text(update.type,64)||'unknown',kind=KINDS.get(asciiLower(updateType))||'unknown'
      const noticeDoi=normalizeDoi(item.DOI),link=noticeDoi&&!noticeDoi.split('/').some(part=>part==='.'||part==='..')?'https://doi.org/'+noticeDoi.split('/').map(encodeURIComponent).join('/'):undefined
      const health={...base(kind,now),updateType,source:text(update.source,128)||'crossref',date:dateOf(update.updated?.['date-time']),link}
      if(!selected||severity(kind)>severity(selected.kind)||(severity(kind)===severity(selected.kind)&&(health.date||'')>=(selected.date||'')))selected=health
    }
  }
  return {...(selected||base('unknown',now)),limited}
}
export function cachedCitationHealth(health,now=Date.now()){
  if(!health)return null
  const checked=Date.parse(health.checkedAt)
  return {...health,stale:Boolean(health.stale)||!Number.isFinite(checked)||Math.max(0,now-checked)>=TTL_MS}
}
export function retainCitationHealth(previous,fresh,now=Date.now()){
  if(fresh)return fresh
  return previous?{...previous,stale:true}:base('unavailable',now)
}
