// SPDX-License-Identifier: AGPL-3.0-only
// Uses the native RedisLocker key/token protocol, with strict renewal and bounded commands.
const RENEW='if redis.call("get",KEYS[1])==ARGV[1] then return redis.call("expire",KEYS[1],ARGV[2]) else return 0 end'
const RELEASE='if redis.call("get",KEYS[1])==ARGV[1] then return redis.call("del",KEYS[1]) else return 0 end'
const READ='if redis.call("strlen",KEYS[1])>4096 then return {2} end; local value=redis.call("get",KEYS[1]); if not value then return {0} end; return {1,value}'
const WRITE=`
if redis.call('get',KEYS[1])~=ARGV[1] then return 0 end
local current=redis.call('get',KEYS[2])
if ARGV[2]=='0' then if current then return -1 end
elseif current~=ARGV[3] then return -1 end
redis.call('set',KEYS[2],ARGV[4],'EX',86400)
return 1
`
class ProjectLeaseError extends Error{
  constructor(status=409){super(status===413?'The operation receipt exceeds its supported size.':'The bibliography operation lost its native lease or receipt precondition.');this.status=status}
}
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
export function createProjectLease({locker,redis,criticalMs=20000,commandMs=1000,receiptNamespace='audit'}={}){
  if(!locker?.promises?.getLock||!locker.getKey||!redis?.eval||!Number.isInteger(locker.LOCK_TTL)||locker.LOCK_TTL<30||!Number.isInteger(criticalMs)||criticalMs<1||criticalMs>20000||!Number.isInteger(commandMs)||commandMs<1||commandMs>1000)throw Error('A bounded native project locker is required')
  if(typeof receiptNamespace!=='string'||!/^[a-z]{1,32}$/.test(receiptNamespace))throw Error('A valid native receipt namespace is required')
  async function command(script,keys,args){
    let timer
    try{return await Promise.race([redis.eval(script,keys.length,...keys,...args),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new ProjectLeaseError()),commandMs)})])}
    catch(error){throw error instanceof ProjectLeaseError?error:new ProjectLeaseError()}
    finally{clearTimeout(timer)}
  }
  return async(projectId,operation,{signal:parent}={})=>{
    if(typeof projectId!=='string'||!/^[a-f0-9]{24}$/.test(projectId))throw new ProjectLeaseError()
    parent?.throwIfAborted()
    const key=locker.getKey(projectId)
    if(typeof key!=='string'||!key.includes('{'+projectId+'}'))throw new ProjectLeaseError()
    const value=await locker.promises.getLock(projectId),controller=new AbortController()
    const signal=parent?AbortSignal.any([parent,controller.signal]):controller.signal
    let failure,renewing,operationError
    const fail=()=>{failure??=new ProjectLeaseError();controller.abort(failure);return failure}
    const timer=setTimeout(fail,criticalMs)
    async function verify(){
      if(signal.aborted||failure)throw fail()
      if(renewing)return renewing
      renewing=(async()=>{const result=await command(RENEW,[key],[value,String(locker.LOCK_TTL)]);if(result!==1||signal.aborted)throw fail()})().catch(()=>{throw fail()}).finally(()=>{renewing=undefined})
      return renewing
    }
    const heartbeat=setInterval(()=>{void verify().catch(()=>{})},Math.min(5000,Math.max(1,Math.floor(criticalMs/2))))
    heartbeat.unref?.()
    const receiptKey=operationId=>{if(!uuid(operationId))throw new ProjectLeaseError();return'litralib:'+receiptNamespace+':operation:{'+projectId+'}:'+operationId}
    const lease={signal,verify,
      async readReceipt(operationId){
        await verify()
        const result=await command(READ,[receiptKey(operationId)],[])
        await verify()
        if(result?.[0]===0)return null
        if(result?.[0]!==1||typeof result[1]!=='string')throw new ProjectLeaseError()
        return result[1]
      },
      async writeReceipt(operationId,raw,expected){
        if(typeof raw!=='string'||Buffer.byteLength(raw)>4096||expected!==null&&(typeof expected!=='string'||Buffer.byteLength(expected)>4096))throw new ProjectLeaseError(413)
        await verify()
        const result=await command(WRITE,[key,receiptKey(operationId)],[value,expected===null?'0':'1',expected||'',raw])
        if(result!==1)throw new ProjectLeaseError()
      },
    }
    try{await verify();const result=await operation(lease);await verify();return result}
    catch(error){operationError=error;throw error}
    finally{
      clearInterval(heartbeat);clearTimeout(timer)
      if(renewing)await renewing.catch(()=>{})
      try{const released=await command(RELEASE,[key],[value]);if(released!==1&&!operationError)throw new ProjectLeaseError()}
      catch(error){if(!operationError)throw error}
    }
  }
}
