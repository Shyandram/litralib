// Actual native18320 + exact-commit disposable library18319. No production/trial access.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {chromium} from '../../../web/node_modules/playwright/index.mjs'
import {externalIdentity} from '../module/sso/users.mjs'
const runtime=await fs.realpath(process.argv[2]),fixture=JSON.parse(await fs.readFile(path.join(runtime,'sso-fixture.json'),'utf8')),base='http://127.0.0.1:18320/writer/'
assert.equal(fixture.origin,'http://127.0.0.1:18319')
const require=createRequire(import.meta.url),source=await fs.realpath(new URL('../../../../overleaf-writing-upstream/',import.meta.url));require(path.join(source,'.pnp.cjs')).setup()
const {MongoClient,ObjectId}=createRequire(path.join(source,'services/web/package.json'))('mongodb-legacy'),mongo=new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing',{serverSelectionTimeoutMS:3000})
let cleanup
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']}),contexts=[],created=[]
async function libraryLogin(person){const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);const res=await context.request.post(fixture.origin+'/api/session',{headers:{Origin:fixture.origin},data:{username:person.username,password:person.password}});assert.equal(res.status(),200);return context}
async function login(person){const context=await libraryLogin(person),page=await context.newPage();const before=(await context.cookies()).find(cookie=>cookie.name==='litralib_writing.sid')?.value;const callback=page.waitForResponse(response=>new URL(response.url()).pathname==='/writer/litralib/sso');await page.goto(base+'login');await page.waitForURL(base+'project',{timeout:20000});const receipt=await callback;assert.equal(receipt.status(),303);assert.equal(receipt.headers()['referrer-policy'],'no-referrer');assert.equal(receipt.headers()['cache-control'],'no-store');assert.notEqual((await context.cookies()).find(cookie=>cookie.name==='litralib_writing.sid')?.value,before);return{context,page,person}}
try{
  await mongo.connect()
  const admin=await login(fixture.people.find(person=>person.role==='admin'))
  const identity=externalIdentity(fixture.origin,'admin'),native=await mongo.db().collection('users').findOne({'thirdPartyIdentifiers.litralibId':identity})
  assert.ok(native?._id);assert.equal(native.isAdmin,true);assert.equal(native.hashedPassword,undefined)
  assert.equal(await mongo.db().collection('users').countDocuments({'thirdPartyIdentifiers.litralibId':identity}),1)
  assert.equal((await admin.context.cookies()).some(cookie=>cookie.name==='litralib_writer_sso'),false)
  console.log('Actual library sign-in provisions one native passwordless admin, regenerates native session and clears browser binding with a clean redirect')
  const editors=await Promise.all([login(fixture.people.find(person=>person.role==='editor')),login(fixture.people.find(person=>person.role==='editor'))]),editor=editors[0],pro=await login(fixture.people.find(person=>person.role==='editor-pro'))
  for(const item of[editor,pro]){const row=await mongo.db().collection('users').findOne({'thirdPartyIdentifiers.litralibId':externalIdentity(fixture.origin,item.person.accountId)});assert.ok(row);assert.equal(row.isAdmin,false);assert.equal(await mongo.db().collection('users').countDocuments({'thirdPartyIdentifiers.litralibId':externalIdentity(fixture.origin,item.person.accountId)}),1);assert.notEqual((await item.context.request.get(base+'admin',{maxRedirects:0})).status(),200)}
  const forbidden=await libraryLogin(fixture.people.find(person=>person.role==='user')),denied=await forbidden.newPage();await denied.goto(base+'login');assert.equal(new URL(denied.url()).origin,fixture.origin);assert.equal(await mongo.db().collection('users').countDocuments({'thirdPartyIdentifiers.accountId':fixture.people.find(person=>person.role==='user').accountId}),0)
  for(const route of ['user/password/reset','user/activate','admin/register','login/legacy','read-only/one-time-login'])assert.equal((await admin.context.request.get(base+route,{maxRedirects:0})).status(),404)
  assert.equal((await admin.context.request.post(base+'login',{data:{email:'blocked',password:'blocked'},maxRedirects:0})).status(),404)
  const wrong=await admin.context.request.get(base+'litralib/sso?code='+'x'.repeat(43)+'&next=%2Fwriter%2Fproject',{maxRedirects:0});assert.equal(wrong.status(),303);assert.equal(wrong.headers().location,'/writer/login?sso=failed')
  console.log('Admin/editor/editor-pro use native roles, parallel first editor sign-ins keep one native UID, user role is denied, all password/invite routes are closed and unbound callbacks fail cleanly')
  async function create(item,label){const csrf=await item.page.locator('meta[name="ol-csrfToken"]').getAttribute('content'),res=await item.context.request.post(base+'project/new',{headers:{'X-CSRF-Token':csrf},data:{projectName:label}});assert.equal(res.status(),200);const id=(await res.json()).project_id;created.push({id,item,csrf});return id}
  cleanup=async()=>{for(const project of created)await project.item.context.request.delete(base+'project/'+project.id,{headers:{'X-CSRF-Token':project.csrf}}).catch(()=>{})}
  const projectId=await create(admin,'SSO native history and compile'),projectUrl=base+'project/'+projectId
  await admin.page.goto(projectUrl);const cm=admin.page.locator('.cm-content[contenteditable="true"]').first();await cm.waitFor()
  const manuscript='\\documentclass{article}\n\\begin{document}Native library account writing.\\end{document}\n'
  const expectedSource=manuscript+'\n' // Native CM6 retains its final empty line when replacing the editable source.
  await cm.click();await admin.page.keyboard.press('ControlOrMeta+A');await admin.page.keyboard.insertText(manuscript)
  const doc=await mongo.db().collection('projects').findOne({_id:new ObjectId(projectId)},{projection:{rootFolder:1}}),main=doc.rootFolder[0].docs.find(row=>row.name==='main.tex')
  const read=async()=>{const res=await fetch('http://127.0.0.1:18323/project/'+projectId+'/doc/'+main._id+'?fromVersion=-1');assert.equal(res.status,200);return res.json()}
  for(let attempt=0;attempt<40;attempt++){if((await read()).lines.join('\n')===expectedSource)break;await new Promise(resolve=>setTimeout(resolve,100))}
  assert.equal((await read()).lines.join('\n'),expectedSource)
  await admin.page.reload();await admin.page.locator('.cm-content').first().waitFor();let result
  for(let attempt=0;attempt<3;attempt++){const waiting=admin.page.waitForResponse(res=>new URL(res.url()).pathname.endsWith('/compile')&&res.request().method()==='POST',{timeout:45000});await admin.page.getByRole('button',{name: 'Update preview', exact: true}).click();result=await(await waiting).json();if(result.status!=='too-recently-compiled')break;await new Promise(resolve=>setTimeout(resolve,1100))}
  assert.equal(result.status,'success');const pdf=result.outputFiles.find(file=>file.type==='pdf');assert.ok(pdf);const file=await admin.context.request.get(new URL(pdf.url,projectUrl).href);assert.equal(file.status(),200);assert.equal((await file.body()).subarray(0,4).toString(),'%PDF')
  const history=await admin.context.request.get(projectUrl+'/updates?min_count=1');assert.equal(history.status(),200)
  assert.equal((await editor.context.request.get(projectUrl+'/litralib/sources',{headers:{Accept:'application/json'},maxRedirects:0})).status(),403)
  const csrf=await admin.page.locator('meta[name="ol-csrfToken"]').getAttribute('content');assert.equal((await admin.context.request.post(projectUrl+'/litralib/checklist',{data:{},maxRedirects:0})).status(),403)
  console.log('Native SSO project creation, real OT source save/reload, History, isolated PDF compilation/retrieval, project privacy and CSRF refusal passed')
  const editorProject=await create(editor,'SSO revoked socket'),editorUrl=base+'project/'+editorProject,sockets=[]
  editor.page.on('websocket',socket=>{if(new URL(socket.url()).pathname.startsWith('/writer/socket.io/')){const observed={socket,closed:false};sockets.push(observed);socket.on('close',()=>observed.closed=true)}})
  await editor.page.goto(editorUrl);await editor.page.locator('.cm-content').first().waitFor();assert.ok(sockets.length)
  const before=await mongo.db().collection('projects').findOne({_id:new ObjectId(editorProject)},{projection:{owner_ref:1}})
  const disabled=await admin.context.request.patch(fixture.origin+'/api/settings/accounts/'+editor.person.accountId,{headers:{Origin:fixture.origin},data:{enabled:false}});assert.equal(disabled.status(),200)
  for(let attempt=0;attempt<60&&!sockets.some(item=>item.closed);attempt++)await new Promise(resolve=>setTimeout(resolve,100))
  assert.equal(sockets.some(item=>item.closed),true)
  await new Promise(resolve=>setTimeout(resolve,1700))
  assert.equal((await editor.context.request.get(editorUrl+'/litralib/sources',{headers:{Accept:'application/json'},maxRedirects:0})).status(),401)
  assert.equal(String((await mongo.db().collection('projects').findOne({_id:new ObjectId(editorProject)},{projection:{owner_ref:1}})).owner_ref),String(before.owner_ref))
  const enabled=await admin.context.request.patch(fixture.origin+'/api/settings/accounts/'+editor.person.accountId,{headers:{Origin:fixture.origin},data:{enabled:true}});assert.equal(enabled.status(),200)
  const again=await login(editor.person);created.find(project=>project.id===editorProject).item=again;created.find(project=>project.id===editorProject).csrf=await again.page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  await again.page.goto(editorUrl);await again.page.locator('.cm-content').first().waitFor()
  console.log('Disabled library account loses an already-open native websocket and HTTP access; native project ownership persists and re-enabled account returns to the same project')
  // One sign-in for both: Writer sign-out ends the LitraLib session; LitraLib sign-out ends Writer at its next check.
  const session=async context=>(await context.request.get(fixture.origin+'/api/session')).status()
  const proCsrf=await pro.page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  assert.equal(await session(pro.context),200)
  const out=await pro.context.request.post(base+'logout',{form:{_csrf:proCsrf},maxRedirects:0})
  assert.equal(out.status(),302);assert.equal(out.headers().location,fixture.origin+'/')
  assert.equal(await session(pro.context),401,'signing out of Writer signed LitraLib out')
  const after=await pro.context.request.get(base+'project',{headers:{Accept:'text/html'},maxRedirects:0})
  assert.equal(after.status(),303);assert.ok(after.headers().location.startsWith(fixture.origin+'/api/writing/signin?next='))
  const writing=await login(fixture.people.find(person=>person.role==='editor-pro')),live=[]
  writing.page.on('websocket',socket=>{if(new URL(socket.url()).pathname.startsWith('/writer/socket.io/')){const observed={closed:false};live.push(observed);socket.on('close',()=>observed.closed=true)}})
  const proProject=await create(writing,'SSO sign out together');await writing.page.goto(base+'project/'+proProject);await writing.page.locator('.cm-content').first().waitFor();assert.ok(live.length)
  assert.equal((await writing.context.request.delete(fixture.origin+'/api/session',{headers:{Origin:fixture.origin}})).status(),200)
  const ended=await writing.context.request.get(base+'project/'+proProject,{headers:{Accept:'text/html'},maxRedirects:0})
  assert.equal(ended.status(),303);assert.ok(ended.headers().location.startsWith(fixture.origin+'/api/writing/signin?next='),'at once (LitraLib told Writer), straight to LitraLib sign-in, no Writer login page')
  for(let attempt=0;attempt<60&&!live.some(item=>item.closed);attempt++)await new Promise(resolve=>setTimeout(resolve,100))
  assert.equal(live.some(item=>item.closed),true,'the open editor disconnected')
  const back=await login(fixture.people.find(person=>person.role==='editor-pro'));created.find(project=>project.id===proProject).item=back;created.find(project=>project.id===proProject).csrf=await back.page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  console.log('Signed in to LitraLib, Writer opens with no button; Writer sign-out ends the LitraLib session and lands on its home; LitraLib sign-out ends Writer at once and closes the open editor')
  const mobile=await browser.newContext({viewport:{width:390,height:844}});contexts.push(mobile);const phone=await mobile.newPage();await phone.goto(base+'login?sso=failed');const button=phone.getByRole('link',{name:'Sign in with LitraLib',exact:true});assert.ok((await button.boundingBox()).height>=44);assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await phone.screenshot({path:path.join(runtime,'writer-sso-mobile.png')})

}finally{if(cleanup)await cleanup();await Promise.all(contexts.map(context=>context.close()));await mongo.close();await browser.close()}
