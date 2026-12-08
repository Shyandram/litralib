// SPDX-License-Identifier: AGPL-3.0-only
// One shared Redis lease across web workers; queue state contains random tokens only.
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { AuditProviderError } from './errors.mjs'
import { abortable,deadline } from './async.mjs'
const LUA=`
local clock=redis.call('TIME')
local now=tonumber(clock[1])*1000+math.floor(tonumber(clock[2])/1000)
local state,waiting,expires=KEYS[1],KEYS[2],KEYS[3]
local action,token=ARGV[1],ARGV[2]
local expired=redis.call('ZRANGEBYSCORE',expires,'-inf',now)
for _,id in ipairs(expired) do redis.call('ZREM',waiting,id);redis.call('ZREM',expires,id) end
local owner=redis.call('HGET',state,'activeToken')
local leaseUntil=tonumber(redis.call('HGET',state,'activeUntil') or '0')
if owner and leaseUntil<=now then redis.call('HDEL',state,'activeToken','activeUntil');owner=false end
local function touch()
  redis.call('PEXPIRE',state,120000);redis.call('PEXPIRE',waiting,120000);redis.call('PEXPIRE',expires,120000)
end
if action=='admit' then
  if redis.call('ZCARD',waiting)>=16 then return {'queue_busy'} end
  local sequence=redis.call('HINCRBY',state,'sequence',1)
  redis.call('ZADD',waiting,sequence,token)
  redis.call('ZADD',expires,now+tonumber(ARGV[3]),token)
  touch();return {'queued'}
elseif action=='claim' then
  local untilTime=tonumber(redis.call('ZSCORE',expires,token) or '0')
  if untilTime<=now then return {'timeout'} end
  local cooldown=tonumber(redis.call('HGET',state,'cooldownUntil') or '0')
  if cooldown>=untilTime then return {'rate_limited'} end
  if owner then return {'wait',200} end
  local head=redis.call('ZRANGE',waiting,0,0)[1]
  if head~=token then return {'wait',200} end
  local nextStart=math.max(cooldown,tonumber(redis.call('HGET',state,'nextStart') or '0'))
  if nextStart>now then return {'wait',math.min(1000,nextStart-now)} end
  redis.call('HSET',state,'activeToken',token,'activeUntil',now+tonumber(ARGV[5]),'nextStart',now+1000)
  redis.call('ZREM',waiting,token);redis.call('ZREM',expires,token)
  touch();return {'owned'}
elseif action=='verify' then
  if owner==token then return {'owned'} else return {'queue_lost'} end
elseif action=='release' then
  redis.call('ZREM',waiting,token);redis.call('ZREM',expires,token)
  if owner==token then
    redis.call('HDEL',state,'activeToken','activeUntil')
    local cooldown=math.max(0,math.min(60000,tonumber(ARGV[4]) or 0))
    if cooldown>0 then
      redis.call('HSET',state,'cooldownUntil',math.max(now+cooldown,tonumber(redis.call('HGET',state,'cooldownUntil') or '0')))
    end
  end
  touch();return {'released'}
end
return {'unavailable'}
`
export function createCrossrefQueue({redis,namespace='litralib:audit:{crossref}',leaseMs=30000}={}){
  if(!redis||typeof redis.eval!=='function'||typeof namespace!=='string'||!/^[A-Za-z0-9:_{}-]{1,120}$/.test(namespace))throw Error('A bounded Redis provider queue is required')
  if(!Number.isInteger(leaseMs)||leaseMs<30000||leaseMs>60000)throw Error('Invalid metadata provider lease')
  const keys=Object.freeze([namespace,namespace+':waiting',namespace+':expires'])
  const command=(action,token,remaining=0,cooldown=0)=>redis.eval(LUA,keys.length,...keys,action,token,String(remaining),String(cooldown),String(leaseMs))
  return {keys,async run(operation,{signal:parent,deadlineMs=45000}={}){
    if(!Number.isInteger(deadlineMs)||deadlineMs<1||deadlineMs>45000)throw Error('Invalid metadata queue deadline')
    const budget=deadline(parent,deadlineMs),signal=budget.signal,token=randomUUID(),end=performance.now()+deadlineMs
    let cooldown=0
    try{
      signal.throwIfAborted()
      const admitted=await abortable(command('admit',token,Math.max(1,Math.ceil(end-performance.now()))),signal)
      if(admitted?.[0]!=='queued')throw new AuditProviderError(admitted?.[0]||'unavailable')
      while(true){
        signal.throwIfAborted()
        const result=await abortable(command('claim',token),signal)
        if(result?.[0]==='owned')break
        if(result?.[0]!=='wait')throw new AuditProviderError(result?.[0]||'unavailable')
        await delay(Math.min(1000,Math.max(1,Number(result[1])||100)),null,{signal})
      }
      const value=await operation({signal,cooldown:milliseconds=>{if(Number.isFinite(milliseconds))cooldown=Math.max(cooldown,Math.min(60000,Math.max(0,milliseconds)))}})
      signal.throwIfAborted()
      const verified=await abortable(command('verify',token),signal)
      if(verified?.[0]!=='owned')throw new AuditProviderError('queue_lost')
      return value
    }catch(error){
      if(parent?.aborted&&parent.reason?.name!=='TimeoutError')throw new DOMException('Reference lookup canceled.','AbortError')
      if(signal.aborted)throw new AuditProviderError('timeout')
      if(error instanceof AuditProviderError)throw error
      throw new AuditProviderError('unavailable')
    }finally{
      // Also releases an acquired lease whose reply raced cancellation. Ownership is fenced in Lua.
      try{const cleanup=Promise.resolve(command('release',token,0,cooldown));if(signal.aborted)void cleanup.catch(()=>{});else await abortable(cleanup,signal).catch(()=>{})}catch{}
      budget.dispose()
    }
  }}
}
