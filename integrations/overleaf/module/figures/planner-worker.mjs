// SPDX-License-Identifier: AGPL-3.0-only
import {workerData,parentPort} from 'node:worker_threads'
import {createFigurePlan,prepareFigureTransaction} from './planner.mjs'
try{
  const fn=workerData.mode==='plan'?createFigurePlan:workerData.mode==='prepare'?prepareFigureTransaction:null
  if(!fn)throw Object.assign(Error(),{status:400})
  parentPort.postMessage({ok:true,result:fn(workerData.input)})
}catch(error){parentPort.postMessage({ok:false,status:[400,409,413,422].includes(error.status)?error.status:422})}
