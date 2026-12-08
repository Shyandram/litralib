// Owned fixture launcher only: no live/trial/service installation.
import fs from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
const [command,runtimeArg,sourceArg]=process.argv.slice(2)
if(!['start','health'].includes(command)||!runtimeArg||!sourceArg)throw Error('Usage: node sso-native-runtime.mjs <start|health> <18320 runtime> <pinned source>')
const runtime=await fs.realpath(runtimeArg),source=await fs.realpath(sourceArg),profile=JSON.parse(await fs.readFile(path.join(runtime,'runtime-profile.json'),'utf8'))
if(profile.schema!==1||profile.portBase!==18320)throw Error('Only the owned18320 fixture profile is supported')
const fixture=JSON.parse(await fs.readFile(path.join(runtime,'sso-fixture.json'),'utf8'))
if(fixture.origin!=='http://127.0.0.1:18319')throw Error('Only the disposable18319 library is supported')
Object.assign(process.env,{LITRALIB_WRITING_PROFILE:'fixtures',LITRALIB_WRITING_SSO_ENABLED:'1',LITRALIB_WRITING_SSO_TTL_MS:'1500',LITRALIB_WRITING_PORT_BASE:'18320',LITRALIB_WRITING_BASE_PATH:'/writer/',LITRALIB_URL:fixture.origin,LITRALIB_PUBLIC_URL:fixture.origin,PAPERLIB_WRITER_SSO_SECRET:fixture.secret})
delete process.env.PAPERLIB_ARXIV_GATE_DIR
// Git (module/git): the local file:// transport is allowed under <runtime>/git-test-root only (a fixtures profile; never
// production). git-native.mjs finds the same folder from the runtime path it is given and makes its bare repositories there.
const gitTestRoot=path.join(runtime,'git-test-root')
await fs.mkdir(gitTestRoot,{recursive:true,mode:0o700})
process.env.LITRALIB_WRITING_GIT_TEST_ROOT=gitTestRoot
const launcher=fileURLToPath(new URL('../native.mjs',import.meta.url))
process.argv=[process.execPath,launcher,command==='start'?'start':'run',source,runtime,'--fixtures',...(command==='health'?['web','modules/litralib/operator-health.mjs']:[])]
if(command==='start')console.log('Owned SSO fixture supervisor PID '+process.pid)
await import(launcher)
