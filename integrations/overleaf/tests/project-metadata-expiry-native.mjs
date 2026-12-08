// Runs only against the Codex18320 disposable native fixture. No live/owner-trial access.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {createRequire} from 'node:module'
import {randomBytes} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {chromium} from '../../../web/node_modules/playwright/index.mjs'
import {writingFixture} from './fixture-browser.mjs'
const runtime=await fs.realpath(process.argv[2]),{url,baseUrl,storageState}=await writingFixture(runtime),profile=JSON.parse(await fs.readFile(path.join(runtime,'runtime-profile.json'),'utf8'))
assert.equal(profile.portBase,18320);assert.equal(new URL(baseUrl).pathname,'/writer/')
const source=await fs.realpath(new URL('../../../../overleaf-writing-upstream/',import.meta.url)),web=path.join(source,'services/web'),require=createRequire(import.meta.url);require(path.join(source,'.pnp.cjs')).setup()
const{MongoClient,ObjectId}=createRequire(path.join(web,'package.json'))('mongodb-legacy'),mongo=new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing',{serverSelectionTimeoutMS:3000}),nonce=randomBytes(8).toString('hex'),scriptName='litralib-expiry-fixture-'+nonce+'.mjs',scriptPath=path.join(web,scriptName),ids=[]
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']}),owner=await browser.newContext({storageState}),page=await owner.newPage()
let csrf
try{
  await mongo.connect();await page.goto(url);await page.locator('.cm-content').first().waitFor();csrf=await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  for(const kind of['target','other']){const created=await owner.request.post(baseUrl+'project/new',{headers:{'X-CSRF-Token':csrf},data:{projectName:'Writer metadata lifecycle '+nonce+' '+kind}});assert.equal(created.status(),200);ids.push((await created.json()).project_id)}
  for(const projectId of ids){
    await mongo.db().collection('litralibSubmissionChecklists').insertOne({_id:projectId,schema:1,revision:randomBytes(16).toString('hex'),settings:{wordBudget:null,pageBudget:null,deadline:null},items:[]})
    for(const ownerId of['c'.repeat(24),'d'.repeat(24)]){
      await mongo.db().collection('litralibAuditReports').insertOne({_id:ownerId+':'+projectId,owner:ownerId,project:projectId,schema:1,revision:1,entries:[]})
      await mongo.db().collection('litralibFigureEdits').insertOne({_id:ownerId+':'+projectId,owner:ownerId,project:projectId,schema:1,revision:1,plans:[]})
    }
  }
  const script=String.raw`
import assert from 'node:assert/strict'
import mongodb from 'mongodb-legacy'
import ProjectDeleter from './app/src/Features/Project/ProjectDeleter.mjs'
import {getCollectionInternal} from './app/src/infrastructure/mongodb.mjs'
assert.equal(process.env.LITRALIB_WRITING_PORT_BASE,'18320')
assert.match(process.env.MONGO_URL,/^mongodb:\/\/127\.0\.0\.1:18331\/litralib_writing_fixture\?/)
const [targetId,otherId,nonce]=process.argv.slice(2),target=new mongodb.ObjectId(targetId),other=new mongodb.ObjectId(otherId)
const projects=await getCollectionInternal('projects'),deleted=await getCollectionInternal('deletedProjects'),checklists=await getCollectionInternal('litralibSubmissionChecklists'),audits=await getCollectionInternal('litralibAuditReports'),figures=await getCollectionInternal('litralibFigureEdits')
for(const[id,kind]of[[target,'target'],[other,'other']])assert.equal((await projects.findOne({_id:id})).name,'Writer metadata lifecycle '+nonce+' '+kind)
async function retained(id){assert.equal(await checklists.countDocuments({_id:id}),1);assert.equal(await audits.countDocuments({project:id}),2);assert.equal(await figures.countDocuments({project:id}),2)}
await ProjectDeleter.promises.expireDeletedProject(other);await retained(otherId)
await ProjectDeleter.promises.deleteProject(target);assert.equal(await projects.findOne({_id:target}),null);await retained(targetId)
await ProjectDeleter.promises.undeleteProject(target);assert.ok(await projects.findOne({_id:target}));await retained(targetId)
console.log('Actual native active-project guard, recoverable deletion and undelete preserve checklist/audit/figure metadata')
await ProjectDeleter.promises.deleteProject(target);await ProjectDeleter.promises.expireDeletedProject(target)
assert.equal(await checklists.countDocuments({_id:targetId}),0);assert.equal(await audits.countDocuments({project:targetId}),0);assert.equal(await figures.countDocuments({project:targetId}),0);await retained(otherId)
const tombstone=await deleted.findOne({'deleterData.deletedProjectId':target});assert.ok(tombstone);assert.equal(tombstone.project,null)
console.log('Actual native projectExpired promise hook removes shared/all private target metadata before final PII redaction; another active project is preserved')
process.exit(0)
`
  await fs.writeFile(scriptPath,script,{flag:'wx'})
  const node=path.join(runtime,'toolchain/node_modules/node-linux-x64/bin/node'),command=new URL('../native.mjs',import.meta.url).pathname
  const{stdout}=await promisify(execFile)(node,[command,'run',source,runtime,'--fixtures','web',scriptName,...ids,nonce],{cwd:new URL('../../../',import.meta.url).pathname,env:{...process.env,LITRALIB_WRITING_PORT_BASE:'18320',LITRALIB_WRITING_BASE_PATH:'/writer/',LITRALIB_URL:'http://127.0.0.1:18319'},timeout:90000,maxBuffer:2*1024*1024})
  for(const line of stdout.split('\n'))if(line.startsWith('Actual native'))console.log(line)
}finally{
  try{for(const id of ids){if(await mongo.db().collection('projects').findOne({_id:new ObjectId(id)}))assert.ok((await owner.request.delete(baseUrl+'Project/'+id,{headers:{'X-CSRF-Token':csrf}})).ok());await mongo.db().collection('litralibSubmissionChecklists').deleteOne({_id:id});await mongo.db().collection('litralibAuditReports').deleteMany({project:id});await mongo.db().collection('litralibFigureEdits').deleteMany({project:id})}}
  finally{await fs.rm(scriptPath,{force:true});await mongo.close();await browser.close()}
}
