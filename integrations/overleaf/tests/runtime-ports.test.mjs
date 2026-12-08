import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import runtimePorts from '../runtime-ports.cjs'
import { nativeOutputConfig } from '../native-nginx.mjs'

test('default fixture and independent trial profiles keep every service port unique',()=>{
  const fixture=runtimePorts('18320'),trial=runtimePorts('18520')
  assert.equal(fixture.gateway,18320);assert.equal(fixture.mongo,18331);assert.equal(fixture.output,18333);assert.equal(fixture.library,18319)
  assert.equal(trial.gateway,18520);assert.equal(trial.mongo,18531);assert.equal(trial.output,18533);assert.equal(trial.library,18519)
  const values=p=>[p.library,p.gateway,...Object.values(p.internal),p.historyV1,p.mongo,p.redis,p.output,p.clsiLoad,p.clsiLocal]
  assert.equal(new Set(values(fixture)).size,17);assert.equal(new Set(values(trial)).size,17)
  assert.ok(values(trial).every(port=>!values(fixture).includes(port)))
  assert.equal(trial.clsiLoad,18534);assert.equal(trial.clsiLocal,18535)
  assert.equal(trial.origin,'http://127.0.0.1:18520');assert.equal(trial.libraryOrigin,'http://127.0.0.1:18519')
})
test('ports cannot be privileged, fractional, overflowed or injected and alternate profiles use distinct cookies',()=>{
  for(const value of ['',0,1024,65521,'18520.0','18520x',' 18520','18520\n','http://127.0.0.1:18520'])assert.throws(()=>runtimePorts(value),/port base/i)
  assert.equal(runtimePorts('1025').library,1024);assert.equal(runtimePorts('65520').clsiLocal,65535)
  assert.equal(runtimePorts('18320').cookieName,'litralib_writing.sid')
  assert.notEqual(runtimePorts('18520').cookieName,runtimePorts('18320').cookieName,'Cookies on the same hostname ignore TCP ports')
})
test('real native settings relocate all internal URLs and scope the trial session without touching public mounts',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'writer-port-settings-'));t.after(()=>fs.rm(root,{recursive:true,force:true}))
  await fs.writeFile(path.join(root,'secrets.json'),JSON.stringify(Object.fromEntries(['api','history','session','jwt','invite'].map(key=>[key,'synthetic']))))
  const output=execFileSync(process.execPath,['-e',"const s=require('./integrations/overleaf/native-settings.cjs');process.stdout.write(JSON.stringify({siteUrl:s.siteUrl,wsUrl:s.wsUrl,allowedOrigins:s.allowedOrigins,mongo:s.mongo,internal:s.internal,apis:s.apis,cookieName:s.cookieName,cookiePath:s.cookiePath,secureCookie:s.secureCookie}))"],{encoding:'utf8',env:{...process.env,LITRALIB_WRITING_RUNTIME:root,LITRALIB_WRITING_PORT_BASE:'18520',LITRALIB_WRITING_BASE_PATH:'/writer/',LITRALIB_URL:'http://127.0.0.1:18519'}})
  const s=JSON.parse(output)
  assert.equal(s.siteUrl,'http://127.0.0.1:18520/writer');assert.equal(s.wsUrl,'http://127.0.0.1:18520/writer/socket.io');assert.deepEqual(s.allowedOrigins,['http://127.0.0.1:18520'])
  assert.match(s.mongo.url,/:18531\//);assert.equal(s.cookieName,runtimePorts('18520').cookieName);assert.equal(s.cookiePath,'/writer/');assert.equal(s.secureCookie,false)
  assert.equal(s.apis.web.url,'http://127.0.0.1:18521');assert.equal(s.apis.documentupdater.url,'http://127.0.0.1:18523');assert.equal(s.apis.clsi.downloadHost,'http://127.0.0.1:18533');assert.equal(s.apis.v1_history.url,'http://127.0.0.1:18530/api')
  assert.equal(s.internal.load_balancer_agent.load_port,18534);assert.equal(s.internal.load_balancer_agent.local_port,18535)
  assert.ok(!JSON.stringify(s).includes('183'))
})
test('the private output server relocates only its listener and retains native output restrictions',()=>{
  const original='server { listen 8080; disable_symlinks on; root /var/lib/overleaf/data/output; }'
  const config=nativeOutputConfig(original,'/tmp/writer-trial',18533)
  assert.match(config,/listen 127\.0\.0\.1:18533;/);assert.match(config,/disable_symlinks on/);assert.match(config,/\/tmp\/writer-trial\/data\/outputDir/)
  assert.throws(()=>nativeOutputConfig(original,'/tmp/writer-trial','18533; bad'),/port/i)
})

test('runtime profiles refuse port changes or unmarked custom-port database reuse',async t=>{
  const {claimRuntimeProfile,verifyReplicaProfile}=await import('../runtime-profile.mjs')
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'writer-runtime-profile-'));t.after(()=>fs.rm(root,{recursive:true,force:true}))
  await claimRuntimeProfile(root,runtimePorts('18520'));await claimRuntimeProfile(root,runtimePorts('18520'))
  await assert.rejects(claimRuntimeProfile(root,runtimePorts('18320')),/profile/)
  const other=await fs.mkdtemp(path.join(os.tmpdir(),'writer-unmarked-profile-'));t.after(()=>fs.rm(other,{recursive:true,force:true}))
  await fs.mkdir(path.join(other,'data/mongo'),{recursive:true});await fs.writeFile(path.join(other,'data/mongo/WiredTiger'),'synthetic')
  await assert.rejects(claimRuntimeProfile(other,runtimePorts('18520')),/fresh runtime/)
  await claimRuntimeProfile(other,runtimePorts('18320'))
  verifyReplicaProfile({_id:'litralib-writing',members:[{host:'127.0.0.1:18531'}]},runtimePorts('18520'))
  assert.throws(()=>verifyReplicaProfile({_id:'litralib-writing',members:[{host:'127.0.0.1:18331'}]},runtimePorts('18520')),/replica/)
  assert.throws(()=>verifyReplicaProfile({_id:'other',members:[{host:'127.0.0.1:18531'}]},runtimePorts('18520')),/replica/)
})

test('synthetic library options override inherited live data, session and Pi credential locations',async()=>{
  const {libraryFixtureOptions}=await import('../examples/library-fixture-options.mjs')
  const options=libraryFixtureOptions('/tmp/isolated-writer-library',runtimePorts('18520'),'/writer/')
  assert.equal(options.dataDir,'/tmp/isolated-writer-library');assert.equal(options.pdfDir,'/tmp/isolated-writer-library/pdfs')
  assert.equal(options.piAgentDir,'/tmp/isolated-writer-library/pi-agent');assert.match(options.piSdkPath,/disabled-pi-sdk/);assert.match(options.piSandboxCommand,/disabled-pi-sandbox/);assert.match(options.codexCommand,/disabled-codex/)
  assert.equal(options.publicOrigin,'');assert.equal(options.writingBase,'http://127.0.0.1:18520/writer/');assert.equal(options.passwordHash,'')
  const {loadConfig}=await import('../../../web/src/config.mjs')
  assert.equal(loadConfig(options).piAgentDir,options.piAgentDir);assert.equal(loadConfig(options).publicOrigin,'')
  assert.ok(options.sessionSecret.length>=32);assert.notEqual(options.sessionSecret,libraryFixtureOptions('/tmp/other',runtimePorts('18520'),'/writer/').sessionSecret)
})
