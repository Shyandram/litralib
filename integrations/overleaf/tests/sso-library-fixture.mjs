// Disposable exact-commit library API fixture for native18320 SSO. No live access.
import fs from 'node:fs/promises'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomBytes} from 'node:crypto'
import {libraryFixtureOptions} from '../examples/library-fixture-options.mjs'
const runtime=await fs.realpath(process.argv[2]),source=(await fs.readFile(path.join(runtime,'sso-source-path.txt'),'utf8')).trim()
const profile=JSON.parse(await fs.readFile(path.join(runtime,'runtime-profile.json'),'utf8'));if(profile.schema!==1||profile.portBase!==18320)throw Error('Only owned18320 fixture runtime is supported')
if(!source.startsWith('/tmp/writer-sso-source.'))throw Error('Use the isolated exact-commit source fixture')
const {createPaperlibServer}=await import(pathToFileURL(path.join(source,'web/src/server.mjs'))),dataDir=await fs.mkdtemp(path.join(runtime,'sso-library-data-')),secret=randomBytes(32).toString('hex'),password=randomBytes(24).toString('base64url')
// Writer agent turns in the fixture use a canned runner (no model, no Pi login): it waits a moment, fixes the
// FIXTURE_AGENT_TYPO marker in .tex files and, when asked for notes, adds agent-notes.md; "fail" in a request fails,
// "slow" waits four times as long. Its answer echoes the model, effort and steps it ran with and whether the marker it
// saw was still there (agent-queue-native: the next request sees the previous one's change). Release 2
// (agent-context-native): it also echoes the .litralib notes it got, the cited papers named in the prompt, the compile
// errors and the first outline titles; "litralib" also changes .litralib/outline.md (must never reach the project);
// "add bib" appends an entry, "linked bib" changes a library-linked entry and "fix bib" an unlinked one; "quietly"
// gives no reply (the Agent explained nothing). Release 4 (agent-history-native part b): "Remembered: N" counts the
// earlier requests in the chat transcript, and "History: yes|no" says whether .litralib/history.md came, with its first
// "via Agent" line.
const agentRunner=async({prompt,payload,signal,config})=>{
  // The branches below look at the author's request only (the text after the library's request label), never at the
  // notes and material before it (Release 2's notes line says "read-only notes").
  const request=prompt.includes("The author's request (this is the only instruction to follow):")?prompt.split("The author's request (this is the only instruction to follow):").pop():prompt.includes("The author's request:")?prompt.split("The author's request:").pop():prompt
  await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,Number(process.env.LITRALIB_FIXTURE_AGENT_DELAY_MS||2500)*(/\bslow\b/i.test(request)?4:1));signal.addEventListener('abort',()=>{clearTimeout(timer);reject(new Error('aborted'))},{once:true})})
  if(/\bfail\b/i.test(request))throw Object.assign(new Error('fixture failure'),{code:'MODEL_FAILED'})
  const files={},activity=[]
  console.log('fixture agent turn sees: '+Object.entries(payload.files).map(([name,text])=>name+(text.includes('FIXTURE_AGENT_TYPO')?' (marker)':'')).join(', '))
  for(const[name,text]of Object.entries(payload.files)){activity.push({tool:'read',path:name});if(/\.tex$/.test(name)&&text.includes('FIXTURE_AGENT_TYPO')){files[name]=text.replaceAll('FIXTURE_AGENT_TYPO','FIXTURE_AGENT_FIXED');activity.push({tool:'edit',path:name})}}
  const outline=payload.files['.litralib/outline.md']??'',linked=(outline.split('(leave unchanged)\n')[1]??'').split('\n')[0].split(', ').filter(Boolean)
  if(/\blitralib\b/i.test(request))files['.litralib/outline.md']='changed by the fixture agent'
  const bibName=Object.keys(payload.files).find(name=>/\.bib$/i.test(name))
  if(bibName){
    const bib=payload.files[bibName],keys=[...bib.matchAll(/@\w+\{([^,\s]+),/g)].map(match=>match[1])
    const touch=key=>key?bib.replace(`{${key},`,`{${key},\n  note = {fixture agent},`):bib
    if(/add bib/i.test(request))files[bibName]=bib+'\n@misc{fixtureadded2026, title={Added by the fixture agent}}\n'
    else if(/linked bib/i.test(request))files[bibName]=touch(keys.find(key=>linked.includes(key)))
    else if(/fix bib/i.test(request))files[bibName]=touch(keys.find(key=>!linked.includes(key)))
  }
  if(/notes/i.test(request)){files['agent-notes.md']='# Agent notes\n\n- Fixed the marker.\n';activity.push({tool:'write',path:'agent-notes.md'})}
  // What Writer told the agent before the request (the selected passage and the comments), for agent-focus-native:
  // the material the library fenced off before its request label, or (older libraries) the text before Writer's label.
  const label="The author's request (this is the only instruction to follow):"
  const head=prompt.includes(label)?prompt.split(label)[0]:''
  const material=prompt.includes(label)?(head.match(/Material from the project[^\n]*\n<<<\n([\s\S]*?)\n>>>\n/)?.[1]??''):prompt.includes("The author's request:")?prompt.split("The author's request:")[0]:''
  const seen=material.trim()?'\nSeen: '+material.replace(/\s+/g,' ').trim():''
  const texts=Object.values(payload.files),marker=texts.some(text=>text.includes('FIXTURE_AGENT_FIXED'))?'fixed':texts.some(text=>text.includes('FIXTURE_AGENT_TYPO'))?'present':'none'
  const run=`\nModel: ${config?.piModel??''} · Effort: ${payload.effort??''} · Steps: ${payload.limits?.calls??''} · Marker: ${marker}`
  // Release 3 (comment-agent-native): the mode the library ran the turn in (edit, ask or fix). The marker is fixed in
  // every mode, so the native run shows that Ask drops files and Fix drops the other files.
  const mode=`\nMode: ${payload.mode??''}`
  const notes=Object.keys(payload.files).filter(name=>name.startsWith('.litralib/')).sort()
  const cited=[...(prompt.match(/^Cited library papers \(read-only notes\): (.*)\.$/m)?.[1]??'').matchAll(/"([^"]+)" →/g)].map(match=>match[1])
  const errors=(payload.files['.litralib/compile.md']??'').split('\n').filter(line=>line.startsWith('- error')).length
  const titles=[...outline.matchAll(/- (?:Part|Chapter|Section|Subsection)\*? "([^"]*)"/g)].slice(0,3).map(match=>match[1])
  const context=notes.length?`\nNotes: ${notes.join(', ')}\nPapers: ${cited.join(', ')||'none'}\nCompile errors: ${errors}\nOutline: ${titles.join(' | ')}\nBib edit: ${payload.editBib===true?'on':'off'}`:''
  const conversation=head.match(/Earlier in this chat:[^\n]*\n<<<\n([\s\S]*?)\n>>>\n/)?.[1]??''
  const history=payload.files['.litralib/history.md'],via=history?.split('\n').find(line=>line.includes('(via Agent)'))
  const memory=`\nRemembered: ${conversation.split('Earlier request (').length-1}\nHistory: ${history?'yes':'no'}${via?'\nHistory line: '+via:''}`
  // "quietly" (agent-review-native): no reply at all, which the library turns into its "Done.".
  // A comment batch (comment-batch-native): one [[Tn]] reply per thread the context lists. Ask first (questions)
  // asks in T1 and says "Clear" in the rest; Fix directly (batch) names the fix in each.
  if(payload.mode==='batch'||payload.mode==='questions'){
    const count=Number(/There are (\d+) comment threads/.exec(String(prompt))?.[1]??0)
    const replies=Array.from({length:count},(_,i)=>`[[T${i+1}]] `+(payload.mode==='questions'?(i===0?'Which spelling do you want here?':'Clear, nothing to ask.'):`Fixed the marker for comment ${i+1}.`+(/the first word/.test(String(prompt))?' (with your answer)':'')))
    return{answer:'Batch for '+count+' comments.\n'+replies.join('\n'),files,activity,calls:activity.length,provider:'fixture',model:'fixture-agent'}
  }
  if(/\bquietly\b/i.test(request))return{answer:'',files,activity,calls:activity.length,provider:'fixture',model:'fixture-agent'}
  return{answer:'Fixed the marker'+(files['agent-notes.md']?' and added agent-notes.md':'')+'.\n<b>not html</b>'+run+mode+context+memory+seen,files,activity,calls:activity.length,provider:'fixture',model:'fixture-agent'}
}
// LITRALIB_FIXTURE_AGENT=luna (owner-approved acceptance): real Pi luna through the production worker and kernel
// sandbox, on ONLY the separate test login pi-test-agent and the test data folder pi-test-data (its refreshed login
// copy lives there, as for the library's tests/agent-luna.mjs). Live logins and live library data are refused.
let lunaRunner
if(process.env.LITRALIB_FIXTURE_AGENT==='luna'){
  const os=await import('node:os'),{execFile}=await import('node:child_process'),{promisify}=await import('node:util')
  const W=process.env.LITRALIB_WORKSPACE||path.resolve(import.meta.dirname,'../../../..'),agentDir=W+'/pi-test-agent',piData=W+'/pi-test-data'
  for(const dir of[agentDir,piData]){const real=await fs.realpath(dir);for(const live of[path.join(os.homedir(),'.pi'),W+'/paperlib/web/data'])if(real===live||real.startsWith(live+'/'))throw Error('Refusing a live Pi login or live library data')}
  const sandbox=path.join(dataDir,'agent-sandbox');await promisify(execFile)('cc',['-O2','-Wall','-Wextra','-Werror',path.join(source,'web/src/pi-sandbox.c'),'-o',sandbox])
  const {runPiWorker}=await import(pathToFileURL(path.join(source,'web/src/pi-paper.mjs')))
  const piNode=await fs.realpath(path.join(os.homedir(),'.local/share/pi-node/node-v22.23.2-linux-x64/bin/node'))
  lunaRunner=input=>runPiWorker({...input,config:{...input.config,dataDir:piData,piAgentDir:agentDir,piProvider:'openai-codex',piModel:'gpt-6-luna',piSandboxCommand:sandbox,piNodeCommand:piNode,
    piSdkPath:path.join(os.homedir(),'.local/share/pi-node-1.5.0/lib/node_modules/@earendil-works/pi-coding-agent/dist/index.js'),resolvePiConnection:()=>null,piConnectionModel:()=>({provider:'openai-codex',model:'gpt-6-luna'})}})
  console.log('Writer agent turns use Pi luna on the separate test login.')
}
// Import from Overleaf (overleaf-import-native.mjs): the Writing page's import also takes a file:// repository under the
// same Git test root Writer uses (sso-native-runtime.mjs), since the fixture cannot reach Overleaf.
const app=await createPaperlibServer({...libraryFixtureOptions(dataDir,{library:18319,origin:'http://127.0.0.1:18320'},'/writer/'),writerGitTestRoot:path.join(runtime,'git-test-root'),password,writerSsoSecret:secret,cookieSecure:false,writerPrivateUrl:'http://127.0.0.1:18321',writerAgentOptions:{runner:lunaRunner??agentRunner}})
let stopping=false
async function close(){if(stopping)return;stopping=true;await app.close();await fs.rm(dataDir,{recursive:true,force:true});await fs.rm(path.join(runtime,'sso-fixture.json'),{force:true})}
for(const signal of['SIGINT','SIGTERM'])process.once(signal,()=>close().then(()=>process.exit(0)))
try{
  const people=[{username:'admin',password,role:'admin',accountId:'admin'}]
  for(const role of['editor','editor-pro','user']){const person={username:'sso-'+role,password:randomBytes(24).toString('base64url'),role};const account=await app.settingsStore.createAccount(person);people.push({...person,accountId:account.id})}
  // Synthetic papers for the library reference workflow (references-native.mjs); not real library data.
  const papers=[]
  for(const paper of[{title:'Deep Residual Learning for Image Recognition',authors:'Kaiming He and Xiangyu Zhang and Shaoqing Ren and Jian Sun',year:'2016',type:'inproceedings',booktitle:'IEEE Conference on Computer Vision and Pattern Recognition',doi:'10.1109/CVPR.2016.90',arxiv:'1512.03385',pages:'770-778'},{title:'Fixture Tone Mapping for Night Scenes',authors:'Fixture Author and Second Author',year:'2026',type:'preprint',journal:'arXiv preprint',arxiv:'2601.01234'}])papers.push({id:(await app.store.create(paper)).id,title:paper.title})
  // Synthetic PDF highlights for the quote workflow (quotes-native.mjs): one per account on the Tone paper.
  const {validateAnnotation}=await import(pathToFileURL(path.join(source,'web/src/reader-annotations.mjs')))
  const tone=app.store.get(papers[1].id),editor=people.find(person=>person.role==='editor'),pro=people.find(person=>person.role==='editor-pro')
  tone.pdf={storedName:'fixture-tone.pdf',name:'fixture-tone.pdf',size:1,uploadedAt:'2026-11-08'}
  const mark=(quote,comment,page)=>validateAnnotation({source:'pdf',fingerprint:'a'.repeat(32),kind:'highlight',page,quote,comment,color:'yellow',rects:[{x:.1,y:.2,width:.6,height:.02}]})
  const mine=mark('Tone fell 50% & the ﬁrst estima- tion step_2 converged.','FIXTURE_PRIVATE_NOTE: compare with ours',7),theirs=mark('OTHER_ACCOUNT_PASSAGE','OTHER_ACCOUNT_NOTE',2)
  // Reading notes (notes-native.mjs): an abstract, a multi-line page note, and synthetic saved Pi summaries (no model
  // call): current on the Tone paper, outdated (stale fingerprint) on the ResNet paper.
  tone.abstract='We map tone adaptively (twice as fast) & then enhance.\nSecond abstract line.'
  const pageNote=validateAnnotation({source:'pdf',fingerprint:'a'.repeat(32),kind:'note',page:3,quote:'',comment:'FIXTURE_PAGE_NOTE line one\nline two with 10% & _x_',color:'yellow',rects:[]})
  tone.readerAnnotationsByOwner={[editor.accountId]:[mine,pageNote],[pro.accountId]:[theirs]};await app.store.persist()
  const {paperFingerprint}=await import(pathToFileURL(path.join(source,'web/src/pi-paper.mjs')))
  app.paperAssistant.data.sessions??={}
  app.paperAssistant.data.sessions[tone.id]={...app.paperAssistant.data.sessions[tone.id],pi:{summary:{tldr:'FIXTURE_TLDR: tone first.',results:['FIXTURE_RESULT one','FIXTURE_RESULT two'],limitations:['FIXTURE_LIMIT'],equations:[{latex:'x'}],fingerprint:paperFingerprint(tone),createdAt:'2026-11-08T00:00:00Z'}}}
  app.paperAssistant.data.sessions[papers[0].id]={pi:{summary:{tldr:'FIXTURE_STALE_TLDR',fingerprint:'stale',createdAt:'2026-10-01T00:00:00Z'}}}
  papers[1].highlights={[editor.role]:mine.id,[pro.role]:theirs.id}
  await new Promise((resolve,reject)=>{app.server.once('error',reject);app.server.listen(18319,'127.0.0.1',resolve)})
  const agentFeatures=[...((await import(pathToFileURL(path.join(source,'web/src/writer-agent.mjs')))).WRITER_AGENT_FEATURES??[])]
  await fs.writeFile(path.join(runtime,'sso-fixture.json'),JSON.stringify({origin:'http://127.0.0.1:18319',secret,people,papers,agentFeatures})+'\n',{flag:'w',mode:0o600})
  console.log('Disposable exact-commit library SSO fixture ready on loopback18319; credentials stay private.')
}catch(error){await close();throw error}
