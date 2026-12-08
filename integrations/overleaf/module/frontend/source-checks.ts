// SPDX-License-Identifier: AGPL-3.0-only
// Native host for pinned Lattice TODOs and symbols.rs literal definition-minus-use semantics.
import type {SourceIndex,Definition} from './source-context'
import {todosInText} from './lattice/checklist/todo-scavenger'
import {keySpans} from './lattice/context/latex-symbols'
import {sourceVisibility} from './source-visibility'
import {indexedGroupEnd} from './source-group-boundaries'
import {bibliographyFields} from './bibliography-fields'
import {findEntryEnd} from './lattice/context/bib-format'
const REFERENCES=new Set(['ref','eqref','pageref','autoref','cref','Cref'])
const CITATIONS=new Set(['cite','nocite','citep','citet','citeyear','citeyearpar','citealp','citealt','citeauthor','supercite','parencite','smartcite','textcite','autocite','footcite','fullcite'])
const LIMIT=500,MAX_KEYS=10000
export type SourceFinding={id:string;kind:'todos'|'labels'|'citations';key:string;preview:string;definition:Definition}
export type SourceChecks={revision:string;todos:SourceFinding[];labels:SourceFinding[];citations:SourceFinding[];limited:string[];truncated:Record<'todos'|'labels'|'citations',boolean>}
const literal=(key:string)=>key.length<=256&&!/[\\{}%#\s,]/.test(key)
function lineIndex(text:string){const starts=[0];for(let at=text.indexOf('\n');at>=0;at=text.indexOf('\n',at+1))starts.push(at+1);return{starts,line:(offset:number)=>{let low=0,high=starts.length;while(low+1<high){const mid=(low+high)>>>1;if(starts[mid]<=offset)low=mid;else high=mid}return low+1}}}
export function buildSourceChecks(index:SourceIndex):SourceChecks{
  const report:SourceChecks={revision:index.revision,todos:[],labels:[],citations:[],limited:[],truncated:{todos:false,labels:false,citations:false}},notes=new Set<string>()
  const note=(message:string)=>{if(notes.size<63||notes.has(message))notes.add(message);else notes.add('Additional source-check coverage limits were omitted.')}
  index.limited.forEach(note)
  const bibliography=new Map<string,Definition[]>()
  const excluded=(path:string)=>path.split('/').includes('.research')
  for(const[key,definitions]of index.citations){const kept=definitions.filter(entry=>!excluded(entry.path));if(kept.length)bibliography.set(key,kept)}
  const defined=new Map<string,Definition[]>(),referenced=new Set<string>(),cited=new Set<string>(),dependencies=new Map<string,Set<string>>()
  let keys=0,dependencyKeys=0,allCitations=false
  const add=(kind:SourceFinding['kind'],key:string,definition:Definition,preview:string)=>{if(report[kind].length>=LIMIT){report.truncated[kind]=true;return}report[kind].push({id:kind+':'+definition.id+':'+definition.offset+':'+key+':'+report[kind].length,kind,key,definition,preview:preview.slice(0,180)})}
  const tex=index.documents.filter(doc=>/\.(tex|md)$/i.test(doc.path)&&!excluded(doc.path)).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
  for(const doc of tex){
    const lines=lineIndex(doc.text),definition=(offset:number,key:string):Definition=>({...doc,offset,line:lines.line(offset),title:key,detail:'Source checklist finding'})
    if(!report.truncated.todos){const hits=todosInText(doc.path,doc.text,LIMIT-report.todos.length+1);for(const hit of hits){const offset=lines.starts[hit.line-1];add('todos',hit.kind,definition(offset,hit.kind),hit.preview)}}
    if(!/\.tex$/i.test(doc.path))continue
    const visibility=sourceVisibility(doc.text),text=visibility.visible
    if(visibility.limited)note('Incomplete source syntax in '+doc.path)
    for(const match of text.matchAll(/\\([A-Za-z@]+)\*?/g)){
      let slashes=0;for(let at=match.index-1;at>=0&&text[at]==='\\';at--)slashes++
      if(slashes%2)continue
      const name=match[1],reference=REFERENCES.has(name),citation=CITATIONS.has(name)
      if(name!=='label'&&!reference&&!citation){if(/^(?:[cC]ref|[vV]ref|[cC]ite|nocite|textcite|parencite|autocite|footcite|smartcite|fullcite|supercite)/.test(name))note('Unsupported reference or citation command '+name+' in '+doc.path);continue}
      if(keys>=MAX_KEYS){note('Source checks are limited to10000 literal key occurrences.');break}
      let at=match.index+match[0].length
      const space=()=>{while(at<text.length&&/\s/.test(text[at]))at++};space()
      let invalid=false
      while(text[at]==='['){const end=indexedGroupEnd(text,at,'[',']');if(!end){invalid=true;break}at=end;space()}
      const end=!invalid&&text[at]==='{'?indexedGroupEnd(text,at):null
      if(!end||end-at>4098){note('Unread or oversized command argument in '+doc.path);continue}
      for(const span of keySpans(text.slice(at+1,end-1),at+1)){
        if(++keys>MAX_KEYS){note('Source checks are limited to10000 literal key occurrences.');break}
        if(!literal(span.key)){note('Dynamic or non-literal symbol keys in '+doc.path);continue}
        if(citation&&name==='nocite'&&span.key==='*'){allCitations=true;continue}
        if(citation)cited.add(span.key)
        else if(reference)referenced.add(span.key)
        else{const entries=defined.get(span.key)||[];entries.push(definition(match.index,span.key));defined.set(span.key,entries)}
      }
    }
  }
  for(const[key,definitions]of bibliography){
    const deps=new Set<string>()
    for(const entry of definitions){
      if(entry.inline)continue
      const header=/^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/.exec(entry.text.slice(entry.offset,entry.offset+256));if(!header)continue
      const open=entry.offset+header[0].length-1,end=findEntryEnd(entry.text,open);if(!end)continue
      const fields=bibliographyFields(entry.text.slice(open+1,end.end)).values
      for(const name of['crossref','xref','xdata','related','entryset']){const field=fields.get(name);if(!field)continue;if(field.value.length>4096||dependencyKeys>=MAX_KEYS){note('Bibliography dependency size or occurrence limit reached.');continue}if(!field.literal||/[\\{}]/.test(field.value)){note('Dynamic bibliography dependencies in '+entry.path);continue}for(const span of keySpans(field.value,0)){if(++dependencyKeys>MAX_KEYS){note('Bibliography dependency occurrence limit reached.');break}if(literal(span.key))deps.add(span.key);else note('Non-literal bibliography dependency in '+entry.path)}}
    }
    dependencies.set(key,deps)
  }
  const queue=[...cited];for(let at=0;at<queue.length&&at<MAX_KEYS;at++)for(const key of dependencies.get(queue[at])||[])if(!cited.has(key)){cited.add(key);queue.push(key)}
  if(queue.length>MAX_KEYS)note('Bibliography dependency traversal reached its limit.')
  for(const[key,definitions]of defined)if(!referenced.has(key))for(const entry of definitions)add('labels',key,entry,key)
  if(!allCitations)for(const[key,definitions]of bibliography)if(!cited.has(key))for(const entry of definitions)add('citations',key,entry,entry.title)
  for(const kind of ['todos','labels','citations'] as const)if(report.truncated[kind])note('Only the first500 '+kind+' locations are shown; additional findings were omitted.')
  report.limited=[...notes];return report
}
