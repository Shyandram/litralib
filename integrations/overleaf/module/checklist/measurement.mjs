// SPDX-License-Identifier: AGPL-3.0-only
import {abortable} from '../audit/async.mjs'
import {wordcountFingerprint} from './wordcount-proof.mjs'
import {ChecklistError,validId} from './model.mjs'
export function createWordMeasurement({authorize,build,count,now=Date.now}){
  const unavailable=message=>{throw new ChecklistError(409,message)}
  return async(scope,signal)=>{
    const check=async()=>{signal.throwIfAborted();if(!validId(scope.projectId)||!validId(scope.userId)||!await abortable(authorize(scope),signal))throw new ChecklistError(403,'Your project access changed. Reopen the checklist.');signal.throwIfAborted()}
    await check();const before=await abortable(build(scope,signal),signal);signal.throwIfAborted();const fingerprint=wordcountFingerprint(before)
    const response=await abortable(count(before,scope,signal),signal);signal.throwIfAborted()
    const receipt=response?.writerCount,words=response?.texcount
    if(receipt?.version!==1||receipt.root!==before.compile.rootResourcePath||receipt.fingerprint!==fingerprint)unavailable('The count could not be matched to current project resources. Check again.')
    if(!words||!['textWords','headWords','outside','errors'].every(key=>Number.isSafeInteger(words[key])&&words[key]>=0)||words.errors!==0||typeof words.messages!=='string'||words.messages.trim())unavailable('TeXcount reported incomplete coverage. Review the source before checking again.')
    const total=words.textWords+words.headWords+words.outside;if(!Number.isSafeInteger(total))unavailable('The word count is unavailable.')
    const after=await build(scope,signal);signal.throwIfAborted()
    if(wordcountFingerprint(after)!==fingerprint)unavailable('The project changed while counting. Check the word budget again.')
    await check()
    return{root:receipt.root,generation:fingerprint,words:{text:words.textWords,headers:words.headWords,captions:words.outside,total,source:'texcount'},measuredAt:new Date(now()).toISOString()}
  }
}
