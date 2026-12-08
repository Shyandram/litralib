// SPDX-License-Identifier: AGPL-3.0-only
// Exercise the real fallback transport without changing browser globals.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { request } from '../../../web/node_modules/playwright/index.mjs'
import { writingFixture } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2])
const { url, baseUrl, storageState } = await writingFixture(runtime)
const api = await request.newContext({ storageState, extraHTTPHeaders: { Origin: new URL(baseUrl).origin } })
let polling
try {
  const projectId = new URL(url).pathname.split('/').at(-1)
  const handshake = await api.get(baseUrl + 'socket.io/1/?projectId=' + projectId, { timeout: 10000 })
  assert.equal(handshake.status(), 200)
  const [session, , , transports] = (await handshake.text()).split(':')
  assert.match(session, /^[A-Za-z0-9_-]+$/)
  assert.ok(transports.includes('xhr-polling'))
  polling = baseUrl + 'socket.io/1/xhr-polling/' + session + '?projectId=' + projectId
  let packets = ''
  for (let attempt = 0; attempt < 3 && !packets.includes('joinProjectResponse'); attempt++) {
    const poll = await api.get(polling, { timeout: 10000 })
    assert.equal(poll.status(), 200)
    packets += await poll.text()
  }
  assert.match(packets, /joinProjectResponse/)
  assert.ok(packets.includes(projectId), 'The native fallback transport receives the authorized project')
  const heartbeat = await api.post(polling, { headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, data: '2::', timeout: 10000 })
  assert.equal(heartbeat.status(), 200)
  console.log('Real prefixed socket.io handshake, authenticated project join, long-poll GET and heartbeat POST passed')
} finally {
  if (polling) await api.get(polling + '&disconnect=1', { timeout: 10000 }).catch(() => {})
  await api.dispose()
}
