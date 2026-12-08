// SPDX-License-Identifier: AGPL-3.0-only
// Native Mongo holds private patch intents/proofs, never full manuscript snapshots.
import {figureUndoRecord,validateFigureRequest,figureRequestDigest} from './planner.mjs'
export class FigureStoreError extends Error{
  constructor(status=502,message){super(message||({400:'Choose a valid saved figure replacement.',403:'Native project writer access is required.',409:'Saved figure operations changed. Refresh before continuing.',413:'Saved figure history is full. Undo completed replacements before saving another.',502:'Save outcome is uncertain. Refresh saved figure operations before continuing.'}[status]||'Figure operations are unavailable. Refresh before continuing.'));this.status=status}
}
export const fail=(status,message)=>{throw new FigureStoreError(status,message)}
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/.test(value)
const revision=value=>Number.isSafeInteger(value)&&value>=0
const planId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value)
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
const MAX=8*1024*1024
export const unresolved=row=>row.plans.some(plan=>plan.files.some(file=>['pending','unknown'].includes(file.operation?.phase)))
function scopeOf(scope){if(!id(scope?.userId)||!id(scope?.projectId))fail(400);return{_id:scope.userId+':'+scope.projectId,owner:scope.userId,project:scope.projectId}}
function valid(row,scope){
  if(row.schema!==1||row._id!==scope._id||row.owner!==scope.owner||row.project!==scope.project||!revision(row.revision)||!Array.isArray(row.plans)||row.plans.length>5)fail(502)
  const ids=new Set()
  try{for(const plan of row.plans){
    if(!planId(plan.id)||ids.has(plan.id)||!Number.isFinite(Date.parse(plan.createdAt))||!Array.isArray(plan.files)||!plan.files.length||plan.files.length>80)fail(502);ids.add(plan.id)
    const documents=new Set()
    for(const file of plan.files){
      if(documents.has(file.documentId)||!['preview','applied','undone','conflict'].includes(file.state))fail(502);documents.add(file.documentId)
      validateFigureRequest({operationId:'00000000-0000-4000-8000-000000000001',userId:row.owner,documentId:file.documentId,kind:'undo',variant:'figure',manifestRevision:plan.manifestRevision,documents:plan.vector,saved:figureUndoRecord(file)})
      if(file.operation){const op=file.operation;if(!uuid(op.id)||!['apply','undo'].includes(op.kind)||!['pending','unknown','applied','undone','conflict'].includes(op.phase)||op.request.userId!==row.owner||op.request.documentId!==file.documentId||op.request.operationId!==op.id||op.request.kind!==op.kind||figureRequestDigest(row.project,op.request)!==op.requestDigest)fail(502)}
    }
  }}catch{fail(502)}
}
export function createFigureStore({collection,authorize,documentBytes=value=>Buffer.byteLength(JSON.stringify(value)),now=Date.now}){
  const options={writeConcern:{w:'majority',j:true,wtimeoutMS:5000},maxTimeMS:5000}
  const view=row=>({revision:row.revision,plans:structuredClone(row.plans)})
  async function check(scope,write=false){scopeOf(scope);if(!await authorize(scope,{write}))fail(403)}
  function bound(row){const size=documentBytes(row),json=Buffer.byteLength(JSON.stringify(row));if(!Number.isSafeInteger(size)||size<0||size+4096>MAX||json+4096>MAX)fail(413)}
  async function load(scope){let row;try{row=await collection.findOne(scope,{maxTimeMS:5000})}catch{fail(502)}if(!row)return{...scope,schema:1,revision:0,plans:[]};valid(row,scope);bound(row);return row}
  return{
    check,
    async read(scope){await check(scope);const row=await load(scopeOf(scope));await check(scope);return view(row)},
    async mutate(scope,expectedRevision,change){
      if(!revision(expectedRevision)||typeof change!=='function')fail(400)
      await check(scope,true);const identity=scopeOf(scope),current=await load(identity)
      if(current.revision!==expectedRevision)fail(409)
      const next=structuredClone(current);change(next);next.revision++;next.updatedAt=new Date(now()).toISOString();valid(next,identity);bound(next)
      await check(scope,true)
      try{
        if(current.revision===0)await collection.insertOne(next,options)
        else{const result=await collection.replaceOne({...identity,revision:current.revision},next,options);if(result.matchedCount!==1)fail(409)}
      }catch(error){if(error instanceof FigureStoreError)throw error;if(error.code===11000)fail(409);fail(502)}
      return view(next)
    },
  }
}
