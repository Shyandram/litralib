// SPDX-License-Identifier: AGPL-3.0-only
// Shared exact request identity for durable web intents and native receipts.
import {createHash} from 'node:crypto'
const digest=value=>createHash('sha256').update(value).digest('hex')
export const transactionRequestDigest=(projectId,request)=>digest(JSON.stringify({projectId,userId:request.userId,documentId:request.documentId,operationId:request.operationId,kind:request.kind,manifestRevision:request.manifestRevision,documents:[...request.documents].sort((a,b)=>a.id.localeCompare(b.id)).map(({id,version,hash})=>({id,version,hash})),entry:{key:request.entry.key,from:request.entry.from,before:request.entry.before,after:request.entry.after,variant:request.entry.variant}}))
