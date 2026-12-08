// SPDX-License-Identifier: AGPL-3.0-only
import { AuditStoreError } from './store.mjs'
export function createAuditRequestReader({parseReq,z}){
  const schema=z.object({params:z.object({Project_id:z.string().regex(/^[a-f0-9]{24}$/i)}),body:z.unknown().optional()})
  return req=>{try{return parseReq(req,schema)}catch{throw new AuditStoreError(400)}}
}
