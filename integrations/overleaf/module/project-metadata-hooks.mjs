// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises'
import path from 'node:path'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import {getCollectionInternal} from '../../app/src/infrastructure/mongodb.mjs'
import {createProjectMetadataExpiry,createAgentUserDeletion} from './project-metadata-expiry.mjs'
// The Git working copy lives at <dataDir>/git/<projectId> (module/git/operations.mjs); the ID is checked as 24 hex first.
const removeGitCopy=async project=>{const dataDir=Settings.litralibGit?.dataDir;if(typeof dataDir==='string'&&path.isAbsolute(dataDir))await fs.rm(path.join(dataDir,'git',project),{recursive:true,force:true})}
// deleteUser: CE fires it when an account is deleted (UserDeleter), with the user's id; it never throws.
export default {promises:{projectExpired:createProjectMetadataExpiry({collection:getCollectionInternal,removeGitCopy}),deleteUser:createAgentUserDeletion({collection:getCollectionInternal,log:(fields,message)=>logger.warn(fields,message)})}}
