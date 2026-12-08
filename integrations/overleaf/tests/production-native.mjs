// Synthetic18320 fixture + disposable library18319 (sso-library-fixture.mjs) only; the production gateway (library
// sign-in on, as live) is tested on an ephemeral port.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {createRequire} from 'node:module'
import {randomBytes} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {chromium} from '../../../web/node_modules/playwright/index.mjs'
import {createGateway} from '../native-proxy.mjs'
const runtime=await fs.realpath(process.argv[2]),fixture=JSON.parse(await fs.readFile(path.join(runtime,'sso-fixture.json'),'utf8')),baseUrl='http://127.0.0.1:18320/writer/'
assert.equal(process.env.LITRALIB_WRITING_BASE_PATH,'/writer/','Set LITRALIB_WRITING_BASE_PATH=/writer/')
assert.equal(JSON.parse(await fs.readFile(path.join(runtime,'runtime-profile.json'),'utf8')).portBase,18320)
const source=await fs.realpath(new URL('../../../../overleaf-writing-upstream/',import.meta.url)),require=createRequire(import.meta.url);require(path.join(source,'.pnp.cjs')).setup()
const {MongoClient,ObjectId}=createRequire(path.join(source,'services/web/package.json'))('mongodb-legacy'),mongo=new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing',{serverSelectionTimeoutMS:3000})
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']}),owner=await browser.newContext(),page=await owner.newPage(),gateway=createGateway({webPort:18321,realtimePort:18322,publicPath:'/writer/',publicOrigin:'https://litralib.example.com',production:true})
await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve))
const publicBase='http://127.0.0.1:'+gateway.address().port+'/writer/',nonce=randomBytes(8).toString('hex'),accountFile=path.join(runtime,'release-account-'+nonce+'.json'),email='release-'+nonce+'@fixture.invalid'
let projectId,csrf,root,projectUrl
const execute=promisify(execFile),node=path.join(runtime,'toolchain/node_modules/node-linux-x64/bin/node')
async function upload(name,text,mimeType='text/plain'){const res=await owner.request.post(projectUrl+'/upload?folder_id='+root,{headers:{'X-CSRF-Token':csrf},multipart:{name,qqfile:{name,mimeType,buffer:Buffer.from(text)}}});assert.equal(res.status(),200);return res.json()}
function assertSafe(res){assert.equal(res.status(),200);assert.equal(res.headers()['x-content-type-options'],'nosniff');assert.match(res.headers()['content-security-policy'],/sandbox;/);assert.doesNotMatch(res.headers()['content-security-policy'],/allow-scripts|allow-same-origin/)}
try{
  // Sign in the way people do: a library session, then Writer's login hands over to it.
  const person=fixture.people.find(p=>p.role==='editor')
  assert.equal((await owner.request.post(fixture.origin+'/api/session',{headers:{Origin:fixture.origin},data:{username:person.username,password:person.password}})).status(),200)
  await mongo.connect();await page.goto(baseUrl+'login');await page.waitForURL(baseUrl+'project');csrf=await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  // With library sign-in, Writer's own password routes are closed to the public.
  for(const [method,p] of [['post','login'],['get','login/x'],['get','user/password/reset'],['post','user/password/set'],['get','user/activate'],['get','admin/register']])assert.equal((await owner.request[method](publicBase+p,{headers:{'X-CSRF-Token':csrf},data:{email:'x@fixture.invalid',password:'x'}})).status(),404,method+' '+p)
  for(const p of ['register','%72egister','launchpad','launchpad/register_admin','health_check/mongo','metrics','internal/litralib/project/xxx/figure-manifest'])assert.equal((await owner.request.get(publicBase+p)).status(),404)
  for(const p of ['project','project/owned']){const res=await owner.request.get(publicBase+p);assert.equal(res.status(),200);assert.doesNotMatch(res.headers()['content-security-policy']||'',/sandbox/)}
  const created=await owner.request.post(baseUrl+'project/new',{headers:{'X-CSRF-Token':csrf},data:{projectName:'Release security '+nonce}});assert.equal(created.status(),200);projectId=(await created.json()).project_id;projectUrl=baseUrl+'project/'+projectId
  const project=await mongo.db().collection('projects').findOne({_id:new ObjectId(projectId)},{projection:{rootFolder:1}});root=String(project.rootFolder[0]._id)
  const main=await upload('main.tex','\\documentclass{article}\n\\begin{filecontents*}{evil.html}\n<script>parent.document.body.dataset.writerUnsafe="yes"</script>\n\\end{filecontents*}\n\\begin{document}Release example.\\end{document}')
  const html=await upload('uploaded.html','<script>parent.document.body.dataset.writerUnsafe="yes"</script>','text/html')
  const svg=await upload('uploaded.svg','<svg xmlns="http://www.w3.org/2000/svg"><script>parent.document.body.dataset.writerUnsafe="yes"</script></svg>','image/svg+xml')
  assert.ok((await owner.request.post(projectUrl+'/settings',{headers:{'X-CSRF-Token':csrf},data:{rootDocId:main.entity_id}})).ok())
  for(const file of [html,svg]){const kind=file.entity_type==='doc'?'doc/'+file.entity_id+'/download':'file/'+file.entity_id;const response=await owner.request.get(publicBase+'project/'+projectId+'/'+kind);assertSafe(response);assert.match(response.headers()['content-disposition']||'',/attachment/i)}
  await page.goto(projectUrl);await page.locator('.cm-content').first().waitFor();let result
  for(let attempt=0;attempt<3;attempt++){const waiting=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/compile')&&r.request().method()==='POST',{timeout:45000});await page.getByRole('button',{name: 'Update preview', exact: true}).click();result=await(await waiting).json();if(result.status!=='too-recently-compiled')break;await new Promise(resolve=>setTimeout(resolve,1100))}
  assert.equal(result.status,'success')
  for(const file of result.outputFiles){const parsed=new URL(file.url,projectUrl),res=await owner.request.get(publicBase+parsed.pathname.replace(/^\/writer\//,''));assertSafe(res)}
  const pdf=result.outputFiles.find(file=>file.type==='pdf');assert.ok(pdf)
  const outputUrl=new URL(pdf.url,projectUrl).pathname.replace(/^\/writer\//,'').replace(/output\.pdf(?:$|\?)/,'evil.html')
  const generated=await owner.request.get(publicBase+outputUrl);assertSafe(generated);assert.match(await generated.text(),/writerUnsafe/)
  assert.equal(await page.evaluate(()=>document.body.dataset.writerUnsafe),undefined)
  console.log('Native upload HTML/SVG, doc downloads, generated HTML and every actual build output are nosniff+sandboxed; project dashboard and PDF retrieval work; bootstrap/private public routes are closed')
  const password=randomBytes(24).toString('hex')
  await fs.writeFile(accountFile,JSON.stringify({email,password}),{mode:0o600,flag:'wx'})
  const argv=[new URL('../native.mjs',import.meta.url).pathname,'run',source,runtime,'--fixtures','web','modules/litralib/provision-user.mjs',accountFile]
  await execute(node,argv,{env:{...process.env,LITRALIB_WRITING_BASE_PATH:'/writer/',LITRALIB_WRITING_PORT_BASE:'18320'},maxBuffer:1024*1024})
  const user=await mongo.db().collection('users').findOne({email},{projection:{_id:1,isAdmin:1}});assert.ok(user);assert.notEqual(user.isAdmin,true)
  await assert.rejects(execute(node,[...argv,'--first-admin'],{env:{...process.env,LITRALIB_WRITING_BASE_PATH:'/writer/',LITRALIB_WRITING_PORT_BASE:'18320'},maxBuffer:1024*1024}))
  console.log('Native private-file account provisioning works; account has no administrator rights; first-admin path refuses an existing administrator')
}finally{
  if(projectId&&csrf)await owner.request.delete(projectUrl,{headers:{'X-CSRF-Token':csrf}}).catch(()=>{})
  if(mongo.topology?.isConnected())await mongo.db().collection('users').deleteOne({email})
  await fs.rm(accountFile,{force:true});await mongo.close();await browser.close();gateway.closeAllConnections();await new Promise(resolve=>gateway.close(resolve))
}
