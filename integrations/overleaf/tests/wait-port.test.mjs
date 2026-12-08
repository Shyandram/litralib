// Writer's services get time to start on a busy disk (2026-11-21: web took longer than 60s while another job deleted
// 30G on the same disk; a plain restart then took 21s). A service that exits still stops the start at once (native.mjs
// child 'exit' handler); waitPort only decides how long a live service may take to open its port.
import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import fs from 'node:fs/promises'
import { waitPort, SERVICE_START_TIMEOUT_MS } from '../wait-port.mjs'

const freePort = () => new Promise(resolve => { const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) }) })

test('a live service has three minutes to open its port', () => {
  assert.equal(SERVICE_START_TIMEOUT_MS, 180000)
})

test('resolves once the port opens, even when that takes a while', async () => {
  const port = await freePort(), server = net.createServer()
  setTimeout(() => server.listen(port, '127.0.0.1'), 600)
  try { await waitPort(port, { timeoutMs: 5000, intervalMs: 50 }) } finally { server.close() }
})

test('names the port when it never opens', async () => {
  const port = await freePort()
  await assert.rejects(waitPort(port, { timeoutMs: 300, intervalMs: 50 }), new RegExp(`Service on ${port} did not start`))
})

test('stops waiting when Writer is stopping', async () => {
  const port = await freePort(), started = Date.now()
  await assert.rejects(waitPort(port, { timeoutMs: 60000, intervalMs: 50, stopping: () => Date.now() - started > 200 }), /did not start/)
  assert.ok(Date.now() - started < 5000)
})

test('native.mjs waits with this helper and its default', async () => {
  const native = await fs.readFile(new URL('../native.mjs', import.meta.url), 'utf8')
  assert.match(native, /import \{ waitPort as waitForPort \} from '\.\/wait-port\.mjs'/)
  assert.match(native, /const waitPort = port => waitForPort\(port, \{ stopping: \(\) => stopping \}\)/)
  assert.doesNotMatch(native, /Date\.now\(\) \+ 60000/)
})
