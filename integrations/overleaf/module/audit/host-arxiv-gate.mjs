// SPDX-License-Identifier: AGPL-3.0-only
// Shared-file protocol v1.1; library and Writer deliberately have independent implementations.
import { constants } from 'node:fs'
import { lstat, realpath, open, rename, unlink } from 'node:fs/promises'
import { isAbsolute, resolve, join } from 'node:path'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { AuditProviderError } from './errors.mjs'
import { abortable, deadline } from './async.mjs'

const SPACING_MS=3000
const unavailable=()=>new AuditProviderError('unavailable')
function safeStat(stat,kind,mode){
  if(!(kind==='directory'?stat.isDirectory():stat.isFile())||stat.uid!==process.getuid()||(stat.mode&0o7777)!==mode)throw unavailable()
}
async function secureFile(path){
  let file
  try{file=await open(path,constants.O_CREAT|constants.O_EXCL|constants.O_RDWR|constants.O_NOFOLLOW,0o600)}
  catch(error){if(error.code!=='EEXIST')throw error;file=await open(path,constants.O_RDWR|constants.O_NOFOLLOW|constants.O_NONBLOCK)}
  try{const stat=await file.stat();safeStat(stat,'file',0o600);return stat}finally{await file.close()}
}
async function validateDirectory(directory){
  if(typeof directory!=='string'||!isAbsolute(directory)||resolve(directory)!==directory)throw unavailable()
  safeStat(await lstat(directory),'directory',0o700)
  if(await realpath(directory)!==directory)throw unavailable()
  const lock=await secureFile(join(directory,'arxiv.lock'))
  await secureFile(join(directory,'arxiv.last'))
  return lock
}
async function lastFinished(directory){
  const file=await open(join(directory,'arxiv.last'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=await file.stat();safeStat(stat,'file',0o600)
    if(stat.size>64)throw unavailable()
    const bytes=Buffer.alloc(65),{bytesRead}=await file.read(bytes,0,65,0),text=bytes.subarray(0,bytesRead).toString('utf8')
    if(text==='')return 0
    if(!/^\d+\n?$/.test(text)||!Number.isSafeInteger(Number(text)))throw unavailable()
    return Number(text)
  }finally{await file.close()}
}
async function stamp(directory){
  const temporary=join(directory,'.arxiv-last-'+process.pid+'-'+randomUUID()+'.tmp')
  let file
  try{
    file=await open(temporary,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600)
    safeStat(await file.stat(),'file',0o600)
    await file.writeFile(String(Date.now())+'\n')
    await file.close();file=undefined
    await rename(temporary,join(directory,'arxiv.last'))
  }finally{
    await file?.close().catch(()=>{})
    await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error})
  }
}

function holdLock(path,milliseconds,lost){
  // All arguments are fixed protocol/path/deadline values, never lookup metadata.
  // EOF on stdin releases cat's lock even when the Node owner is killed.
  const child=spawn('/usr/bin/flock',['-x','-w',String(Math.max(0.001,milliseconds/1000)),path,'/bin/sh','-c','printf "locked\\n"; exec /bin/cat'],{detached:true,stdio:['pipe','pipe','ignore']})
  let closing=false,expectedKill=false,ended=false,failed=false,handshake=false,output=''
  let resolveReady,rejectReady
  const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject})
  const kill=()=>{if(child.pid)try{process.kill(-child.pid,'SIGKILL')}catch(error){if(error.code!=='ESRCH')throw error}}
  const fail=()=>{
    failed=true;rejectReady(unavailable());lost.abort(unavailable())
    // Abort immediately. Await request cancellation before explicit helper cleanup.
    // A dead helper may already have released its OS lock; never return success.
  }
  const closed=new Promise(resolve=>{
    child.once('error',fail)
    child.once('exit',(code,signal)=>{ended=true;if(!closing||!expectedKill&&(code!==0||signal))fail()})
    child.once('close',()=>{ended=true;resolve()})
  })
  child.stdin.on('error',()=>{if(!closing)fail()})
  child.stdout.on('data',chunk=>{
    output+=chunk.toString('utf8')
    if(output==='locked\n'&&!handshake&&!ended){handshake=true;resolveReady({monotonic:performance.now()})}
    else if(output.length>7||!('locked\n'.startsWith(output)))fail()
  })
  return {ready,async close(force){
    closing=true;expectedKill=force||failed
    if(expectedKill)kill();else child.stdin.end()
    const timer=setTimeout(kill,1000)
    try{await closed}finally{clearTimeout(timer)}
    if(failed)throw unavailable()
  }}
}

export function createHostArxivGate({directory=process.env.PAPERLIB_ARXIV_GATE_DIR}={}){
  return {configured:typeof directory==='string'&&directory.length>0,async run(operation,{signal:parent,deadlineMs=45000}={}){
    if(typeof operation!=='function'||!Number.isInteger(deadlineMs)||deadlineMs<1||deadlineMs>45000)throw unavailable()
    const budget=deadline(parent,deadlineMs),lost=new AbortController(),signal=AbortSignal.any([budget.signal,lost.signal]),expires=performance.now()+deadlineMs
    let helper,failed=false
    try{
      signal.throwIfAborted()
      const lock=await validateDirectory(directory)
      signal.throwIfAborted()
      helper=holdLock(join(directory,'arxiv.lock'),expires-performance.now(),lost)
      const acquired=await abortable(helper.ready,signal)
      const current=await lstat(join(directory,'arxiv.lock'))
      safeStat(current,'file',0o600)
      if(current.ino!==lock.ino||current.dev!==lock.dev)throw unavailable()
      const last=await lastFinished(directory)
      while(true){
        const remaining=Math.max(SPACING_MS-(performance.now()-acquired.monotonic),last+SPACING_MS-Date.now())
        if(remaining<=0)break
        await delay(Math.ceil(remaining),undefined,{signal})
      }
      signal.throwIfAborted()
      let result,operationError
      // The operation must pass this signal to fetch/body reads and settle on abort.
      // Never race an active request against abort and release its lock prematurely.
      try{result=await operation({signal});signal.throwIfAborted()}catch(error){operationError=error}
      await stamp(directory)
      signal.throwIfAborted()
      if(operationError)throw operationError
      return result
    }catch(error){
      failed=true
      if(parent?.aborted)throw new DOMException('Reference lookup canceled.','AbortError')
      if(budget.signal.aborted)throw new AuditProviderError('timeout')
      if(error instanceof AuditProviderError)throw error
      throw unavailable()
    }finally{
      try{await helper?.close(failed)}finally{budget.dispose()}
    }
  }}
}
