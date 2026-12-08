// SPDX-License-Identifier: AGPL-3.0-only
import {Transaction,type Text} from '@codemirror/state'
import {EditorView} from '@codemirror/view'
import {isolateHistory} from '@codemirror/commands'
import getMeta from '@/utils/meta'
import {sourceBridge,sourceViewIdentity} from './source-registry'
import {scanHighlights,planHighlight,MAX_HIGHLIGHT_SOURCE} from './highlight-core'
const frames=new WeakMap<EditorView,{doc:Text;text:string;scan:ReturnType<typeof scanHighlights>}>()
export function highlightFrame(view:EditorView){
  const old=frames.get(view)
  if(old?.doc===view.state.doc)return old
  const text=view.state.doc.length<=MAX_HIGHLIGHT_SOURCE?view.state.doc.toString():''
  const frame={doc:view.state.doc,text,scan:scanHighlights(text)};frames.set(view,frame);return frame
}
export function captureHighlight(view:EditorView){
  if(view.composing)throw Error('Finish the current input before opening highlights.')
  const identity=sourceViewIdentity(view),bridge=identity&&sourceBridge(identity.projectId),userId=getMeta('ol-user')?.id
  if(!identity?.tex||!bridge||!view.dom.isConnected)throw Error('Open a TeX source document before using highlights.')
  if(typeof userId!=='string'||!/^[a-f0-9]{24}$/i.test(userId))throw Error('Sign in to Writer again before using highlights.')
  const frame=highlightFrame(view)
  if(view.state.doc.length>MAX_HIGHLIGHT_SOURCE)throw Error('Highlight tools support source documents up to 512K characters.')
  return{view,identity,bridge,userId,frame,selection:view.state.selection,rootId:bridge.rootDocumentId()}
}
export type HighlightCapture=ReturnType<typeof captureHighlight>
export function highlightWritable(capture:HighlightCapture){return !capture.view.state.readOnly&&capture.view.state.facet(EditorView.editable)!==false}
export function assertHighlightScope(capture:HighlightCapture){
  const {view}=capture,identity=sourceViewIdentity(view)
  if(!view.dom.isConnected||identity?.projectId!==capture.identity.projectId||identity?.docId!==capture.identity.docId||sourceBridge(capture.identity.projectId)!==capture.bridge||getMeta('ol-user')?.id!==capture.userId)throw Error('The paper or account changed. Reopen highlights.')
}
export function assertHighlightCurrent(capture:HighlightCapture,write=false){
  assertHighlightScope(capture)
  const {view}=capture
  if(view.state.doc!==capture.frame.doc||!view.state.selection.eq(capture.selection))throw Error('The selected source changed. Refresh the selection before highlighting.')
  if(capture.bridge.rootDocumentId()!==capture.rootId)throw Error('The main document changed. Refresh the selection before highlighting.')
  if(view.composing)throw Error('Finish the current input before highlighting.')
  if(write&&(!highlightWritable(capture)||capture.selection.ranges.length!==1))throw Error('Writer access and one source selection are required to change highlights.')
}
export function applyCapturedHighlight(capture:HighlightCapture,{action,color,addPackage=false}:{action:'apply'|'remove';color?:string;addPackage?:boolean}){
  assertHighlightCurrent(capture,true)
  if(addPackage&&capture.identity.docId!==capture.rootId)throw Error('Add xcolor in the main document before highlighting this file.')
  const range=capture.selection.main,plan=planHighlight({source:capture.frame.text,from:range.from,to:range.to,action,color,addPackage})
  capture.view.dispatch({...plan,annotations:[Transaction.userEvent.of('input.writer-highlight'),isolateHistory.of('full')],scrollIntoView:true})
}
export function selectCapturedHighlight(capture:HighlightCapture,from:number,to:number){
  assertHighlightCurrent(capture)
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<from||to>capture.frame.text.length)throw Error('This source location is unavailable. Refresh highlights.')
  capture.view.dispatch({selection:{anchor:from,head:to},scrollIntoView:true})
}
