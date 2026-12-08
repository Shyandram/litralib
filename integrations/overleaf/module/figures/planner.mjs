// SPDX-License-Identifier: AGPL-3.0-only
// Actual Lattice graphics-argument planning, constrained by complete native metadata/source vectors.
import {createHash} from 'node:crypto'
import {scanFigureInventory,figureReplacement,figureArgument,isFigureAsset} from './lattice/figures/figure-inventory.mjs'
const MAX_DOC=512*1024,MAX_TOTAL=4*1024*1024,MAX_GRAPHICS=500
const hash=value=>createHash('sha256').update(value).digest('hex')
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/.test(value)
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const version=value=>Number.isSafeInteger(value)&&value>=0
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)
const only=(value,keys)=>object(value)&&Object.keys(value).every(key=>keys.includes(key))
export class FigurePlanError extends Error{
  constructor(status=409){super(status===503?'Figure planning is busy. Retry shortly.':status===400?'Invalid figure replacement.':status===413?'Figure replacement exceeds the supported source or usage limits.':status===422?'Complete literal figure coverage and a current project image are required.':'The project source or figure files changed. Refresh and preview again.');this.status=status}
}
const fail=status=>{throw new FigurePlanError(status)}
const excluded=value=>value.split('/').includes('.research')
function path(value){return typeof value==='string'&&value.length>0&&value.length<=8192&&!/[\x00-\x1f\x7f\\]/.test(value)&&value.split('/').every(part=>part&&part!=='.'&&part!=='..')}
function targetPath(value){if(!path(value)||excluded(value)||!isFigureAsset(value)||/[{}%#]/.test(value))fail(422);return value}
function selectorOf(value){if(!only(value,['kind','value'])||!['asset','raw'].includes(value.kind)||typeof value.value!=='string'||!value.value||value.value.length>8192||/[\x00\x7f]/.test(value.value))fail(400);return value}
function checked(manifest,snapshots){
  if(!object(manifest)||!id(manifest.projectId)||!sha(manifest.revision)||!Array.isArray(manifest.documents)||!Array.isArray(manifest.assets)||!Array.isArray(manifest.limited))fail(422)
  if(manifest.limited.length)fail(422)
  const body={documents:manifest.documents,assets:manifest.assets,limited:manifest.limited}
  if(hash(JSON.stringify(body))!==manifest.revision)fail(409)
  if(manifest.documents.length<1||manifest.documents.length>80||manifest.assets.length>500||Buffer.byteLength(JSON.stringify(body))>256*1024)fail(413)
  const ids=new Set(),paths=new Set()
  for(const meta of manifest.documents){if(!only(meta,['id','path'])||!id(meta.id)||!path(meta.path)||!(/\.tex$/i.test(meta.path)||manifest.assets.some(asset=>asset.kind==='doc'&&asset.id===meta.id&&asset.path===meta.path))||excluded(meta.path)||ids.has(meta.id)||paths.has(meta.path))fail(422);ids.add(meta.id);paths.add(meta.path)}
  const assetIds=new Set(),assetPaths=new Set()
  for(const asset of manifest.assets){
    const doc=manifest.documents.find(meta=>meta.id===asset.id&&meta.path===asset.path),shared=asset.kind==='doc'&&doc
    if(!only(asset,['id','path','kind','hash','rev'])||!id(asset.id)||!path(asset.path)||!isFigureAsset(asset.path)||excluded(asset.path)||!['file','doc'].includes(asset.kind)||asset.hash!==null&&(typeof asset.hash!=='string'||!/^[a-f0-9]{40}$/.test(asset.hash))||asset.rev!==null&&!version(asset.rev)||!shared&&(ids.has(asset.id)||paths.has(asset.path))||asset.kind==='doc'&&!doc||assetIds.has(asset.id)||assetPaths.has(asset.path))fail(422)
    assetIds.add(asset.id);assetPaths.add(asset.path)
  }
  if(!Array.isArray(snapshots)||snapshots.length!==manifest.documents.length)fail(409)
  let bytes=0,commands=0,graphics=0
  const documents=new Map(),sources=Object.create(null)
  for(const meta of manifest.documents){
    const matches=snapshots.filter(doc=>doc?.id===meta.id);if(matches.length!==1)fail(409);const doc=matches[0]
    if(doc.path!==meta.path||!version(doc.version)||typeof doc.text!=='string')fail(409)
    const size=Buffer.byteLength(doc.text);if(size>MAX_DOC||(bytes+=size)>MAX_TOTAL)fail(413)
    if(/\.tex$/i.test(doc.path))for(const match of doc.text.matchAll(/\\(?:includegraphics|label|[A-Za-z]*ref)\b/g)){if(++commands>10000)fail(413);if(match[0]==='\\includegraphics'&&++graphics>MAX_GRAPHICS)fail(413)}
    documents.set(doc.id,doc);if(/\.tex$/i.test(doc.path))sources[doc.path]=doc.text
  }
  const vector=manifest.documents.map(meta=>{const doc=documents.get(meta.id);return{id:doc.id,version:doc.version,hash:hash(doc.text)}})
  return{documents,sources,vector,paths:manifest.assets.map(asset=>asset.path)}
}
export function figureUndoRecord(file){
  return{documentId:file.documentId,path:file.path,sourceVersion:file.sourceVersion,beforeDocumentHash:file.beforeDocumentHash,afterDocumentHash:file.afterDocumentHash,target:file.target,changes:structuredClone(file.changes)}
}
export function createFigurePlan({manifest,snapshots,selector,target}){
  selectorOf(selector);targetPath(target)
  const state=checked(manifest,snapshots)
  if(!manifest.assets.some(asset=>asset.path===target)||selector.kind==='asset'&&selector.value===target)fail(422)
  const inventory=scanFigureInventory(state.sources,state.paths)
  const uses=inventory.uses.filter(use=>selector.kind==='asset'?use.asset===selector.value:!use.asset&&use.raw===selector.value)
  if(!uses.length||uses.some(use=>use.dynamic))fail(422)
  let edits;try{edits=figureReplacement(state.sources,uses,target)}catch{fail(422)}
  const files=edits.map(edit=>{
    const doc=snapshots.find(doc=>doc.path===edit.path)
    if(Buffer.byteLength(edit.after)>MAX_DOC)fail(413)
    const changes=uses.filter(use=>use.source===edit.path).sort((a,b)=>a.from-b.from).map(use=>({from:use.from,to:use.to,before:use.raw,after:figureArgument(target)}))
    return{documentId:doc.id,path:doc.path,sourceVersion:doc.version,beforeDocumentHash:hash(edit.before),afterDocumentHash:hash(edit.after),target,changes,before:edit.before,after:edit.after}
  })
  return{manifestRevision:manifest.revision,documents:state.vector,selector:structuredClone(selector),target,uses:uses.length,files}
}
function savedFile(saved){
  if(!object(saved)||!id(saved.documentId)||!path(saved.path)||!/\.tex$/i.test(saved.path)||excluded(saved.path)||!version(saved.sourceVersion)||!sha(saved.beforeDocumentHash)||!sha(saved.afterDocumentHash)||!Array.isArray(saved.changes)||!saved.changes.length||saved.changes.length>MAX_GRAPHICS)fail(400)
  targetPath(saved.target);let previousEnd=0,size=0
  for(const change of saved.changes){
    if(!only(change,['from','to','before','after'])||!version(change.from)||!version(change.to)||change.from<previousEnd||change.to<=change.from||typeof change.before!=='string'||change.before.length!==change.to-change.from||change.after!==figureArgument(saved.target))fail(400)
    const literal=change.before.trim().replace(/^\\detokenize\{([^{}]*)\}$/,'$1')
    if(!literal||/[\\#{}]/.test(literal)||/^https?:/.test(literal))fail(422)
    if((size+=Buffer.byteLength(change.before)+Buffer.byteLength(change.after))>2*MAX_DOC)fail(413)
    previousEnd=change.to
  }
}
export function undoFigureFile({manifest,snapshots,saved}){
  savedFile(saved);const state=checked(manifest,snapshots),current=state.documents.get(saved.documentId)
  if(!current||current.path!==saved.path||current.version<=saved.sourceVersion||hash(current.text)!==saved.afterDocumentHash)fail(409)
  let delta=0
  const inverse=saved.changes.map(change=>{const from=change.from+delta;delta+=change.after.length-change.before.length;if(current.text.slice(from,from+change.after.length)!==change.after)fail(409);return{from,to:from+change.after.length,text:change.before}})
  let before=current.text
  for(const change of [...inverse].reverse())before=before.slice(0,change.from)+change.text+before.slice(change.to)
  if(Buffer.byteLength(before)>MAX_DOC||hash(before)!==saved.beforeDocumentHash)fail(409)
  const sources={...state.sources,[saved.path]:before},original=scanFigureInventory(sources,state.paths).uses.filter(use=>use.source===saved.path)
  const uses=saved.changes.map(change=>{const use=original.find(use=>use.from===change.from&&use.to===change.to&&use.raw===change.before);if(!use)fail(422);return use})
  let replay;try{replay=figureReplacement(sources,uses,saved.target)}catch{fail(422)}
  if(replay.length!==1||replay[0].after!==current.text)fail(422)
  return{documentId:current.id,expectedVersion:current.version,newLines:before.split('\n'),beforeDocumentHash:saved.afterDocumentHash,afterDocumentHash:saved.beforeDocumentHash}
}
export function validateFigureRequest(request){
  const fields=['operationId','userId','documentId','kind','variant','manifestRevision','documents','expectedAfterHash',...(request?.kind==='apply'?['selector','target']:['saved'])]
  if(!only(request,fields)||typeof request.operationId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request.operationId)||!id(request.userId)||!id(request.documentId)||!['apply','undo'].includes(request.kind)||request.variant!=='figure'||!sha(request.manifestRevision)||!Array.isArray(request.documents)||!request.documents.length||request.documents.length>80)fail(400)
  if(request.expectedAfterHash!==undefined&&!sha(request.expectedAfterHash))fail(400)
  const ids=new Set();for(const doc of request.documents){if(!only(doc,['id','version','hash'])||!id(doc.id)||!version(doc.version)||!sha(doc.hash)||ids.has(doc.id))fail(400);ids.add(doc.id)}
  if(!ids.has(request.documentId))fail(400)
  if(request.kind==='apply'){selectorOf(request.selector);targetPath(request.target)}
  else{if(!only(request.saved,['documentId','path','sourceVersion','beforeDocumentHash','afterDocumentHash','target','changes']))fail(400);savedFile(request.saved);if(request.documentId!==request.saved.documentId)fail(400)}
}
export function prepareFigureTransaction({manifest,snapshots,request}){
  validateFigureRequest(request);const state=checked(manifest,snapshots)
  if(manifest.revision!==request.manifestRevision||state.vector.length!==request.documents.length)fail(409)
  for(const doc of state.vector){const expected=request.documents.find(entry=>entry.id===doc.id);if(!expected||expected.version!==doc.version||expected.hash!==doc.hash)fail(409)}
  let plan
  if(request.kind==='undo')plan=undoFigureFile({manifest,snapshots,saved:request.saved})
  else{const proposed=createFigurePlan({manifest,snapshots,selector:request.selector,target:request.target}),file=proposed.files.find(file=>file.documentId===request.documentId);if(!file)fail(422);plan={documentId:file.documentId,expectedVersion:file.sourceVersion,newLines:file.after.split('\n'),beforeDocumentHash:file.beforeDocumentHash,afterDocumentHash:file.afterDocumentHash}}
  if(request.expectedAfterHash!==undefined&&plan.afterDocumentHash!==request.expectedAfterHash)fail(409)
  return{...plan,userId:request.userId,operationId:request.operationId}
}
export function figureRequestDigest(projectId,request){
  validateFigureRequest(request)
  return hash(JSON.stringify({projectId,operationId:request.operationId,userId:request.userId,documentId:request.documentId,kind:request.kind,variant:request.variant,manifestRevision:request.manifestRevision,documents:[...request.documents].sort((a,b)=>a.id.localeCompare(b.id)),...(request.expectedAfterHash?{expectedAfterHash:request.expectedAfterHash}:{}),...(request.kind==='apply'?{selector:request.selector,target:request.target}:{saved:request.saved})}))
}
