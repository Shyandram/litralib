// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises'
import {promisify} from 'node:util'
import Settings from '@overleaf/settings'
import RequestParser from '../RequestParser.js'
import CompileManager from '../CompileManager.js'
import LockManager from '../LockManager.js'
import ResourceWriter from '../ResourceWriter.js'
import CommandRunner from '../CommandRunner.js'
import ProjectPersistenceManager from '../ProjectPersistenceManager.js'
import {createStrictWordCount} from './wordcount-core.mjs'
import {wordcountFingerprint} from './wordcount-proof.mjs'
const count=createStrictWordCount({fs,compilesDir:Settings.path.compilesDir,acquire:key=>LockManager.acquire(key),sync:ResourceWriter.promises.syncResourcesToDisk,run:CommandRunner.promises.run,parse:stdout=>CompileManager._parseWordcountFromOutput(stdout),fingerprint:wordcountFingerprint})
export function writerWordCount(req,res,next,{params,body,file}){
  const work=async()=>{
    if(Settings.clsi?.nativeRunner!==true)throw Error('Word-budget measurements require the native compiler runner.')
    const request=await promisify(RequestParser.parse)(body)
    if(file!==body.compile.rootResourcePath)throw Error('The word-count root does not match the native snapshot.')
    await promisify(ProjectPersistenceManager.markProjectAsJustAccessed)(params.project_id)
    const result=await count({projectId:params.project_id,userId:params.user_id,body,request})
    if(!res.destroyed)res.json(result)
  }
  void work().catch(next)
}
