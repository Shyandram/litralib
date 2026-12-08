// SPDX-License-Identifier: AGPL-3.0-only
// Existing bibliography schema/defaults; shared native services retain the lock/write boundary.
const {z}=require('@overleaf/validation-tools')
const {createNativeProtocol,createNativeEndpoints}=require('./native-services.cjs')
const {transactionRequestDigest}=require('./shared/audit/transaction-identity.mjs')
const {prepareGuardedReplacement,validateTransactionRequest}=require('./shared/audit/project-guard.mjs')
const protocol=createNativeProtocol({requestDigest:transactionRequestDigest,validateRequest:validateTransactionRequest,prepare:prepareGuardedReplacement})
const objectId=z.string().regex(/^[a-f0-9]{24}$/),operationId=z.string().uuid(),sha=z.string().regex(/^[a-f0-9]{64}$/)
const transactionSchema=z.object({params:z.object({project_id:objectId}),body:z.strictObject({operationId,userId:objectId,documentId:objectId,kind:z.enum(['apply','undo']),manifestRevision:sha,documents:z.array(z.strictObject({id:objectId,version:z.number().int().nonnegative(),hash:sha})).min(1).max(80),entry:z.strictObject({key:z.string().min(1).max(256),from:z.number().int().nonnegative().max(512*1024),before:z.string().max(16384),after:z.string().max(16384),variant:z.enum(['metadata','local'])})})})
module.exports=createNativeEndpoints({protocol,transactionSchema})
