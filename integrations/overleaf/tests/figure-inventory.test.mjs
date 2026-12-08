import test from 'node:test'
import assert from 'node:assert/strict'
import {loadOutline} from './project-outline-fixture.mjs'
const file={id:'c'.repeat(24),path:'figures/plot.png',hash:'a'.repeat(40),rev:0,kind:'file'}
const doc=(id,path,text)=>({id,path,text,version:1})
const snapshot=documents=>({revision:'scan',limited:[],assets:[file],documents})
const figure=String.raw`\begin{figure}
\includegraphics[width=2in]{plot}
\caption[Short]{A {nested} caption <img src=x>}
\label{fig:result}
\end{figure}`
test('actual Lattice inventory resolves paths, captions, labels/references and physical widths without suffix guessing',async t=>{
  const {buildFigureInventory,buildSourceIndex,figureWidthInches,scanFigureInventory,figureReplacement}=await loadOutline(t)
  const text=String.raw`\graphicspath{{figures/}}`+'\n'+figure+'\n'+String.raw`See \ref{fig:result}.`
  const report=buildFigureInventory(buildSourceIndex(snapshot([doc('tex','main.tex',text)])))
  assert.equal(report.uses.length,1);const use=report.uses[0];assert.equal(use.asset,file.path);assert.equal(use.file.id,file.id);assert.equal(use.caption,'A {nested} caption <img src=x>');assert.equal(use.widthInches,2);assert.deepEqual(use.references,[{source:'main.tex',line:7}]);assert.equal(text.slice(use.definition.offset,use.to),'plot')
  assert.equal(figureWidthInches('width=25.4mm'),1)
  for(const options of['width=0.5\\textwidth','width=4cm,scale=2','width=2in,height=3cm','width=0in','width=2in,trim=1 2 3 4'])assert.equal(figureWidthInches(options),null)
  assert.equal(scanFigureInventory({'main.tex':figure},['elsewhere/plot.png']).uses[0].asset,null)
  assert.equal(figureReplacement({'main.tex':text},[use],'new.svg')[0].after,text.replace('{plot}','{\\detokenize{new.svg}}'))
})
test('comments/verbatim stay inert; missing, dynamic and ambiguous assets and duplicate labels remain explicit',async t=>{
  const {buildFigureInventory,buildSourceIndex}=await loadOutline(t)
  const text=String.raw`% \includegraphics{comment}
\begin{verbatim}\includegraphics{hidden}\end{verbatim}
\includegraphics{missing}
\includegraphics{\macro}
\includegraphics{plot}
\includegraphics*{vector.svg}`
  const report=buildFigureInventory(buildSourceIndex({...snapshot([doc('tex','main.tex',text),doc('supp','supp.tex',figure),doc('other','other.tex',figure),doc('private','.research/note.tex','\\includegraphics{private}')]),assets:[...['plot.pdf','plot.png','vector.svg','.research/private.png'].map((path,n)=>({...file,path,id:String(n)}))]}))
  assert.deepEqual(report.uses.slice(0,4).map(use=>[use.raw,use.asset,use.dynamic]),[['missing',null,false],['\\macro',null,true],['plot',null,true],['vector.svg','vector.svg',false]])
  assert.ok(report.uses.slice(4).every(use=>use.duplicateLabels.includes('fig:result')));assert.ok(report.limited.some(note=>note.includes('main.tex')));assert.ok(report.assets.every(asset=>!asset.path.includes('.research')))
})
test('native inventory limits stay visible and figure/ref navigation refreshes or refuses stale scope',async t=>{
  const {createSourceSession,buildFigureInventory,buildSourceIndex}=await loadOutline(t)
  const limited=buildFigureInventory(buildSourceIndex(snapshot([doc('many','huge.tex','\\includegraphics{x}\n'.repeat(501))])));assert.equal(limited.uses.length,0);assert.ok(limited.limited.some(note=>note.includes('500')))
  let data=snapshot([doc('tex','main.tex','\\graphicspath{{figures/}}\n'+figure+'\nSee \\ref{fig:result}.')]),opened=[]
  const session=createSourceSession({flush:async()=>{},readSnapshot:async()=>data,openDefinition:async definition=>opened.push(definition)})
  const report=await session.figures();await session.navigateFigure(report,report.uses[0],()=>true);assert.equal(opened[0].offset,data.documents[0].text.indexOf('{plot}')+1)
  await session.navigateFigure(report,report.uses[0],()=>true,0);assert.equal(opened[1].line,7);assert.equal(data.documents[0].text.slice(opened[1].offset),'See \\ref{fig:result}.')
  data={...data,revision:'changed'};await assert.rejects(session.navigateFigure(report,report.uses[0],()=>true),/changed|scan/i);assert.equal(opened.length,2);session.dispose()
})
test('retained pinned figure code and recorded adaptations reproduce the runtime exactly',async()=>{
  const fs=await import('node:fs/promises'),{createHash}=await import('node:crypto'),root=new URL('../module/frontend/lattice/figures/',import.meta.url),manifest=JSON.parse(await fs.readFile(new URL('upstream.json',root),'utf8'))
  const source=await fs.readFile(new URL('upstream-figure-inventory.ts',root),'utf8'),runtime=await fs.readFile(new URL('figure-inventory.ts',root),'utf8');assert.equal(createHash('sha256').update(source).digest('hex'),manifest.sourceSha256);let adapted=source
  for(const [before,after]of manifest.adaptations){assert.equal(adapted.split(before).length,2);adapted=adapted.replace(before,()=>after)}assert.equal(runtime,adapted);assert.equal(createHash('sha256').update(runtime).digest('hex'),manifest.sha256)
})
test('asset inspection checks source and asset revision before and after the native read and drops a closed view',async t=>{
  const{createSourceSession}=await loadOutline(t);let data=snapshot([doc('tex','main.tex',figure)]),reads=0,changed=false
  const session=createSourceSession({flush:async()=>{},readSnapshot:async()=>data,openDefinition:async()=>{},readAsset:async()=>{reads++;if(changed)data={...data,revision:'new'};return new Blob(['image'])}})
  const report=await session.figures();assert.equal((await session.figureAsset(report,file,()=>true,new AbortController().signal)).size,5)
  changed=true;await assert.rejects(session.figureAsset(report,file,()=>true,new AbortController().signal),/changed|scan/i)
  await assert.rejects(session.figureAsset(report,file,()=>true,new AbortController().signal),/changed|scan/i);assert.equal(reads,2)
  await assert.rejects(session.figureAsset(report,file,()=>false,new AbortController().signal),/closed|changed/i);session.dispose()
})
