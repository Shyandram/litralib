import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {loadOutline} from './project-outline-fixture.mjs'
const doc=(id,path,text)=>({id,path,text,version:1})
const snapshot=(documents,rootDocumentId='main')=>({documents,rootDocumentId,revision:'outline-snapshot',limited:[]})
test('project outline follows root-relative files with genuine Lattice short titles, stars, appendix and numbering',async t=>{
  const {buildProjectOutline,buildSourceIndex}=await loadOutline(t)
  const main=String.raw`\section[Intro]{A longer introduction}
\input{sections/method}
\section*{Thanks}
\section{Next}
\appendix
\input{appendix}`
  const method=String.raw`% \section{Commented}
\newcommand{\fake}{\section{Macro}}
\begin{minted}{tex}\section{Literal}\end{minted}
\subsection{Training}
\section{Results}`
  const report=buildProjectOutline(buildSourceIndex(snapshot([doc('main','paper/main.tex',main),doc('method','paper/sections/method.tex',method),doc('app','paper/appendix.tex',String.raw`\section{Extra}`),doc('other','other.tex',String.raw`\section{Unlinked}`)])))
  assert.deepEqual(report.entries.map(item=>item.title),['Intro','Training','Results','Thanks','Next','Extra'])
  assert.deepEqual(report.entries.map(item=>item.number),['1','1.1','2','','3','A'])
  assert.equal(report.entries[1].definition.path,'paper/sections/method.tex');assert.equal(report.entries[1].definition.offset,method.indexOf('\\subsection'));assert.equal(report.entries[1].definition.line,4)
  assert.equal(report.root.id,'main');assert.equal(report.projectRoot,true);assert.equal(report.entries.at(-1).appendix,true)
  assert.equal(report.entries[3].starred,true);assert.deepEqual(report.limited,[])
})
test('unread/ambiguous/cyclic includes and bounded walks report incomplete coverage without guessing a root',async t=>{
  const {buildProjectOutline,buildSourceIndex}=await loadOutline(t)
  const build=(documents,root='main')=>buildProjectOutline(buildSourceIndex(snapshot(documents,root)))
  const report=build([doc('main','main.tex',String.raw`\input{child}\input{missing}\input{same}`),doc('child','child.tex',String.raw`\section{Child}\input{main}`),doc('a','a/same.tex',''),doc('b','b/same.tex','')])
  assert.ok(report.limited.some(value=>/cycle/i.test(value)));assert.ok(report.limited.some(value=>/missing/.test(value)));assert.ok(report.limited.some(value=>/same/.test(value)))
  const noRoot=build([doc('main','main.tex',String.raw`\section{One}`)],null);assert.equal(noRoot.root,null);assert.deepEqual(noRoot.entries,[])
  const chosen=buildProjectOutline(buildSourceIndex(snapshot([doc('main','main.tex',String.raw`\section{One}`)],null)),'main');assert.equal(chosen.projectRoot,false);assert.equal(chosen.entries.length,1)
  const dense=build([doc('main','main.tex',Array.from({length:2100},(_,i)=>'\\section{Part '+i+'}').join('\n'))]);assert.equal(dense.entries.length,2000);assert.ok(dense.limited.length)
  const repeated=build([doc('main','main.tex','\\input{child}'.repeat(300)),doc('child','child.tex',String.raw`\section{Child}`)]);assert.ok(repeated.entries.length<=255);assert.ok(repeated.limited.some(value=>/visit/i.test(value)))
  const events=build([doc('main','main.tex','\\appendix '.repeat(21000)+'\\section{Past the limit}')]);assert.equal(events.entries.length,0);assert.ok(events.limited.some(value=>/event/i.test(value)))
  const long=build([doc('main','main.tex','\\section{'+ 'x'.repeat(5000)+'}\\section{Good}')]);assert.deepEqual(long.entries.map(entry=>entry.title),['Good']);assert.ok(long.limited.some(value=>/argument/i.test(value)))
  const chain=Array.from({length:10},(_,i)=>doc(i===0?'main':'d'+i,i===0?'main.tex':'d'+i+'.tex',`\\section{Depth ${i}}\\input{d${i+1}}`));assert.ok(build(chain).limited.some(value=>/depth/i.test(value)))
})
test('outline navigation refreshes and refuses changed sources, root changes and closed views',async t=>{
  const {createSourceSession}=await loadOutline(t);let data=snapshot([doc('main','main.tex',String.raw`\section{One}`),doc('other','other.tex',String.raw`\section{Other}`)]),flushes=0,opens=[]
  const session=createSourceSession({flush:async()=>flushes++,readSnapshot:async()=>data,openDefinition:async entry=>opens.push(entry)})
  const first=await session.outline();await session.navigateOutline(first,first.entries[0],()=>true);assert.equal(opens.length,1);assert.ok(flushes>=2)
  data={...data,documents:[{...data.documents[0],text:'% Edited\n'+data.documents[0].text},data.documents[1]]}
  await assert.rejects(session.navigateOutline(first,first.entries[0],()=>true),/changed|refresh/i);assert.equal(opens.length,1)
  const fresh=await session.outline();data={...data,rootDocumentId:'other'}
  await assert.rejects(session.navigateOutline(fresh,fresh.entries[0],()=>true),/main|root|changed/i)
  await assert.rejects(session.navigateOutline(fresh,fresh.entries[0],()=>false),/closed|changed/i)
  session.dispose();await assert.rejects(session.outline(),/closed/i)
})
test('outline source is attributed to the exact Lattice pin with reversible host adaptations',async()=>{
  const root=new URL('../module/frontend/lattice/outline/',import.meta.url),manifest=JSON.parse(await fs.readFile(new URL('upstream.json',root),'utf8'))
  assert.equal(manifest.commit,'c8c19080c177c28439e1dc810c6e5201ad2fb431')
  const original=await fs.readFile(new URL('upstream-outline.ts',root),'utf8');let runtime=await fs.readFile(new URL('latex-outline.ts',root),'utf8')
  assert.equal(createHash('sha256').update(original).digest('hex'),manifest.sourceSha256)
  assert.equal(createHash('sha256').update(runtime).digest('hex'),manifest.sha256)
  for(const [before,after]of [...manifest.adaptations].reverse()){assert.ok(runtime.includes(after));runtime=runtime.replace(after,()=>before)}
  assert.equal(runtime,original)
})
test('checklist file navigation refreshes the native snapshot and refuses stale or closed reports',async t=>{
  const {createSourceSession}=await loadOutline(t);let data=snapshot([doc('main','main.tex','Manuscript')]),opened=[]
  const session=createSourceSession({flush:async()=>{},readSnapshot:async()=>data,openDefinition:async entry=>opened.push(entry)})
  await session.navigateChecklist('main',data.revision,()=>true);assert.equal(opened[0].offset,0)
  data={...data,revision:'new',documents:[{...data.documents[0],text:'Changed'}]}
  await assert.rejects(session.navigateChecklist('main','test',()=>true),/changed|Refresh/)
  await assert.rejects(session.navigateChecklist('main','new',()=>false),/closed/)
  assert.equal(opened.length,1);session.dispose()
})
