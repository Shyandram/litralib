// SPDX-License-Identifier: AGPL-3.0-only
import path from 'node:path'
import {randomBytes} from 'node:crypto'
export function createStrictWordCount({fs,acquire,sync,run,parse,fingerprint,compilesDir,nonce=()=>randomBytes(12).toString('hex')}){
  return async({projectId,userId,body,request})=>{
    const hash=fingerprint(body),root=body.compile.rootResourcePath
    if(!/^[a-f0-9]{24}$/i.test(projectId)||userId!=null&&!/^[a-f0-9]{24}$/i.test(userId)||request.syncType!=='full'||request.isCompileFromHistory)throw Error('Choose a full native project snapshot.')
    const ownerIdentity=projectId+(userId?'-'+userId:''),parent=path.resolve(compilesDir),directory=path.join(parent,ownerIdentity),lock=acquire(directory)
    let temporary
    try{
      await fs.mkdir(parent,{recursive:true,mode:0o700})
      if(await fs.realpath(parent)!==parent)throw Error('The native compiler directory is not canonical.')
      const token=nonce();if(typeof token!=='string'||!/^[a-f0-9]{24}$/.test(token))throw Error('The native count identity is invalid.')
      const identity=projectId+'-'+token,candidate=path.join(parent,identity)
      await fs.mkdir(candidate,{mode:0o700});temporary=candidate
      await sync({...request,project_id:projectId,...(userId?{user_id:userId}:{})},temporary)
      const result=await run(identity,['texcount','-nocol','-inc','$COMPILE_DIR/'+root],temporary,request.imageName,60000,{},'wordcount',null)
      if(result.exitCode!==0)throw Error('TeXcount did not complete successfully.')
      const stdout=result.stdout
      if(typeof stdout!=='string'||!['Words in text:','Words in headers:','Words outside text'].every(label=>stdout.includes(label)))throw Error('TeXcount did not return a complete summary.')
      return{texcount:parse(stdout),writerCount:{version:1,root,fingerprint:hash}}
    }finally{try{if(temporary)await fs.rm(temporary,{recursive:true,force:true})}finally{lock.release()}}
  }
}
