// SPDX-License-Identifier: AGPL-3.0-only
// Native host adapter for pinned Lattice check/identity/proposal/health rules.
// Callers authorize the project and explicit metadata sharing before invoking check.
import {inlineIdentityConflicts,inlineProposal} from './inline-comparison.mjs'
import {deadline,abortable} from './async.mjs'
import {AuditProviderError} from './errors.mjs'
import {crossrefRecord} from './crossref-record.mjs'
import {parseArxivId,arxivReference} from './arxiv-identity.mjs'
import {parseBibEntry,proposeMetadata,cleanupBibliography} from './proposal.mjs'
import {identityConflicts,entryDoi,plainBibtex} from './identity.mjs'
import {parseCitationHealth,retainCitationHealth,normalizeDoi} from './lattice/health.mjs'
const LIMITATIONS=Object.freeze(['arxiv-title-search','publisher-proceedings-refinement','Semantic-Scholar','DBLP','OpenAlex'])
const outcome=error=>error instanceof AuditProviderError?error.code:'unavailable'
export function createAuditEngine({crossref,arxiv,entryMs=45000,now=Date.now}={}){
  if(!crossref||!['work','search','notices'].every(name=>typeof crossref[name]==='function'))throw Error('A bounded Crossref client is required')
  if(arxiv&&typeof arxiv.record!=='function')throw Error('A bounded official arXiv client is required')
  if(!Number.isInteger(entryMs)||entryMs<1||entryMs>45000)throw Error('Invalid audit entry deadline')
  async function check(before,{signal:parent,previousHealth,inline}={}){
    const budget=deadline(parent,entryMs),signal=budget.signal,sources=[]
    const coverage={providers:[],limitations:[...LIMITATIONS]},checkedAt=new Date(now()).toISOString()
    const result=(status,message,extra={})=>({status,before,message,changes:[],sources,coverage,checkedAt,...(inline?{readOnly:true}:{}),...extra})
    const stopped=error=>{
      if(parent?.aborted)throw new DOMException('Reference lookup canceled.','AbortError')
      return signal.aborted?'timeout':outcome(error)
    }
    try{
      signal.throwIfAborted()
      let local;try{local=parseBibEntry(before)}catch{return result('unavailable','One complete bibliography entry is required.',{reason:'invalid_identity'})}
      if(local.limited)return result('unavailable','Some source fields could not be parsed.',{reason:'unparsed-fields'})
      const field=name=>local.fields.get(name)?.value||'',doi=entryDoi(local)
      let reference,referenceError
      try{reference=arxivReference(local)}catch(error){referenceError=error}
      const preprint=Boolean(reference||referenceError||doi?.startsWith('10.48550/')||field('archiveprefix').toLowerCase().trim()==='arxiv')
      if(preprint&&local.fields.get('pubstate')?.literal&&field('pubstate').toLowerCase().trim()==='preprint')return result('skipped','Kept as a preprint because pubstate is explicitly preprint.',{reason:'explicit_preprint'})
      if(inline&&(!inline.title||!inline.authors?.length))return result('skipped','The inline prose could not be read as title and authors. Review its source.',{reason:'missing_identity'})
      if(inline)coverage.limitations.push('inline-author-initials','inline-prose-not-rewritten')
      const repair=inline?{}:cleanupBibliography(before),repairResult=repair.after?{localRepair:repair}:{}
      let candidates,official,lookupDoi=doi&&!preprint?doi:null,provider=preprint?'arxiv':'crossref'
      try{
        if(reference||preprint){
          provider='arxiv';coverage.providers.push('arxiv')
          if(referenceError)throw referenceError
          if(!reference)throw new AuditProviderError('invalid_identity')
          if(!arxiv||arxiv.configured!==true){coverage.limitations.push('arxiv-not-configured');throw new AuditProviderError('not_configured')}
          official=await abortable(arxiv.record(reference.id,{signal}),signal)
          if(!official){sources.push({source:'arxiv',purpose:'metadata',outcome:'no_match'});return result('unavailable','No official arXiv record was returned. The publication check is incomplete.',{reason:'arxiv_no_match',...repairResult})}
          const returned=parseArxivId(official.arxivId)
          if(!returned||returned.base!==reference.base||reference.version&&returned.version!==reference.version||typeof official.bibtex!=='string'||Buffer.byteLength(official.bibtex)>16384)throw new AuditProviderError('malformed')
          const officialConflicts=(inline?inlineIdentityConflicts(inline,official.bibtex):identityConflicts(before,official.bibtex)).filter(name=>name!=='doi')
          const localPublicationDoi=doi&&!doi.startsWith('10.48550/')?doi:null
          if(localPublicationDoi&&official.publicationDoi&&localPublicationDoi!==official.publicationDoi)officialConflicts.push('doi')
          if(officialConflicts.length){
            sources.push({source:'arxiv',purpose:'metadata',outcome:'candidate'})
            return result('unavailable','The official arXiv identity or publication DOI conflicts with this reference. Review it manually.',{reason:'arxiv_identity_conflict',candidate:{bibtex:official.bibtex,truncated:false,reasons:[...new Set(officialConflicts)]},...repairResult})
          }
          sources.push({source:'arxiv',purpose:'metadata',outcome:'matched'})
          lookupDoi=official.publicationDoi||localPublicationDoi
          if(official.journalReference)coverage.limitations.push('arxiv-journal-reference-author-supplied')
        }
        provider='crossref';coverage.providers.push('crossref')
        if(lookupDoi){
          const payload=await abortable(crossref.work(lookupDoi,{signal}),signal)
          candidates=payload===null?[]:[crossrefRecord(payload?.message)]
        }else{
          const basis=official?parseBibEntry(official.bibtex):local,value=name=>basis.fields.get(name)?.value||''
          const title=plainBibtex(value('title')).replace(/[{}]/g,'').trim(),authors=plainBibtex(value('author')).trim()
          if(!basis.fields.get('title')?.literal||!basis.fields.get('author')?.literal||title.length<3||title.length>512||authors.length>512||/\\/.test(title+authors))return result('skipped','A literal title and bounded authors are required for this lookup.',{reason:'missing_identity',...repairResult})
          const payload=await abortable(crossref.search({title,authors},{signal}),signal),items=payload?.message?.items
          if(!Array.isArray(items)||items.length>5)throw new AuditProviderError('malformed')
          candidates=[]
          for(const item of items){try{candidates.push(crossrefRecord(item))}catch{coverage.limitations.push('unsupported-search-record')}}
          if(payload.message['total-results']>items.length)coverage.limitations.push('search-first-five')
          if(items.length&&!candidates.length)throw new AuditProviderError('malformed')
        }
      }catch(error){
        const code=stopped(error);sources.push({source:provider,purpose:'metadata',outcome:code})
        return result('unavailable','Metadata check is incomplete. Retry or review the source manually.',{reason:code,...repairResult})
      }
      if(!candidates.length){sources.push({source:'crossref',purpose:'metadata',outcome:'no_match'});return result('checked','No matching Crossref record was found. Other publication providers have not been checked.',{reason:'no_match',...repairResult})}
      const conflicts=record=>[...new Set([
        ...(inline?inlineIdentityConflicts(inline,record.bibtex):identityConflicts(before,record.bibtex)),
        ...(official?identityConflicts(official.bibtex,record.bibtex):[]),
        ...(lookupDoi&&record.doi!==lookupDoi?['doi']:[]),
      ])]
      const matching=[...new Map(candidates.filter(record=>!conflicts(record).length).map(record=>[record.doi,record])).values()]
      if(matching.length>1){sources.push({source:'crossref',purpose:'metadata',outcome:'candidate'});return result('unavailable','Multiple records match this title and authors. Review them manually.',{reason:'ambiguous_match',...repairResult})}
      const selected=matching[0]||candidates[0]
      if(!matching.length){
        sources.push({source:'crossref',purpose:'metadata',outcome:'candidate'})
        return result('unavailable','The publication record does not match the reference identity. Review the candidate manually.',{reason:'identity_conflict',candidate:{bibtex:selected.bibtex,truncated:false,reasons:conflicts(selected)},...repairResult})
      }
      if(preprint&&!selected.published){sources.push({source:'crossref',purpose:'metadata',outcome:'no_published_match'});return result('checked','No matching published version was found in this Crossref check.',{reason:'no_published_match',...repairResult})}
      const proposal=inline?inlineProposal(inline,selected.bibtex):proposeMetadata(before,selected.bibtex,{published:Boolean(preprint&&selected.published)})
      sources.push({source:'crossref',purpose:'metadata',outcome:'selected'})
      let health,healthFailure
      try{
        const payload=await abortable(crossref.notices(selected.doi,{signal}),signal)
        health={...parseCitationHealth(payload,selected.doi,now()),doi:selected.doi}
        sources.push({source:'crossref',purpose:'notices',outcome:'checked'})
      }catch(error){
        healthFailure=stopped(error);health={...retainCitationHealth(normalizeDoi(previousHealth?.doi)===selected.doi?previousHealth:null,null,now()),doi:selected.doi}
        sources.push({source:'crossref',purpose:'notices',outcome:healthFailure})
      }
      return result(healthFailure?'unavailable':proposal.status,healthFailure?'Metadata was matched, but the notice check is incomplete. Review its limits.':proposal.message,{
        ...proposal,...(healthFailure?{status:'unavailable',reason:healthFailure,message:'Metadata was matched, but the notice check is incomplete. Review its limits.'}:{}),health,...repairResult,
      })
    }catch(error){return result('unavailable','Reference check is incomplete.',{reason:stopped(error)})}
    finally{budget.dispose()}
  }
  return{check:(before,options)=>check(before,options),checkInline:(reference,options)=>check(reference?.bibtex,{...options,inline:reference})}
}
