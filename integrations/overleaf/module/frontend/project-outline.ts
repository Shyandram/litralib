// SPDX-License-Identifier: AGPL-3.0-only
// Native project adapter around the pinned original Lattice outline and numbering.
import {parseProjectOutline,outlineNumbers,type OutlineNode} from './lattice/outline/latex-outline'
import {sourceVisibility} from './source-visibility'
import type {Definition,SourceIndex} from './source-context'
export type ProjectOutlineEntry = {id:string;title:string;level:number;depth:number;number:string;starred?:true;appendix?:true;definition:Definition}
export type ProjectOutlineReport = {root:{id:string;path:string}|null;projectRoot:boolean;documents:Array<{id:string;path:string}>;entries:ProjectOutlineEntry[];limited:string[];revision:string}
export function buildProjectOutline(index:SourceIndex,chosenRoot?:string):ProjectOutlineReport {
  const limited=new Set<string>(),note=(message:string)=>{
    if(limited.size<63)limited.add(message.slice(0,400));else limited.add('Additional outline coverage limits were omitted.')
  }
  index.limited.forEach(note)
  const documents=index.documents.filter(document=>/\.tex$/i.test(document.path))
  const rootId=chosenRoot===undefined?index.rootDocumentId:chosenRoot,root=documents.find(document=>document.id===rootId)
  const report:ProjectOutlineReport={root:root?{id:root.id,path:root.path}:null,projectRoot:chosenRoot===undefined,documents:documents.map(({id,path})=>({id,path})),entries:[],limited:[],revision:index.revision}
  if(!root){note('The main document is unavailable. Choose an outline starting file.');return{...report,limited:[...limited]}}
  const sources:Record<string,string>=Object.create(null),byPath=new Map(documents.map(document=>[document.path,document]))
  for(const document of documents){const visibility=sourceVisibility(document.text);sources[document.path]=visibility.visible;if(visibility.limited)note('Incomplete source visibility: '+document.path)}
  const nodes=parseProjectOutline(root.path,sources,documents.map(document=>document.path),{maxDepth:8,maxNodes:2000,maxVisits:256,maxEvents:20000,onLimit:note}),numbers=outlineNumbers(nodes)
  const walk=(nodes:OutlineNode[],depth:number)=>{
    for(const node of nodes){
      const document=byPath.get(node.path)
      if(!document||!Number.isInteger(node.offset)||node.offset<0||node.offset>=document.text.length){note('An outline source location could not be resolved.');continue}
      if(node.title.length>320)note('Some long outline titles were shortened.')
      report.entries.push({id:node.id,title:node.title.slice(0,320),level:node.level,depth,number:numbers.get(node.id)||'',...(node.starred?{starred:true}:{}),...(node.appendix?{appendix:true}:{}),definition:{id:document.id,path:document.path,offset:node.offset,line:node.line,title:node.title.slice(0,320),detail:'Section',text:document.text,version:document.version}})
      walk(node.children,depth+1)
    }
  }
  walk(nodes,0)
  report.limited=[...limited]
  return report
}
