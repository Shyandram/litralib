// SPDX-License-Identifier: AGPL-3.0-only
// Private Basic-auth router only. Deliberately depends on metadata, never document-updater.
import { selectBibliographyManifest,SourceContextError } from '../project-sources.mjs'
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/i.test(value)
export function createManifestHandler({readRequest,getProject,canWrite,selectManifest=selectBibliographyManifest,label='bibliography'}){
  if(!['bibliography','figure'].includes(label)||typeof selectManifest!=='function')throw Error('Invalid private project manifest')
  return async(req,res)=>{
    res.set('Cache-Control','private, no-store')
    try{
      let parsed
      try{parsed=readRequest(req)}catch{return res.status(400).json({error:'Invalid '+label+' manifest request.'})}
      const {params,query}=parsed,projectId=params?.project_id,userId=query?.user_id
      if(!id(projectId)||!id(userId))return res.status(400).json({error:'Invalid '+label+' manifest request.'})
      if(!await canWrite(userId,projectId))return res.status(403).json({error:'Project write access is required.'})
      const manifest=selectManifest(await getProject(projectId),projectId)
      if(!await canWrite(userId,projectId))return res.status(403).json({error:'Project write access is required.'})
      res.json(manifest)
    }catch(error){res.status(error instanceof SourceContextError?error.status:502).json({error:(label==='figure'?'Figure':'Bibliography')+' metadata is unavailable. Retry.'})}
  }
}
