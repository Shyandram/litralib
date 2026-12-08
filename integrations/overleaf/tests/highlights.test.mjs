import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {loadHighlights} from './highlight-fixture.mjs'
const apply=(source,changes)=>[...changes].sort((a,b)=>b.from-a.from).reduce((text,change)=>text.slice(0,change.from)+change.insert+text.slice(change.to),source)
test('original highlight spans respect native visibility and keep ordered nested/source offsets',async t=>{
  const {scanHighlights}=await loadHighlights(t)
  const source=String.raw`% \colorbox[HTML]{FFF1A6}{comment}
\newcommand{\fake}{\hl{macro}}
\begin{verbatim}\hl{literal}\end{verbatim}
A \colorbox[HTML]{FFF1A6}{outer \hl{inner}} and \colorbox{yellow}{named}.`
  const report=scanHighlights(source);assert.equal(report.marks.length,3)
  assert.deepEqual(report.marks.map(mark=>source.slice(mark.contentFrom,mark.contentTo)),[String.raw`outer \hl{inner}`,'inner','named'])
  assert.equal(report.marks[0].color,'#FFF1A6');assert.equal(report.marks[1].color,null);assert.equal(report.marks[2].color,'yellow')
})
test('apply, recolor and remove preserve exact content and never turn cursor recolor into an empty nested mark',async t=>{
  const {planHighlight,scanHighlights}=await loadHighlights(t),before='Hello brave world.'
  const plan=planHighlight({source:before,from:6,to:11,action:'apply',color:'#FFF1A6'}),after=apply(before,plan.changes)
  assert.equal(after,String.raw`Hello \colorbox[HTML]{FFF1A6}{brave} world.`);assert.equal(after.slice(plan.selection.anchor,plan.selection.head),'brave')
  const mark=scanHighlights(after).marks[0],recolor=planHighlight({source:after,from:mark.contentFrom+1,to:mark.contentFrom+1,action:'apply',color:'#D3E4FF'}),colored=apply(after,recolor.changes)
  assert.equal(colored,String.raw`Hello \colorbox[HTML]{D3E4FF}{brave} world.`)
  const remove=planHighlight({source:colored,from:mark.contentFrom+1,to:mark.contentFrom+1,action:'remove'})
  assert.equal(apply(colored,remove.changes),before)
})
test('an explicit main-document package addition and mark form one planned edit with the right selection',async t=>{
  const {planHighlight}=await loadHighlights(t),before=String.raw`\documentclass{article}
\begin{document}
A phrase here.
\end{document}`,from=before.indexOf('phrase')
  const plan=planHighlight({source:before,from,to:from+6,action:'apply',color:'#FFF1A6',addPackage:true}),after=apply(before,plan.changes)
  assert.match(after,/\\documentclass\{article\}\n\\usepackage\{xcolor\}/);assert.equal((after.match(/usepackage\{xcolor\}/g)||[]).length,1)
  assert.match(after,/\\colorbox\[HTML\]\{FFF1A6\}\{phrase\}/);assert.equal(after.slice(plan.selection.anchor,plan.selection.head),'phrase')
})
test('unsafe or partial structure, invisible text, invalid colors and unbounded ranges refuse a source mutation',async t=>{
  const {planHighlight,scanHighlights}=await loadHighlights(t)
  const cases=[['% comment',2,6],['first\n\nsecond',0,13],[String.raw`A \cite{key}`,8,10],[String.raw`$x+y$`,1,3],[String.raw`\begin{verbatim}text\end{verbatim}`,0,35],[String.raw`\section{Title}`,0,8],['plain',2,2]]
  for(const [source,from,to]of cases)assert.throws(()=>planHighlight({source,from,to,action:'apply',color:'#FFF1A6'}))
  assert.throws(()=>planHighlight({source:'safe',from:0,to:4,action:'apply',color:'red}\\input{evil}'}))
  assert.throws(()=>planHighlight({source:'x'.repeat(4097),from:0,to:4097,action:'apply',color:'#FFF1A6'}))
  const dense=scanHighlights(String.raw`\hl{x}`.repeat(2100));assert.equal(dense.marks.length,2000);assert.ok(dense.limited.length)
})
test('package context follows only the main preamble inputs and ignores comments, macros and body declarations',async t=>{
  const {highlightPackageContext}=await loadHighlights(t)
  const document=(id,path,text)=>({id,path,text,version:1}),context=documents=>({documents,rootDocumentId:'main',limited:[],revision:'test'})
  const main=document('main','paper/main.tex',String.raw`\documentclass{article}
\input{preamble}
\begin{document}
\input{body}
\end{document}`),preamble=document('p','paper/preamble.tex',String.raw`\usepackage[table]{xcolor}`)
  assert.equal(highlightPackageContext(context([main,preamble])).declared,true)
  const absent=highlightPackageContext(context([main,{...preamble,text:String.raw`% \usepackage{xcolor}
\newcommand{\fake}{\RequirePackage{xcolor}}`},document('body','paper/body.tex',String.raw`\usepackage{xcolor}`)]))
  assert.equal(absent.declared,false);assert.equal(absent.root.id,'main')
  assert.equal(highlightPackageContext({...context([main]),rootDocumentId:null}).root,null)
})

test('an ensured package follows existing preamble inputs instead of stealing their package options',async t=>{
  const {planHighlight}=await loadHighlights(t),before=String.raw`\documentclass{article}
\input{preamble}
\begin{document}
phrase
\end{document}`,from=before.indexOf('phrase'),after=apply(before,planHighlight({source:before,from,to:from+6,action:'apply',color:'#FFF1A6',addPackage:true}).changes)
  assert.ok(after.indexOf('\\usepackage{xcolor}')>after.indexOf('\\input{preamble}'))
  assert.ok(after.indexOf('\\usepackage{xcolor}')<after.indexOf('\\begin{document}'))
})

test('a longest supported new mark remains removable from its last character',async t=>{
  const {planHighlight,currentHighlight}=await loadHighlights(t),source='x'.repeat(4096),marked=apply(source,planHighlight({source,from:0,to:4096,action:'apply',color:'#FFF1A6'}).changes)
  assert.ok(currentHighlight(marked,marked.length-2,marked.length-2))
})
test('highlight sources retain exact pinned originals and reversible host adaptations',async()=>{
  const root=new URL('../module/frontend/lattice/highlights/',import.meta.url),manifest=JSON.parse(await fs.readFile(new URL('upstream.json',root),'utf8'))
  assert.equal(manifest.commit,'c8c19080c177c28439e1dc810c6e5201ad2fb431')
  assert.equal(manifest.license,'Apache-2.0')
  for(const [name,record]of Object.entries(manifest.files)){
    const original=await fs.readFile(new URL('upstream-'+name,root),'utf8');let runtime=await fs.readFile(new URL(name,root),'utf8')
    assert.equal(createHash('sha256').update(original).digest('hex'),record.sourceSha256,name+' original')
    assert.equal(createHash('sha256').update(runtime).digest('hex'),record.sha256,name+' runtime')
    for(const [before,after]of [...record.adaptations].reverse()){assert.ok(runtime.includes(after),name+' adaptation');runtime=runtime.replace(after,()=>before)}
    assert.equal(runtime,original,name+' restored original')
  }
})
