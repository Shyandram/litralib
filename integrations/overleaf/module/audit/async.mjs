// SPDX-License-Identifier: AGPL-3.0-only
export function deadline(parent,milliseconds){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(new DOMException('Reference lookup timed out.','TimeoutError')),milliseconds)
  return {signal:parent?AbortSignal.any([parent,controller.signal]):controller.signal,dispose:()=>clearTimeout(timer)}
}
export function abortable(promise,signal){
  if(!signal)return Promise.resolve(promise)
  if(signal.aborted){void Promise.resolve(promise).catch(()=>{});return Promise.reject(signal.reason)}
  return new Promise((resolve,reject)=>{
    const done=()=>signal.removeEventListener('abort',abort)
    const abort=()=>{done();reject(signal.reason)}
    signal.addEventListener('abort',abort,{once:true})
    Promise.resolve(promise).then(value=>{done();resolve(value)},error=>{done();reject(error)})
    if(signal.aborted)abort()
  })
}
