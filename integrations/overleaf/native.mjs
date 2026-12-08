// SPDX-License-Identifier: AGPL-3.0-only
// Foreground native stack; explicit fixture or production profile, loopback only.
import fs from 'node:fs/promises'
import path from 'node:path'
import net from 'node:net'
import { randomBytes } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createGateway } from './native-proxy.mjs'
import { recordBuildMount, verifyBuildMount, invalidateBuildMount } from './build-mount.mjs'
import { normalizePublicPath } from './module/public-path.mjs'
import { nativeOutputConfig } from './native-nginx.mjs'
import contract from './runtime-contract.cjs'
import { claimRuntimeProfile } from './runtime-profile.mjs'
import {ssoEnabled,ssoTtl,serviceEnvironment} from './module/sso/config.mjs'
import { buildSandbox, checkSandbox, stopRuntimeJobs } from './compiler/lifecycle.mjs'
import { waitPort as waitForPort } from './wait-port.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const publicPath = normalizePublicPath(process.env.LITRALIB_WRITING_BASE_PATH)
const [command, sourceArg, runtimeArg, ...args] = process.argv.slice(2)
const production = args.includes('--production'), fixtures = args.includes('--fixtures')
if (production === fixtures) throw new Error('Choose exactly one explicit --fixtures or --production profile')
if (process.env.LITRALIB_WRITING_PROFILE && process.env.LITRALIB_WRITING_PROFILE !== (production ? 'production' : 'fixtures')) throw new Error('Writer profile flag and environment disagree')
process.env.LITRALIB_WRITING_PROFILE = production ? 'production' : 'fixtures'
const profile = contract.runtimeContract(), ports = profile.ports
const enableSso=ssoEnabled(), ssoSecret=process.env.PAPERLIB_WRITER_SSO_SECRET
if(enableSso && ['start','run'].includes(command)) serviceEnvironment({},'web',{enabled:true,secret:ssoSecret})
if (!['check', 'build', 'build-sandbox', 'start', 'run'].includes(command) || !sourceArg || !runtimeArg ) {
  throw new Error('Usage: node native.mjs <check|build|build-sandbox|start|run> <Overleaf checkout> <native runtime> <--fixtures|--production> [service script args...]')
}
const source = await fs.realpath(sourceArg), runtime = await fs.realpath(runtimeArg)
if (production) {
  const info = await fs.lstat(runtime)
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) throw new Error('Production runtime must be an owned private directory (0700)')
}
await claimRuntimeProfile(runtime, ports, { production })
const pin = JSON.parse(await fs.readFile(path.join(here, 'upstream.json'), 'utf8'))
if (execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim() !== pin.commit) throw new Error('Wrong Overleaf source revision')
const node = path.join(runtime, 'toolchain/node_modules/node-linux-x64/bin/node')
const yarn = path.join(runtime, 'toolchain/node_modules/@yarnpkg/cli-dist/bin/yarn.js')
const mongo = path.join(runtime, 'mongodb-linux-x86_64-ubuntu2404-8.0.17/bin/mongod')
const redis = path.join(runtime, 'system/usr/bin/redis-server')
const nginx = process.env.NGINX_BIN || '/usr/sbin/nginx'
for (const file of [node, yarn, mongo, redis, nginx, path.join(runtime, 'system/usr/bin/qpdf'), path.join(runtime, 'system/usr/bin/latexmk'), path.join(runtime, 'system/usr/bin/texcount'), path.join(source, '.pnp.cjs')]) await fs.access(file)
if (execFileSync(node, ['--version'], { encoding: 'utf8' }).trim() !== 'v24.18.1') throw new Error('Use the pinned Node 24.18.1 toolchain')
execFileSync(process.execPath, [path.join(here, 'prepare.mjs'), source, '--check'], { stdio: 'inherit' })
for (const folder of ['logs', 'data/nginx', 'data/mongo', 'data/redis', 'data/template-files', 'data/docstore', 'data/history/global-blobs', 'data/history/project-blobs', 'data/history/chunks', 'data/history/zips', 'data/dumpFolder', 'data/uploadFolder', 'data/projectHistories', 'data/compilesDir', 'data/clsiCacheDir', 'data/outputDir']) await fs.mkdir(path.join(runtime, folder), { recursive: true, mode: 0o700 })
const nginxConfig = path.join(runtime, 'nginx.conf')
await fs.writeFile(nginxConfig, nativeOutputConfig(await fs.readFile(path.join(source, 'server-ce/nginx/clsi-nginx.conf'), 'utf8'), runtime, ports.output))
const secretsPath = path.join(runtime, 'secrets.json')
try {
  await fs.writeFile(secretsPath, JSON.stringify(Object.fromEntries(['session', 'api', 'history', 'jwt', 'invite'].map(key => [key, randomBytes(32).toString('hex')]))) + '\n', { flag: 'wx', mode: 0o600 })
} catch (error) { if (error.code !== 'EEXIST') throw error }
const secrets = contract.readSecrets(runtime, production)
const mongoUrl = `mongodb://127.0.0.1:${ports.mongo}/${profile.database}?replicaSet=${profile.replica}`
const historyRoot = path.join(runtime, 'data/history')
const library = new URL(profile.libraryOrigin)
if (!['127.0.0.1', 'localhost', '[::1]'].includes(library.hostname) || library.username || library.password || library.pathname !== '/' || library.search || library.hash) throw new Error('Fixture launcher requires a loopback library origin')
// Deliberately do not inherit cloud credentials or unrelated application secrets.
const env = {
  PATH: `${path.dirname(node)}:${path.join(runtime, 'system/usr/bin')}:/usr/local/bin:/usr/bin:/bin`,
  LD_LIBRARY_PATH: path.join(runtime, 'system/usr/lib/x86_64-linux-gnu'),
  LANG: 'C.UTF-8', NODE_ENV: 'production', LISTEN_ADDRESS: '127.0.0.1',
  OVERLEAF_CONFIG: path.join(here, 'native-settings.cjs'),
  LITRALIB_WRITING_PROFILE: production ? 'production' : 'fixtures',
  LITRALIB_WRITING_SSO_ENABLED: enableSso?'1':'0', LITRALIB_WRITING_SSO_TTL_MS: String(ssoTtl()),
  LITRALIB_WRITING_PUBLIC_ORIGIN: profile.publicOrigin, LITRALIB_PUBLIC_URL: profile.publicLibraryOrigin,
  LITRALIB_WRITING_RUNTIME: runtime, LITRALIB_URL: library.origin, LITRALIB_WRITING_BASE_PATH: publicPath, LITRALIB_WRITING_PORT_BASE: String(ports.gateway),
  MONGO_CONNECTION_STRING: mongoUrl, MONGO_URL: mongoUrl,
  REDIS_HOST: '127.0.0.1', REDIS_PORT: String(ports.redis),
  ...(process.env.PAPERLIB_ARXIV_GATE_DIR ? { PAPERLIB_ARXIV_GATE_DIR: process.env.PAPERLIB_ARXIV_GATE_DIR } : {}),
  // Back-out switch for the Lattice interface (stock = Overleaf's layout); see web/docs/writer-lattice-redesign.md.
  ...(process.env.LITRALIB_WRITING_SHELL === 'stock' ? { LITRALIB_WRITING_SHELL: 'stock' } : {}),
  ...(process.env.LITRALIB_WRITING_COMMENTS === 'off' ? { LITRALIB_WRITING_COMMENTS: 'off' } : {}),
  // Git clone/pull/push switch (module/git); the local file:// test root never reaches a production profile.
  ...(process.env.LITRALIB_WRITING_GIT === 'off' ? { LITRALIB_WRITING_GIT: 'off' } : {}),
  // GitHub (SSH keys) is shelved: on only with LITRALIB_WRITING_GIT_GITHUB=on; otherwise Git is Overleaf only.
  ...(process.env.LITRALIB_WRITING_GIT_GITHUB === 'on' ? { LITRALIB_WRITING_GIT_GITHUB: 'on' } : {}),
  ...(!production && process.env.LITRALIB_WRITING_GIT_TEST_ROOT && path.isAbsolute(process.env.LITRALIB_WRITING_GIT_TEST_ROOT) ? { LITRALIB_WRITING_GIT_TEST_ROOT: process.env.LITRALIB_WRITING_GIT_TEST_ROOT } : {}),
  WEB_API_USER: 'litralib-native', WEB_API_PASSWORD: secrets.api,
  SESSION_SECRET: secrets.session, COOKIE_NAME: ports.cookieName,
  STAGING_PASSWORD: secrets.history, V1_HISTORY_PASSWORD: secrets.history,
  V1_HISTORY_FULL_HOST: `http://127.0.0.1:${ports.historyV1}/api`,
  OT_JWT_AUTH_KEY: secrets.jwt, OT_JWT_AUTH_ALG: 'HS256',
  PORT: String(ports.historyV1), CLUSTER_WORKERS: '1',
  NODE_OPTIONS: `--require=${path.join(source, '.pnp.cjs')} --import=${path.join(source, '.pnp.register.mjs')}`,
  NODE_CONFIG: JSON.stringify({
    persistor: { backend: 'fs', useSubdirectories: true },
    mongo: { uri: mongoUrl }, basicHttpAuth: { password: secrets.history },
    jwtAuth: { key: secrets.jwt, algorithm: 'HS256' },
    blobStore: { globalBucket: path.join(historyRoot, 'global-blobs'), projectBucket: path.join(historyRoot, 'project-blobs') },
    chunkStore: { bucket: path.join(historyRoot, 'chunks') }, zipStore: { bucket: path.join(historyRoot, 'zips') },
    projectHistory: { host: '127.0.0.1', port: String(ports.internal.history) },
    redis: { history: { host: '127.0.0.1', port: ports.redis }, lock: { host: '127.0.0.1', port: ports.redis } },
    useDeleteObjects: 'false',
  }),
}
let supervisedChildren
const envFor=service=>serviceEnvironment(env,service,{enabled:enableSso,secret:ssoSecret})
function run(binary, argv, cwd = source, stdio = 'inherit', service) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, argv, { cwd, env:envFor(service), stdio, detached: !!supervisedChildren })
    supervisedChildren?.push(child)
    child.on('error', reject)
    child.on('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${path.basename(binary)} exited ${code ?? signal}`)))
  })
}
if (command === 'build-sandbox') {
  await buildSandbox(runtime)
  await checkSandbox(runtime)
  console.log('Native compiler sandbox built and verified.')
} else if (command === 'check') {
  await checkSandbox(runtime)
  for (const [binary, argv] of [[nginx, ['-t', '-p', runtime + '/', '-c', nginxConfig]], [path.join(runtime, 'system/usr/bin/qpdf'), ['--version']], [mongo, ['--version']], [redis, ['--version']], [path.join(runtime, 'system/usr/bin/latexmk'), ['--version']], ['pdflatex', ['--version']]]) await run(binary, argv)
  console.log('Native dependencies and module registration verified.')
} else if (command === 'build') {
  await invalidateBuildMount(source)
  await run(node, [yarn, 'workspace', '@overleaf/web', 'webpack:production'])
  await recordBuildMount(source, publicPath, pin.commit)
} else if (command === 'run') {
  const [service, script, ...scriptArgs] = args.filter(arg => !['--fixtures','--production'].includes(arg))
  if (!/^[a-z-]+$/.test(service || '') || !script || path.isAbsolute(script) || script.split('/').includes('..')) throw new Error('Provide a service and a relative script path')
  await run(node, [script, ...scriptArgs], path.join(source, 'services', service), 'inherit', service)
} else {
  await verifyBuildMount(source, publicPath, pin.commit)
  // Refuse occupied ports before starting anything; never attach to an existing database.
  for (let port = ports.gateway; port <= ports.clsiLocal; port++) await new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', () => reject(new Error(`Port ${port} is already occupied`)))
    server.listen(port, '127.0.0.1', () => server.close(resolve))
  })
  await checkSandbox(runtime)
  await stopRuntimeJobs(runtime)
  const children = [], handles = []
  supervisedChildren = children
  let stopping = false, stopPromise, gateway
  function stop() {
    // Child exit, startup catch and signals must all await the same cleanup.
    if (stopPromise) return stopPromise
    stopping = true
    stopPromise = (async () => {
      gateway?.close()
      for (const child of [...children].reverse()) {
        if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue
        try { process.kill(-child.pid, 'SIGTERM') } catch (error) { if (error.code !== 'ESRCH') throw error }
        await new Promise(resolve => {
          const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL') } catch {} resolve() }, 5000)
          child.once('exit', () => { clearTimeout(timer); resolve() })
        })
      }
      await stopRuntimeJobs(runtime)
      for (const handle of handles) await handle.close()
    })()
    return stopPromise
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stop().then(() => process.exit(0)) })
  async function start(name, binary, argv, cwd = source) {
    if (stopping) throw new Error('Writer is stopping')
    const handle = await fs.open(path.join(runtime, 'logs', `${name}.log`), 'a', 0o600)
    if (stopping) { await handle.close(); throw new Error('Writer is stopping') }
    handles.push(handle)
    const child = spawn(binary, argv, { cwd, env:envFor(name), detached: true, stdio: ['ignore', handle.fd, handle.fd] })
    children.push(child)
    child.once('error', error => { console.error(`${name}: ${error.message}`); stop().then(() => process.exit(1)) })
    child.once('exit', code => { if (!stopping) { console.error(`${name} exited (${code}); see its log`); stop().then(() => process.exit(1)) } })
  }
  const waitPort = port => waitForPort(port, { stopping: () => stopping })
  try {
    await start('mongo', mongo, ['--bind_ip', '127.0.0.1', '--port', String(ports.mongo), '--dbpath', path.join(runtime, 'data/mongo'), '--replSet', profile.replica, '--wiredTigerCacheSizeGB', '0.25'])
    await start('redis', redis, ['--bind', '127.0.0.1', '--port', String(ports.redis), '--dir', path.join(runtime, 'data/redis'), '--appendonly', 'yes'])
    await waitPort(ports.mongo); await waitPort(ports.redis)
    await run(node, [path.join(here, 'native-init.mjs'), source])
    await start('nginx', nginx, ['-p', runtime + '/', '-c', nginxConfig])
    await waitPort(ports.output)
    await run(node, [yarn, 'workspace', '@overleaf/migrations', 'migrations', 'migrate', '-t', 'server-ce'])
    const services = ['web', 'real-time', 'document-updater', 'clsi', 'filestore', 'docstore', 'chat', 'notifications', 'project-history', 'history-v1']
    for (const service of services) {
      const cwd = path.join(source, 'services', service)
      const pkg = JSON.parse(await fs.readFile(path.join(cwd, 'package.json'), 'utf8'))
      const entry = pkg.main || (service === 'web' ? 'app.mjs' : 'app.js')
      await start(service, node, [entry], cwd)
    }
    for (let port = ports.internal.web; port <= ports.historyV1; port++) await waitPort(port)
    gateway = createGateway({ publicPath, webPort: ports.internal.web, realtimePort: ports.internal.realTime, publicOrigin: profile.publicOrigin, production, singleSignOn:enableSso })
    await new Promise((resolve, reject) => { gateway.once('error', reject); gateway.listen(ports.gateway, '127.0.0.1', resolve) })
    console.log('Native Overleaf is ready at ' + profile.publicOrigin + publicPath + (production ? ' (production profile; loopback gateway only).' : ' (fixture development only).') + ' Ctrl+C stops this runtime. Logs: ' + path.join(runtime, 'logs'))
  } catch (error) { await stop(); throw error }
}
