// SPDX-License-Identifier: AGPL-3.0-only
import {sourceVisibility} from './source-visibility'
import {indexedGroupEnd} from './source-group-boundaries'
import {resolveTexPath} from './lattice/context/latex-text'
import type {SourceIndex} from './source-context'
const space=(text:string,at:number)=>{while(/\s/.test(text[at]||'')&&at<text.length)at++;return at}
const escaped=(text:string,at:number)=>{let count=0;while(at>0&&text[--at]==='\\')count++;return count%2===1}
function argument(text:string,at:number){
  at=space(text,at)
  if(text[at]==='['){const end=indexedGroupEnd(text,at,'[',']');if(!end)return null;at=space(text,end)}
  const end=indexedGroupEnd(text,at);return text[at]==='{'&&end?{from:at+1,to:end-1,end}:null
}
export function highlightPreamble(source:string){
  const visible=sourceVisibility(source).visible,body=[...visible.matchAll(/\\begin\s*\{document\}/g)].find(match=>!escaped(visible,match.index))?.index??visible.length,preamble=visible.slice(0,body)
  let declared=false
  for(const match of preamble.matchAll(/\\(?:usepackage|RequirePackage)(?![A-Za-z@])/g)){
    if(escaped(preamble,match.index))continue
    const value=argument(preamble,match.index+match[0].length)
    if(value&&preamble.slice(value.from,value.to).split(',').map(name=>name.trim()).includes('xcolor'))declared=true
  }
  const classes=[...preamble.matchAll(/\\documentclass(?![A-Za-z@])/g)].filter(match=>!escaped(preamble,match.index))
  const found=classes.length===1?classes[0]:null,value=found?argument(preamble,found.index+found[0].length):null
  const insertion=found&&value&&body<visible.length&&!preamble.slice(0,found.index).trim()&&/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(preamble.slice(value.from,value.to).trim())?body:null
  return{declared,insertion,body,preamble}
}
export function highlightPackageContext(index:SourceIndex){
  const documents=index.documents.filter(document=>/\.tex$/i.test(document.path)),root=documents.find(document=>document.id===index.rootDocumentId)||null,byPath=new Map(documents.map(document=>[document.path,document])),limited=[...index.limited]
  let declared=false;const seen=new Set<string>(),proof:Array<[string,string,string]>=[]
  function walk(path:string,depth:number){
    if(seen.has(path))return
    if(depth>8){limited.push('Preamble include depth is incomplete.');return}
    seen.add(path);const document=byPath.get(path)
    if(!document){limited.push('A preamble source is unavailable.');return}
    const info=highlightPreamble(document.text);declared ||= info.declared;proof.push([document.id,document.path,info.preamble])
    for(const match of info.preamble.matchAll(/\\(?:input|include)\{([^}]*)\}/g)){
      if(escaped(info.preamble,match.index))continue
      const target=resolveTexPath(match[1],documents.map(document=>document.path),root?.path||'')
      if(target)walk(target,depth+1);else limited.push('A preamble input could not be read.')
    }
  }
  if(root)walk(root.path,0)
  return{root,declared,signature:JSON.stringify([root?.id||null,proof]),limited:[...new Set(limited)].slice(0,64)}
}
