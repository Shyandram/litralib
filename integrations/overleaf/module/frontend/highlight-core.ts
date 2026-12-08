// SPDX-License-Identifier: AGPL-3.0-only
// Native host guards around original Lattice highlight spans/wrappers/edits.
import {latexHighlights,highlightAround,highlightOpening,removeHighlight,recolorHighlight,type LatexHighlight} from './lattice/highlights/latex-highlights'
import {wrapRange,type TextEdit} from './lattice/highlights/latex-edits'
import {protectedLatexSpans} from './lattice/highlights/latex-protected'
import {sourceVisibility} from './source-visibility'
import {highlightPreamble} from './highlight-package-context'
export const MAX_HIGHLIGHT_SOURCE=512*1024
export function scanHighlights(source:string){
  if(source.length>MAX_HIGHLIGHT_SOURCE)return{marks:[] as LatexHighlight[],visible:'',limited:['Highlight tools are limited to 512K source characters.']}
  const visibility=sourceVisibility(source),found=latexHighlights(visibility.visible),limited=[]
  if(visibility.limited)limited.push('Some source regions could not be read.')
  if(found.length>2000)limited.push('Only the first 2000 highlights are listed.')
  return{marks:found.slice(0,2000),visible:visibility.visible,limited}
}
export function currentHighlight(source:string,from:number,to:number,visibleSource?:string){
  const visible=visibleSource??scanHighlights(source).visible
  return visible?highlightAround({length:visible.length,sliceString:(a,b)=>visible.slice(a,b)},from,to):null
}
function safeSelection(source:string,visible:string,from:number,to:number){
  if(from===to)throw Error('Select text to highlight, or put the caret inside an existing highlight.')
  if(source.slice(from,to).replace(/\s/g,'')!==visible.slice(from,to).replace(/\s/g,''))throw Error('Comments, definitions and literal code cannot be highlighted.')
  const structural=/^\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph|title|documentclass|usepackage|RequirePackage|par|newline|linebreak|appendix)(?![A-Za-z@])/
  for(const span of protectedLatexSpans(source,to)){
    if(span.from>=to||span.to<=from)continue
    if(['comment','verbatim','environment','paragraph'].includes(span.kind))throw Error('Choose one inline passage without comments, environments or paragraph breaks.')
    if(span.from<from||span.to>to)throw Error('The selection cuts through a TeX command, reference or math expression.')
    const part=source.slice(span.from,span.to)
    if(span.kind==='math'&&!(part.startsWith('$')&&!part.startsWith('$$')||part.startsWith('\\(')))throw Error('Display math cannot be put inside an inline highlight.')
    if(span.kind==='command'&&(structural.test(part)||part.startsWith('\\\\')||part==='&'||part==='#'))throw Error('Choose the text inside this structure rather than the command itself.')
  }
  let depth=0
  for(let at=from;at<to;at++){if(source[at]==='\\'){at++;continue}if(source[at]==='{')depth++;if(source[at]==='}'&&--depth<0)throw Error('The selection cuts through a TeX group.')}
  if(depth)throw Error('The selection cuts through a TeX group.')
}
export function planHighlight({source,from,to,action,color,addPackage=false}:{source:string;from:number;to:number;action:'apply'|'remove';color?:string;addPackage?:boolean}){
  if(typeof source!=='string'||source.length>MAX_HIGHLIGHT_SOURCE||!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<from||to>source.length||to-from>4096)throw Error('Choose one source selection of at most 4096 characters.')
  if(action!=='apply'&&action!=='remove')throw Error('Choose a supported highlight action.')
  const scan=scanHighlights(source),around=currentHighlight(source,from,to,scan.visible),whole=around&&(from===to||around.contentFrom===from&&around.contentTo===to||around.from===from&&around.to===to)
  let changes:TextEdit[],anchor:number,head:number
  if(action==='remove'){
    if(!around)throw Error('No visible highlight surrounds this selection.')
    changes=removeHighlight(around);anchor=around.from;head=anchor+around.contentTo-around.contentFrom
  }else{
    if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))throw Error('Choose a six-digit highlight color.')
    if(whole&&around){changes=[recolorHighlight(around,color)];anchor=around.from+highlightOpening(color).length;head=anchor+around.contentTo-around.contentFrom}
    else{safeSelection(source,scan.visible,from,to);const edit=wrapRange(source,from,to,highlightOpening(color),'}');changes=[{from:edit.from,to:edit.to,insert:edit.insert}];anchor=edit.cursorFrom;head=edit.cursorTo}
    if(addPackage){
      const info=highlightPreamble(source)
      if(info.declared)throw Error('xcolor is already declared in this source.')
      if(info.insertion===null||info.insertion>changes[0].from&&info.insertion<changes[0].to)throw Error('Add xcolor in the main preamble before highlighting this selection.')
      const prefix=source.slice(source.lastIndexOf('\n',info.insertion-1)+1,info.insertion).trim()?'\n':''
      const insert=prefix+'\\usepackage{xcolor}\n';changes.push({from:info.insertion,to:info.insertion,insert});if(info.insertion<=changes[0].from){anchor+=insert.length;head+=insert.length}
    }
  }
  return{changes,selection:{anchor,head}}
}
