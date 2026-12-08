// Read-only native private-API acceptance; no browser build or provider request.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
const runtime=await fs.realpath(process.argv[2]),profile=JSON.parse(await fs.readFile(path.join(runtime,'runtime-profile.json'),'utf8'))
assert.equal(profile.portBase,18320,'Only the isolated Codex fixture is a target')
const project=JSON.parse(await fs.readFile(path.join(runtime,'project-fixture.json'),'utf8')),url=new URL(project.url)
assert.equal(url.origin,'http://127.0.0.1:18320');const projectId=url.pathname.split('/').at(-1)
const fixture=JSON.parse(await fs.readFile(path.join(runtime,'browser-fixture.json'),'utf8')),people=JSON.parse(await fs.readFile(path.join(runtime,'collaborators-fixture.json'),'utf8')),secrets=JSON.parse(await fs.readFile(path.join(runtime,'secrets.json'),'utf8'))
const here=createRequire(import.meta.url),upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url)
here(new URL('.pnp.cjs',upstream).pathname).setup()
const {MongoClient}=createRequire(new URL('services/web/package.json',upstream))('mongodb-legacy'),mongo=new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing',{serverSelectionTimeoutMS:3000})
try{
  await mongo.connect()
  const users=mongo.db().collection('users'),lookup=async email=>{const user=await users.findOne({$or:[{email},{'emails.email':email}]},{projection:{_id:1}});assert.ok(user);return String(user._id)}
  const owner=await lookup(fixture.email),reader=await lookup(people.reader.email),outsider=await lookup(people.outsider.email)
  const route='/internal/litralib/project/'+projectId+'/bibliography-manifest',authorization='Basic '+Buffer.from('litralib-native:'+secrets.api).toString('base64')
  const get=(actor,authenticated=true,origin='http://127.0.0.1:18321')=>fetch(origin+route+'?user_id='+actor,{headers:authenticated?{Authorization:authorization}:{},signal:AbortSignal.timeout(10000)})
  const anonymous=await get(owner,false);assert.equal(anonymous.status,401);await anonymous.body?.cancel()
  for(const actor of [reader,outsider]){const denied=await get(actor);assert.equal(denied.status,403);await denied.body?.cancel()}
  const response=await get(owner);assert.equal(response.status,200);const manifest=await response.json()
  assert.equal(manifest.projectId,projectId);assert.match(manifest.revision,/^[a-f0-9]{64}$/);assert.ok(Array.isArray(manifest.limited));assert.ok(manifest.documents.length)
  for(const doc of manifest.documents){assert.deepEqual(Object.keys(doc).sort(),['id','path']);assert.match(doc.id,/^[a-f0-9]{24}$/);assert.match(doc.path,/\.bib$/i)}
  assert.match(response.headers.get('cache-control'),/no-store/)
  const exposed=await fetch('http://127.0.0.1:18320/writer'+route+'?user_id='+owner,{redirect:'manual',signal:AbortSignal.timeout(10000)})
  assert.ok([302,401,403,404].includes(exposed.status));await exposed.body?.cancel()
  console.log('Actual private API requires Basic authentication and current writer rights; metadata has only bibliography IDs/paths and is not exposed publicly')
}finally{await mongo.close()}
