// SPDX-License-Identifier: AGPL-3.0-only
import {createHash,randomBytes} from 'node:crypto'
import {templateItems,templatePath} from './template-fields.mjs'
import {deadlineInstant} from './lattice/deadline-time.mjs'
export class ChecklistError extends Error{constructor(status,message){super(message);this.status=status}}
export const fail=(status,message='The submission checklist is unavailable. Refresh before trying again.')=>{throw new ChecklistError(status,message)}
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value)
const strict=(value,keys)=>plain(value)&&Object.keys(value).every(key=>keys.includes(key))
const bad=()=>fail(400,'Choose valid checklist settings or a current material.')
export const validId=value=>typeof value==='string'&&/^[a-f0-9]{24}$/.test(value)
const itemId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value)
export const validRevision=value=>value==='0'||typeof value==='string'&&/^[a-f0-9]{32}$/.test(value)
const text=(value,max,required=false)=>{if(typeof value!=='string'||value.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)||required&&!value.trim())bad();return value.trim()}
const budget=value=>{if(value!==null&&(!Number.isSafeInteger(value)||value<0||value>10000000))bad();return value}
export const empty=()=>({revision:'0',settings:{wordBudget:null,pageBudget:null,deadline:null},items:[]})
function settings(value){
  if(!strict(value,['wordBudget','pageBudget','deadline']))bad()
  let deadline=null
  if(value.deadline!==null){const d=value.deadline;if(!strict(d,['venue','kind','due'])||!['abstract','paper','rebuttal'].includes(d.kind)||typeof d.due!=='string'||!/^[2-9][0-9]{3}-/.test(d.due)||deadlineInstant(d.due)===null)bad();deadline={venue:text(d.venue,160),kind:d.kind,due:d.due}}
  return{wordBudget:budget(value.wordBudget),pageBudget:budget(value.pageBudget),deadline}
}
function requirement(value){
  const source=text(value??'',2048)
  if(/^(?:javascript|data|vbscript|file|blob|about):/i.test(source))bad()
  if(/^https?:/i.test(source)||/^[a-z][a-z0-9+.-]*:\/\//i.test(source)){
    let url;try{url=new URL(source)}catch{bad()}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)bad()
  }
  return source
}
function checkedDay(value){if(value===undefined||value==='')return undefined;if(typeof value!=='string'||!/^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)||deadlineInstant(value+'T00:00')===null)bad();return value}
export function sourceState(snapshot,items=[]){
  if(!snapshot||typeof snapshot.revision!=='string'||!Array.isArray(snapshot.documents)||snapshot.documents.length>80||!Array.isArray(snapshot.limited))fail(502)
  const fileStats=Object.create(null),documents=[]
  for(const doc of snapshot.documents){
    if(!validId(doc?.id)||typeof doc.path!=='string'||!Number.isSafeInteger(doc.version)||doc.version<0||typeof doc.text!=='string'||! /\.(tex|bib|md)$/i.test(doc.path))fail(502)
    const revision=doc.id+':'+doc.version+':'+createHash('sha256').update(doc.text).digest('hex')
    fileStats[doc.id]={exists:true,revision};documents.push({id:doc.id,path:doc.path})
  }
  for(const item of items)if(item.file&&!fileStats[item.file]&&snapshot.limited.length===0)fileStats[item.file]={exists:false,revision:''}
  return{sourceRevision:snapshot.revision,limited:snapshot.limited,documents,fileStats}
}
export function applyChecklistAction(current,action,snapshot,{now=Date.now,newId=()=>randomBytes(16).toString('hex')}={}){
  if(!plain(action)||typeof action.type!=='string')bad()
  const next=structuredClone(current)
  if(action.type==='settings'){
    if(!strict(action,['type','wordBudget','pageBudget','deadline']))bad();const{type,...value}=action;next.settings=settings(value)
  }else if(action.type==='template'){
    if(!strict(action,['type','items']))bad();let lines;try{lines=templateItems(action.items)}catch{bad()}
    sourceState(snapshot);const titles=new Set(next.items.map(item=>item.title));for(const line of lines){if(titles.has(line.title))continue;titles.add(line.title);const match=line.file?snapshot.documents.find(doc=>doc.path===line.file):null;next.items.push({id:newId(),title:line.title,status:'todo',...(line.source?{source:line.source}:{}),...(match?{file:match.id,filePath:match.path}:line.file?{requiredPath:line.file}:{})})}
    if(next.items.length>100)fail(413,'The checklist supports up to100 materials.');
  }else if(action.type==='add'){
    if(!strict(action,['type','title']))bad();if(next.items.length>=100)fail(413,'The checklist supports up to100 materials.')
    next.items.push({id:newId(),title:text(action.title,160,true),status:'todo'})
  }else{
    if(!itemId(action.id))bad();const at=next.items.findIndex(item=>item.id===action.id);if(at<0)fail(409,'This material changed. Refresh the checklist.')
    const previous=next.items[at]
    if(action.type==='delete'){
      if(!strict(action,['type','id']))bad();next.items.splice(at,1)
    }else if(action.type==='confirm'){
      if(!strict(action,['type','id']))bad()
      if(previous.requiredPath)fail(409,'Resolve or explicitly remove the template source link before confirming.')
      const stat=previous.file?sourceState(snapshot).fileStats[previous.file]:null
      if(previous.file&&!stat?.exists)fail(409,'The linked source is missing or unread. Refresh before confirming.')
      next.items[at]={...previous,status:'confirmed',confirmedAt:new Date(now()).toISOString(),...(stat?{confirmedRevision:stat.revision}:{})}
    }else if(action.type==='update'){
      if(!strict(action,['type','id','title','file','owner','source','sourceChecked','requiredPath','status'])||!['todo','review'].includes(action.status)||action.file!==undefined&&action.file!==''&&!validId(action.file))bad()
      const file=action.file||undefined
      if(action.requiredPath!==undefined&&(file||action.requiredPath!==previous.requiredPath))bad()
      const source=requirement(action.source),sourceChecked=checkedDay(action.sourceChecked);if(sourceChecked&&!source)bad()
      if(file&&!sourceState(snapshot).fileStats[file]?.exists&&file!==previous.file)fail(409,'Choose a currently indexed source document.')
      next.items[at]={id:previous.id,title:text(action.title,160,true),status:action.status,owner:text(action.owner??'',80),source,...(sourceChecked?{sourceChecked}:{}),...(action.requiredPath?{requiredPath:action.requiredPath}:{}),...(file?{file,filePath:snapshot.documents.find(doc=>doc.id===file)?.path||previous.filePath}:{} )}
    }else bad()
  }
  next.revision=newId();return next
}
export function checklistView(row,snapshot){return{...structuredClone(row),...sourceState(snapshot,row.items)}}
export function validateStored(row){
  if(!plain(row)||!validRevision(row.revision)||row.revision==='0'||!Array.isArray(row.items)||row.items.length>100)fail(502)
  try{settings(row.settings);const ids=new Set();for(const item of row.items){if(!itemId(item.id)||ids.has(item.id)||!['todo','review','confirmed'].includes(item.status)||item.file!==undefined&&!validId(item.file)||item.confirmedRevision!==undefined&&(typeof item.confirmedRevision!=='string'||!/^[a-f0-9]{24}:\d+:[a-f0-9]{64}$/.test(item.confirmedRevision)))bad();ids.add(item.id);text(item.title,160,true);text(item.owner??'',80);requirement(item.source);checkedDay(item.sourceChecked);if(item.sourceChecked&&!item.source)bad();if(item.requiredPath!==undefined){templatePath(item.requiredPath);if(item.file||item.status==='confirmed')bad()}}}catch{fail(502)}
}
