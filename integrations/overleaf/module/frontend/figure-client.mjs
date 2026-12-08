// SPDX-License-Identifier: AGPL-3.0-only
import {publicUrl} from './public-url.mjs'
import {beginExpectedAuditUpdate} from './audit-expected-update.mjs'
export function createFigureClient({projectId,userId,current,flush,csrf,fetch:request=fetch}){
  let closed=false,pending=null,report=null,uncertain=false
  const check=()=>{if(closed||!current())throw Error('The paper or account changed. Reopen figure tools.')}
  async function run(action,input){
    check();if(pending)throw Error('A figure action is already running.')
    if(action&&(!report||uncertain))throw Error('Refresh saved figure operations before continuing.')
    const control=new AbortController();pending=control;const timer=setTimeout(()=>control.abort(),action?50000:20000),tickets=[]
    try{
      if(action){await flush(control.signal);check()}
      if(['apply','undo'].includes(action)){
        const plan=report.plans.find(plan=>plan.id===input.planId)
        for(const file of plan?.files||[])if(file.state===(action==='apply'?'preview':'applied'))tickets.push([file.documentId,beginExpectedAuditUpdate({projectId,userId,documentId:file.documentId})])
      }
      const response=await request(publicUrl('/project/'+projectId+'/litralib/figures'+(action?'/'+action:'')),{method:action?'POST':'GET',credentials:'same-origin',cache:'no-store',signal:control.signal,headers:{Accept:'application/json',...(action?{'Content-Type':'application/json','X-CSRF-Token':csrf()}:{})},...(action?{body:JSON.stringify({revision:report.revision,...input})}:{})})
      check();control.signal.throwIfAborted()
      if(response.redirected||response.status===401)throw Error('Sign in to Writer again and reopen figure tools.')
      if(response.status===403)throw Error('Your access to this paper changed. Reopen the paper or ask its owner.')
      const body=await response.json().catch(()=>null);check();control.signal.throwIfAborted()
      if(!response.ok)throw Object.assign(Error(body?.error||(response.status===429?'Figure requests are busy. Wait and retry.':'Figure operation did not finish. Refresh saved operations.')),{unchanged:[400,413,429].includes(response.status)})
      if(!body||!Number.isSafeInteger(body.revision)||!Array.isArray(body.plans)||body.plans.length>5||!body.capabilities||!body.plans.every(plan=>typeof plan.id==='string'&&Array.isArray(plan.files)&&plan.files.length<=80))throw Error('Saved figure operations are unavailable. Refresh.')
      report=body;uncertain=false
      for(const[documentId,ticket]of tickets){const file=body.plans.find(plan=>plan.id===input.planId)?.files.find(file=>file.documentId===documentId);ticket.settle({operation:file?.operation})}
      return body
    }catch(error){if(action&&!error.unchanged)uncertain=true;throw error}
    finally{for(const[,ticket]of tickets)ticket.dispose();clearTimeout(timer);if(pending===control)pending=null}
  }
  return{read:()=>run(),preview:input=>run('preview',input),apply:planId=>run('apply',{planId}),undo:planId=>run('undo',{planId}),recover:planId=>run('recover',{planId}),writable:()=>!uncertain&&Boolean(report?.capabilities.write),dispose(){closed=true;pending?.abort();pending=null;report=null}}
}
