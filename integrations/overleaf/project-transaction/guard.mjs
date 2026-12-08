// SPDX-License-Identifier: AGPL-3.0-only
// Native lock owner supplies strict lease checks; commit supplies receipt/OT/history semantics.
class TransactionGuardError extends Error{
  constructor(status){super(status===413?'The complete bibliography exceeds its supported size.':status===422?'Complete bibliography coverage is required.':'The bibliography transaction lost its project precondition.');this.status=status}
}
export function createGuardedTransaction({validateRequest,prepare,withProjectLock,drain,readManifest,readDocument,evictDocument,commit}={}){
  if(![validateRequest,prepare,withProjectLock,drain,readManifest,readDocument,evictDocument,commit].every(fn=>typeof fn==='function'))throw Error('Native project transaction dependencies are required')
  return async(projectId,request,{signal:parent}={})=>{
    if(typeof projectId!=='string'||!/^[a-f0-9]{24}$/.test(projectId))throw new TransactionGuardError(409)
    validateRequest(request);parent?.throwIfAborted()
    return withProjectLock(projectId,async lease=>{
      const signals=[parent,lease.signal].filter(Boolean),signal=signals.length?AbortSignal.any(signals):undefined
      async function verify(){
        signal?.throwIfAborted()
        try{await lease.verify()}catch{throw new TransactionGuardError(409)}
        signal?.throwIfAborted()
      }
      const step=async operation=>{await verify();const result=await operation();await verify();return result}
      const cold=new Set();let committing=false,result
      try{
        // This is one drained batch. Later queue arrivals remain logically later operations.
        await step(()=>drain(projectId))
        const manifest=await step(()=>readManifest(projectId,request.userId,signal))
        if(!manifest||manifest.projectId!==projectId||manifest.revision!==request.manifestRevision)throw new TransactionGuardError(409)
        if(!Array.isArray(manifest.limited)||manifest.limited.length)throw new TransactionGuardError(422)
        if(!Array.isArray(manifest.documents)||manifest.documents.length>80)throw new TransactionGuardError(422)
        const snapshots=[];let bytes=0
        for(const doc of manifest.documents){
          if(!doc||typeof doc.id!=='string'||!/^[a-f0-9]{24}$/.test(doc.id))throw new TransactionGuardError(422)
          await verify()
          const loaded=await readDocument(projectId,doc.id,signal)
          if(loaded?.alreadyLoaded===false)cold.add(doc.id)
          await verify()
          if(typeof loaded?.text!=='string')throw new TransactionGuardError(422)
          const size=Buffer.byteLength(loaded.text)
          if(size>512*1024||(bytes+=size)>4*1024*1024)throw new TransactionGuardError(413)
          snapshots.push({id:doc.id,path:doc.path,text:loaded?.text,version:loaded?.version})
        }
        // Metadata only: no callback into document-updater while this lock is held.
        const fresh=await step(()=>readManifest(projectId,request.userId,signal))
        if(fresh?.projectId!==projectId)throw new TransactionGuardError(409)
        const plan=await prepare({manifest:fresh,snapshots,request,signal})
        await verify()
        committing=true
        result=await commit(plan,{projectId,request,verify,signal})
        await verify()
        return result
      }finally{
        for(const docId of cold){
          // After an uncertain native write, Redis may hold the only unflushed document.
          if(committing&&docId===request.documentId&&!result?.cleanupTarget)continue
          try{await verify();await evictDocument(projectId,docId)}catch{break}
        }
      }
    })
  }
}
