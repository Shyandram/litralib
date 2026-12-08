// SPDX-License-Identifier: AGPL-3.0-only
import Settings from '@overleaf/settings'
import Redis from '@overleaf/redis-wrapper'
import xml2js from 'xml2js'
import {createArxivClient} from './arxiv-client.mjs'
import {createHostArxivGate} from './host-arxiv-gate.mjs'
import { addConnectionDrainer } from '../../../app/src/infrastructure/GracefulShutdown.mjs'
import { createCrossrefQueue } from './crossref-queue.mjs'
import { createCrossrefClient } from './provider-client.mjs'
import { createAuditEngine } from './engine.mjs'
import { abortable } from './async.mjs'
let engine
export function nativeAuditEngine(){
  if(engine)return engine
  const configuration=Settings.redis.ratelimiter||Settings.redis.web
  const bounded={lazyConnect:true,enableOfflineQueue:false,maxRetriesPerRequest:0,commandTimeout:1000,connectTimeout:1000}
  // Cluster node clients need the same command/offline bounds as standalone Redis.
  const redis=Redis.createClient({...configuration,...bounded,redisOptions:{...configuration.redisOptions,...bounded},slotsRefreshTimeout:1000})
  redis.on('error',()=>{}) // Provider callers get fixed outcomes, never raw connection credentials.
  const lifetime=new AbortController()
  let connecting
  const ready=()=>{
    if(redis.status==='ready')return Promise.resolve()
    return connecting??=Promise.resolve(redis.connect()).finally(()=>{connecting=undefined})
  }
  const queueFor=shared=>({async run(operation,options={}){
    const signal=options.signal?AbortSignal.any([options.signal,lifetime.signal]):lifetime.signal
    signal.throwIfAborted()
    await abortable(ready(),signal)
    return shared.run(operation,{...options,signal})
  }})
  addConnectionDrainer('litralib audit metadata',async()=>{lifetime.abort();redis.disconnect()})
  engine=createAuditEngine({
    crossref:createCrossrefClient({queue:queueFor(createCrossrefQueue({redis}))}),
    arxiv:createArxivClient({queue:queueFor(createCrossrefQueue({redis,namespace:'litralib:audit:{arxiv}',leaseMs:60000})),gate:createHostArxivGate(),Parser:xml2js.Parser}),
  })
  return engine
}
