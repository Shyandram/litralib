// SPDX-License-Identifier: AGPL-3.0-only
// Internal native projectExpired hook only, after the recoverable delete period. removeGitCopy(projectId): the
// project's Git working copy (module/git), removed after its link. The Agent's turns, chats and current chats
// (module/agent) go with the project too.
export const AGENT_COLLECTIONS=Object.freeze(['litralibAgentTurns','litralibAgentChats','litralibAgentCurrent'])
export function createProjectMetadataExpiry({collection,removeGitCopy=async()=>{}}){
  if(typeof collection!=='function')throw Error('Native metadata collection access is required.')
  return async function expireProjectMetadata(input){
    const value=typeof input==='string'?input:input?.toHexString?.()
    if(typeof value!=='string'||!/^[a-f0-9]{24}$/i.test(value))throw Error('A valid native expired project ID is required.')
    const project=value.toLowerCase(),options={writeConcern:{w:'majority',j:true,wtimeoutMS:5000},maxTimeMS:5000}
    for(const[name,filter]of [['litralibSubmissionChecklists',{_id:project}],['litralibAuditReports',{project}],['litralibFigureEdits',{project}],['litralibReferenceLinks',{project}],['litralibQuoteAnchors',{project}],['litralibMapLinks',{project}],['litralibGitLinks',{projectId:project}],...AGENT_COLLECTIONS.map(name=>[name,{project}])]){
      const target=await collection(name),result=await target.deleteMany(filter,options)
      if(result?.acknowledged!==true)throw Error('Expired project metadata deletion was not acknowledged.')
    }
    await removeGitCopy(project)
  }
}
// CE's deleteUser hook: a deleted account's private Agent requests, chats, current chats and Agent settings
// (litralibAgentSettings, keyed by the user id) go with it, in every project. It never stops the account deletion: a
// failure is logged (the collection and the error's name only, never the id or a message) and the rest still go.
export function createAgentUserDeletion({collection,log=()=>{}}){
  if(typeof collection!=='function')throw Error('Native metadata collection access is required.')
  return async function removeAgentUser(input){
    const user=String(input??'')
    if(!/^[a-f0-9]{24}$/i.test(user)){log({reason:'invalid-user-id'},'litralib agent history was not removed for a deleted account');return}
    for(const[name,filter]of [...AGENT_COLLECTIONS.map(name=>[name,{user}]),['litralibAgentSettings',{_id:user}]]){
      try{
        const result=await (await collection(name)).deleteMany(filter,{writeConcern:{w:'majority',j:true,wtimeoutMS:5000},maxTimeMS:5000})
        if(result?.acknowledged!==true)throw Object.assign(Error('not acknowledged'),{name:'NotAcknowledged'})
      }catch(error){log({collection:name,err:{name:String(error?.name??'Error').slice(0,60)}},'litralib agent history was not removed for a deleted account')}
    }
  }
}
