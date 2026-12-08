// SPDX-License-Identifier: AGPL-3.0-only
import {publicUrl} from './public-url.mjs'
export function createChecklistClient({projectId,userId,current,csrf,flush,fetch:request=fetch}){
  let closed=false,pending=null,report=null,uncertain=false
  const check=()=>{if(closed||!current(projectId,userId))throw Error('The paper or account changed. Reopen the checklist.')}
  async function run(action,measurement=false){
    check();if(pending)throw Error('A checklist request is already running.')
    if(action&&(!report||uncertain))throw Error('Refresh the checklist before making another change.')
    const controller=new AbortController();pending=controller
    const timer=setTimeout(()=>controller.abort(new Error('The checklist took too long. Refresh before trying again.')),measurement?90000:20000)
    try{
      await flush(controller.signal);check();controller.signal.throwIfAborted()
      const response=await request(publicUrl('/project/'+projectId+'/litralib/checklist'+(measurement?'/measure':'')),{method:action||measurement?'POST':'GET',credentials:'same-origin',signal:controller.signal,headers:{Accept:'application/json',...(action||measurement?{'Content-Type':'application/json','X-CSRF-Token':csrf()}: {})},...(action||measurement?{body:JSON.stringify(measurement?{}:{revision:report.revision,action})}:{})})
      check();controller.signal.throwIfAborted()
      if(response.redirected||response.status===401)throw Error('Sign in to Writer again, then reopen the checklist.')
      const body=await response.json();check();controller.signal.throwIfAborted()
      if(!response.ok)throw Object.assign(Error(body?.error||'The checklist could not be saved. Refresh before trying again.'),{unchanged:[400,413,429].includes(response.status)})
      if(measurement){
        const words=body?.words
        if(typeof body?.root!=='string'||typeof body.generation!=='string'||!/^[a-f0-9]{64}$/.test(body.generation)||!words||!['text','headers','captions','total'].every(key=>Number.isSafeInteger(words[key])&&words[key]>=0)||words.total!==words.text+words.headers+words.captions||words.source!=='texcount'||!Number.isFinite(Date.parse(body.measuredAt))||body.wordBudget!==null&&(!Number.isSafeInteger(body.wordBudget)||body.wordBudget<0))throw Error('The word measurement is unavailable. Check again.')
        return body
      }
      if(!body||typeof body.revision!=='string'||!body.settings||!Array.isArray(body.items)||body.items.length>100||!Array.isArray(body.documents)||body.documents.length>80||!body.fileStats||!Array.isArray(body.limited)||typeof body.sourceRevision!=='string')throw Error('The checklist response is unavailable. Refresh before trying again.')
      report=body;uncertain=false;return report
    }catch(error){if(action&&!error.unchanged){uncertain=true;throw Error(error.message+' Refresh before making another change.')}throw error}
    finally{clearTimeout(timer);if(pending===controller)pending=null}
  }
  return{read:()=>run(),measure:()=>run(undefined,true),change:action=>run(action),writable:()=>!uncertain&&Boolean(report),dispose(){closed=true;pending?.abort();pending=null;report=null}}
}
