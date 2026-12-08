// SPDX-License-Identifier: AGPL-3.0-only
import {scanFigureInventory,type FigureUse} from './lattice/figures/figure-inventory'
import type {SourceIndex,FigureAsset,Definition} from './source-context'
export type NativeFigureUse=FigureUse&{id:string;definition:Definition;file:FigureAsset|null}
export type FigureReport={revision:string;uses:NativeFigureUse[];assets:FigureAsset[];limited:string[]}
export function buildFigureInventory(index:SourceIndex):FigureReport{
  const notes=new Set(index.limited),sources:Record<string,string>=Object.create(null),docs=new Map<string,SourceIndex['documents'][number]>()
  const excluded=(path:string)=>path.split('/').includes('.research')
  const assets=(index.assets||[]).filter(asset=>!excluded(asset.path)),paths=assets.map(asset=>asset.path)
  if(!index.assets)notes.add('Figure file metadata is unavailable in this snapshot.')
  let commands=0,graphics=0
  for(const doc of index.documents.filter(doc=>/\.tex$/i.test(doc.path)&&!excluded(doc.path)).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)){
    const count=[...doc.text.matchAll(/\\(?:includegraphics|label|[A-Za-z]*ref)\b/g)].length,hits=[...doc.text.matchAll(/\\includegraphics\b/g)].length
    if(commands+count>10000||graphics+hits>500){notes.add('Figure scan omitted '+doc.path+': limit of500 graphics commands or10000 label/reference commands reached.');continue}
    commands+=count;graphics+=hits;sources[doc.path]=doc.text;docs.set(doc.path,doc)
  }
  const result=scanFigureInventory(sources,paths)
  for(const path of result.limited)notes.add('Static figure coverage is limited in '+path)
  const uses=result.uses.map((use,n)=>{const doc=docs.get(use.source)!;return{...use,id:doc.id+':'+use.from+':'+n,file:assets.find(file=>file.path===use.asset)||null,definition:{...doc,offset:use.from,line:use.line,title:use.raw,detail:'Graphics argument'}}})
  return{revision:index.revision,uses,assets,limited:[...notes].slice(0,64)}
}
