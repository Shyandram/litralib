import test from 'node:test'
import assert from 'node:assert/strict'
import {loadOutline} from './project-outline-fixture.mjs'
const doc=(id,path,text)=>({id,path,text,version:1}),snapshot=documents=>({documents,revision:'snapshot',limited:[],rootDocumentId:'tex'})
test('source checks preserve original TODO rules, literal symbol commands, source lines and uncited candidates',async t=>{
  const{buildSourceIndex,buildSourceChecks}=await loadOutline(t)
  const text=String.raw`% TODO cite the baseline
Results. % FIXME explain
\todo[inline]{more detail}
\label{sec:used}\label{sec:unused}
\cref* {sec:used} \citeyearpar [see] {used}
% \cite{unused}
\verb|\ref{sec:unused}|
\newcommand{\example}{\cite{unused}}`
  const report=buildSourceChecks(buildSourceIndex(snapshot([doc('tex','main.tex',text),doc('bib','refs.bib','@book{used,title={Used}}\n@book{unused,title={Unused}}')])))
  assert.deepEqual(report.todos.map(row=>[row.key,row.definition.line]),[['TODO',1],['FIXME',2],['todo',3]])
  assert.deepEqual(report.labels.map(row=>row.key),['sec:unused']);assert.deepEqual(report.citations.map(row=>row.key),['unused'])
  assert.equal(report.labels[0].definition.offset,text.indexOf('\\label{sec:unused}'))
})
test('nocite wildcard and transitive literal bibliography dependencies prevent false uncited candidates',async t=>{
  const{buildSourceIndex,buildSourceChecks}=await loadOutline(t),bib='@inproceedings{child,title={Child},crossref={parent}}\n@proceedings{parent,title={Parent},xdata={shared}}\n@xdata{shared,note={Data}}\n@book{unused,title={Unused}}'
  const report=tex=>buildSourceChecks(buildSourceIndex(snapshot([doc('tex','main.tex',tex),doc('bib','refs.bib',bib)])))
  assert.deepEqual(report(String.raw`\cite{child}`).citations.map(row=>row.key),['unused']);assert.equal(report(String.raw`\nocite{*}`).citations.length,0)
})
test('dynamic, malformed and limited inputs remain explicit and lists are bounded',async t=>{
  const{buildSourceIndex,buildSourceChecks}=await loadOutline(t)
  const report=buildSourceChecks(buildSourceIndex({...snapshot([doc('tex','main.tex',String.raw`\cite{\macro}\crefrange{a}{b}\cite[unfinished`+'\n'+('% TODO task\n'.repeat(700)))]),limited:['One source was not read.']}))
  assert.ok(report.limited.some(value=>/dynamic|literal|macro/i.test(value)));assert.ok(report.limited.some(value=>/unsupported|crefrange/i.test(value)));assert.ok(report.limited.some(value=>/500|truncat/i.test(value)));assert.ok(report.limited.includes('One source was not read.'));assert.equal(report.todos.length,500)
})
test('source finding navigation refreshes and refuses changed/closed reports before native focus',async t=>{
  const{createSourceSession}=await loadOutline(t);let data=snapshot([doc('tex','main.tex','First\n% TODO inspect\n')]),opened=[]
  const session=createSourceSession({flush:async()=>{},readSnapshot:async()=>data,openDefinition:async entry=>opened.push(entry)})
  const report=await session.sourceChecks();await session.navigateSourceFinding(report,report.todos[0],()=>true);assert.equal(opened[0].line,2);assert.equal(opened[0].offset,6)
  data={...data,revision:'changed',documents:[{...data.documents[0],text:'Changed\n'+data.documents[0].text}]}
  await assert.rejects(session.navigateSourceFinding(report,report.todos[0],()=>true),/changed|refresh/i)
  await assert.rejects(session.navigateSourceFinding(report,report.todos[0],()=>false),/closed|changed/i);assert.equal(opened.length,1);session.dispose()
})
test('original TODO scan stays responsive on one bounded line containing many marker substrings',async t=>{
  const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{stripTypeScriptTypes}=await import('node:module'),{pathToFileURL}=await import('node:url'),{spawnSync}=await import('node:child_process')
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'writer-todo-budget-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const file=path.join(root,'todo.mjs')
  await fs.writeFile(file,stripTypeScriptTypes(await fs.readFile(new URL('../module/frontend/lattice/checklist/todo-scavenger.ts',import.meta.url),'utf8')))
  const result=spawnSync(process.execPath,['--input-type=module','--eval',`import {todosInText} from ${JSON.stringify(pathToFileURL(file).href)};if(todosInText('main.tex','todo '.repeat(100000),501).length)process.exit(1)`],{timeout:1500,encoding:'utf8'})
  assert.equal(result.status,0,result.error?.message||result.stderr)
})
test('Markdown TODO rules use native editable notes without treating prose percent or code as TeX symbol use',async t=>{
  const{buildSourceIndex,buildSourceChecks}=await loadOutline(t)
  const report=buildSourceChecks(buildSourceIndex(snapshot([doc('tex','main.tex',String.raw`\label{unused}`),doc('md','notes.md','50% todo left\n% TODO inspect note\n\\ref{unused}\n')])))
  assert.deepEqual(report.todos.map(row=>[row.definition.path,row.definition.line]),[['notes.md',2]]);assert.equal(report.labels[0].key,'unused')
})
test('retained pinned TODO source and symbol command inventory remain attributed and behaviorally covered',async t=>{
  const fs=await import('node:fs/promises'),{createHash}=await import('node:crypto'),root=new URL('../module/frontend/lattice/checklist/',import.meta.url),manifest=JSON.parse(await fs.readFile(new URL('upstream.json',root),'utf8'))
  assert.equal(manifest.commit,'c8c19080c177c28439e1dc810c6e5201ad2fb431');assert.equal(manifest.license,'Apache-2.0')
  const original=await fs.readFile(new URL('upstream-todo-scavenger.ts',root),'utf8');let runtime=await fs.readFile(new URL('todo-scavenger.ts',root),'utf8')
  assert.equal(createHash('sha256').update(original).digest('hex'),manifest.todo.sourceSha256);assert.equal(createHash('sha256').update(runtime).digest('hex'),manifest.todo.sha256)
  for(const[before,after]of [...manifest.todo.adaptations].reverse()){assert.ok(runtime.includes(after));runtime=runtime.replace(after,()=>before)}assert.equal(runtime,original)
  const rust=await fs.readFile(new URL('upstream-symbols.rs',root),'utf8');assert.equal(createHash('sha256').update(rust).digest('hex'),manifest.symbols.sourceSha256)
  const commands=[...rust.match(/const CITATION_COMMANDS:[\s\S]*?=\s*&\[([\s\S]*?)\];/)[1].matchAll(/"([A-Za-z]+)"/g)].map(match=>match[1]),{buildSourceIndex,buildSourceChecks}=await loadOutline(t)
  const tex=commands.map((command,index)=>'\\'+command+'* [see] {used'+index+'}').join('\n'),bib=commands.map((_,index)=>'@book{used'+index+',title={Used}}').join('\n')+'\n@book{unused,title={Unused}}'
  assert.deepEqual(buildSourceChecks(buildSourceIndex(snapshot([doc('tex','main.tex',tex),doc('bib','refs.bib',bib)]))).citations.map(row=>row.key),['unused'])
})
test('project-local research state and oversized bibliography dependencies do not masquerade as fully covered findings',async t=>{
  const{buildSourceIndex,buildSourceChecks}=await loadOutline(t)
  const report=buildSourceChecks(buildSourceIndex(snapshot([doc('tex','main.tex',String.raw`\cite{child}`),doc('hidden','.research/old.tex','% TODO private state\n\\label{hidden}'),doc('secret','.research/old.bib','@book{hidden,title={Hidden}}'),doc('bib','refs.bib','@book{child,title={Child},xdata={'+('a,'.repeat(3000))+'}}')])))
  assert.equal(report.todos.length,0);assert.equal(report.labels.length,0);assert.equal(report.citations.length,0);assert.ok(report.limited.some(message=>/dependency.*limit/.test(message)))
})
test('repeated literal keys in a source argument retain distinct stable finding identities',async t=>{
  const{buildSourceIndex,buildSourceChecks}=await loadOutline(t),index=buildSourceIndex(snapshot([doc('tex','main.tex',String.raw`\label{repeat,repeat}`)]))
  const first=buildSourceChecks(index),again=buildSourceChecks(index);assert.equal(first.labels.length,2);assert.equal(new Set(first.labels.map(row=>row.id)).size,2);assert.deepEqual(first.labels.map(row=>row.id),again.labels.map(row=>row.id))
})
