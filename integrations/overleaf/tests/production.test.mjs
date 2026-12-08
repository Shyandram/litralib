import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { claimRuntimeProfile } from '../runtime-profile.mjs'
const require = createRequire(import.meta.url)
const ports = require('../runtime-ports.cjs')(18400)
const env = { LITRALIB_WRITING_PROFILE: 'production', LITRALIB_WRITING_PORT_BASE: '18400', LITRALIB_WRITING_BASE_PATH: '/writer/', LITRALIB_WRITING_PUBLIC_ORIGIN: 'https://litralib.example.com', LITRALIB_PUBLIC_URL: 'https://litralib.example.com', LITRALIB_URL: 'http://127.0.0.1:18300', PAPERLIB_ARXIV_GATE_DIR: '/srv/litralib/run/arxiv-gate' }
test('production contract requires explicit HTTPS, private library, gate and separate namespace', async () => {
  const { runtimeContract } = await import('../runtime-contract.cjs')
  const profile = runtimeContract(env)
  assert.equal(profile.production, true)
  assert.equal(profile.database, 'litralib_writing')
  assert.equal(profile.replica, 'litralib-writing-production')
  assert.equal(profile.publicOrigin, env.LITRALIB_WRITING_PUBLIC_ORIGIN)
  for (const mutation of [ { LITRALIB_WRITING_PUBLIC_ORIGIN: 'http://example.com' }, { LITRALIB_WRITING_PUBLIC_ORIGIN: 'https://x.test/path' }, { LITRALIB_URL: 'https://public.test' }, { PAPERLIB_ARXIV_GATE_DIR: '' }, { LITRALIB_WRITING_PORT_BASE: '18320' }, { LITRALIB_WRITING_PROFILE: 'typo' } ]) assert.throws(() => runtimeContract({ ...env, ...mutation }))
})
test('production runtime refuses fixture marks and unmarked existing data', async () => {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-prod-'))
  try {
    await claimRuntimeProfile(runtime, ports, { production: true })
    await claimRuntimeProfile(runtime, ports, { production: true })
    await assert.rejects(claimRuntimeProfile(runtime, ports))
    await fs.writeFile(path.join(runtime, 'runtime-profile.json'), JSON.stringify({ schema: 1, portBase: 18400 }))
    await assert.rejects(claimRuntimeProfile(runtime, ports, { production: true }))
  } finally { await fs.rm(runtime, { recursive: true, force: true }) }
})

test('production settings use secure mounted cookies and reject permissive secrets', async () => {
  const { execFileSync } = await import('node:child_process')
  const { randomBytes } = await import('node:crypto')
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-prod-settings-'))
  try {
    const secrets = Object.fromEntries(['session','api','history','jwt','invite'].map(key => [key,randomBytes(32).toString('hex')]))
    await fs.writeFile(path.join(runtime,'secrets.json'),JSON.stringify(secrets),{mode:0o600})
    const run=()=>JSON.parse(execFileSync(process.execPath,['-e',"process.stdout.write(JSON.stringify(require('./integrations/overleaf/native-settings.cjs')))"],{env:{...env,PATH:process.env.PATH,LITRALIB_WRITING_RUNTIME:runtime},encoding:'utf8',stdio:['ignore','pipe','pipe']}))
    const settings=run()
    assert.equal(settings.secureCookie,true)
    assert.equal(settings.cookiePath,'/writer/')
    assert.equal(settings.siteUrl,'https://litralib.example.com/writer')
    assert.equal(settings.wsUrl,'https://litralib.example.com/writer/socket.io')
    assert.equal(settings.nav.header_extras[0].url,'https://litralib.example.com')
    assert.deepEqual(settings.nav.right_footer,[{text:'Source code (AGPL)',url:'https://litralib.example.com/writer-source/'}],'every page offers the modified source')
    assert.match(settings.mongo.url,/18411\/litralib_writing\?replicaSet=litralib-writing-production$/)
    assert.equal(settings.disableLinkSharing,true)
    assert.deepEqual(settings.enabledLinkedFileTypes,[])
    assert.equal(settings.overleaf,undefined)
    await fs.chmod(path.join(runtime,'secrets.json'),0o644)
    assert.throws(run)
  } finally { await fs.rm(runtime,{recursive:true,force:true}) }
})
