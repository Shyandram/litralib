import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

test('native settings keep CE mode and isolate service ports and data paths', async () => {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-config-'))
  try {
    await fs.writeFile(path.join(runtime, 'secrets.json'), JSON.stringify({ session: 'fixture', api: 'fixture', history: 'fixture', invite: 'fixture' }))
    const output = execFileSync(process.execPath, ['-e', "process.stdout.write(JSON.stringify(require('./integrations/overleaf/native-settings.cjs')))"], {
      env: { ...process.env, LITRALIB_WRITING_RUNTIME: runtime, LITRALIB_URL: 'http://127.0.0.1:18319' }, encoding: 'utf8',
    })
    const settings = JSON.parse(output)
    // Overleaf's feature resolver treats any `overleaf` key as hosted SaaS mode.
    assert.equal(settings.overleaf, undefined)
    assert.match(settings.mongo.url, /^mongodb:\/\/127\.0\.0\.1:18331\/litralib_writing_fixture\?/)
    for (const [name, service] of Object.entries(settings.internal)) {
      if (name === 'load_balancer_agent') { assert.equal(service.load_port, 18334); assert.equal(service.local_port, 18335); continue }
      assert.equal(service.host, '127.0.0.1')
      assert.ok(service.port >= 18321 && service.port <= 18329)
    }
    for (const directory of Object.values(settings.path)) assert.ok(directory.startsWith(runtime + path.sep))
    assert.equal(settings.clsi.nativeRunner, true)
    // Overleaf's own handler: a reader who disconnects mid-download (ERR_STREAM_UNABLE_TO_PIPE) is logged, not fatal.
    assert.equal(settings.catchErrors, true)
    assert.equal(settings.clsi.dockerRunner, false)
    for (const key of ['enableConversions', 'enablePandocConversions', 'enablePdfConversions', 'enablePng2pdfConversions']) assert.equal(settings[key], false)
    assert.equal(settings.allowAnonymousReadAndWriteSharing, false)
  } finally { await fs.rm(runtime, { recursive: true, force: true }) }
})

test('native Writer URL settings match the mounted cookie, socket and upstream link contracts', async () => {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-prefix-config-'))
  try {
    await fs.writeFile(path.join(runtime, 'secrets.json'), JSON.stringify({ session: 'fixture', api: 'fixture', history: 'fixture', invite: 'fixture' }))
    const output = execFileSync(process.execPath, ['-e', "process.stdout.write(JSON.stringify(require('./integrations/overleaf/native-settings.cjs')))"], {
      env: { ...process.env, LITRALIB_WRITING_RUNTIME: runtime, LITRALIB_URL: 'http://127.0.0.1:18319', LITRALIB_WRITING_BASE_PATH: '/writer/' }, encoding: 'utf8',
    })
    const settings = JSON.parse(output)
    assert.equal(settings.publicPath, '/writer/')
    assert.equal(settings.siteUrl + '/user/password/set', 'http://127.0.0.1:18320/writer/user/password/set')
    assert.equal(settings.wsUrl, 'http://127.0.0.1:18320/writer/socket.io')
    assert.equal(settings.cookieName, 'litralib_writing.sid')
    assert.equal(settings.cookiePath, '/writer/')
    assert.equal(settings.sameSiteCookie, 'lax')
    assert.equal(settings.secureCookie, false, 'Only the loopback fixture uses an HTTP cookie')
  } finally { await fs.rm(runtime, { recursive: true, force: true }) }
})

test('Writer uses the Lattice interface unless LITRALIB_WRITING_SHELL=stock backs out to Overleaf\'s layout', async () => {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-config-'))
  try {
    await fs.writeFile(path.join(runtime, 'secrets.json'), JSON.stringify({ session: 'fixture', api: 'fixture', history: 'fixture', invite: 'fixture' }))
    const shell = value => JSON.parse(execFileSync(process.execPath, ['-e', "process.stdout.write(JSON.stringify(require('./integrations/overleaf/native-settings.cjs').litralibShell))"], {
      env: { ...process.env, LITRALIB_WRITING_RUNTIME: runtime, LITRALIB_URL: 'http://127.0.0.1:18319', LITRALIB_WRITING_SHELL: value }, encoding: 'utf8',
    }))
    assert.equal(shell(''), 'lattice')
    assert.equal(shell('lattice'), 'lattice')
    assert.equal(shell('anything'), 'lattice')
    assert.equal(shell('stock'), 'stock')
  } finally { await fs.rm(runtime, { recursive: true, force: true }) }
})
