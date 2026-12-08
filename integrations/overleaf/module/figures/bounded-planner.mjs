// SPDX-License-Identifier: AGPL-3.0-only
import {Worker} from 'node:worker_threads'
import {FigurePlanError} from './planner.mjs'
let active=0
export function runFigurePlanner(mode,input,{signal,timeoutMs=2000}={}){
  signal?.throwIfAborted()
  if(!['plan','prepare'].includes(mode)||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>2000)throw new FigurePlanError(400)
  if(active>=2)throw new FigurePlanError(503)
  return new Promise((resolve,reject)=>{
    active++;let worker
    try{worker=new Worker(new URL('./planner-worker.mjs',import.meta.url),{workerData:{mode,input},resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:16,stackSizeMb:4}})}
    catch{active--;reject(new FigurePlanError(503));return}
    let done=false
    const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);void worker.terminate().finally(()=>{active--;error?reject(error):resolve(result)})}
    const abort=()=>finish(signal.reason||new FigurePlanError(409)),timer=setTimeout(()=>finish(new FigurePlanError(413)),timeoutMs)
    worker.once('message',value=>value?.ok?finish(null,value.result):finish(new FigurePlanError([400,409,413,422].includes(value?.status)?value.status:422)))
    worker.once('error',()=>finish(new FigurePlanError(413)))
    worker.once('exit',()=>{if(!done)finish(new FigurePlanError(422))})
    signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort()
  })
}
export const prepareBoundedFigureTransaction=({signal,...input})=>runFigurePlanner('prepare',input,{signal})
