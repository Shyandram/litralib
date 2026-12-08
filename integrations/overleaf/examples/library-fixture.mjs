// SPDX-License-Identifier: AGPL-3.0-only
// Real LitraLib server with synthetic data for the native writing acceptance flow.
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import runtimePorts from '../runtime-ports.cjs'
import { libraryFixtureOptions } from './library-fixture-options.mjs'
import { normalizePublicPath } from '../module/public-path.mjs'
import { createPaperlibServer } from '../../../web/src/server.mjs'
const ports = runtimePorts()
const statePath = process.argv[2]
if (!statePath || !path.isAbsolute(statePath)) throw new Error('Provide an absolute path for private fixture state JSON')
const dataDir = await fs.mkdtemp(path.join(path.dirname(statePath), 'library-data-'))
const app = await createPaperlibServer(libraryFixtureOptions(dataDir, ports, normalizePublicPath(process.env.LITRALIB_WRITING_BASE_PATH)))
let closing = false
async function close() {
  if (closing) return
  closing = true
  await app.close()
  await fs.rm(dataDir, { recursive: true, force: true })
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => close().then(() => process.exit(0)))
try {
  const password = crypto.randomBytes(24).toString('base64url')
  await app.settingsStore.createAccount({ username: 'writing-example', role: 'user', password })
  const paper = await app.store.create({ title: 'Attention Is All You Need', authors: 'Ashish Vaswani; Noam Shazeer', year: 2017, venue: 'NeurIPS', arxiv: '1706.03762', abstract: 'Synthetic test metadata for the writing workflow.', note: 'PRIVATE_FIXTURE_NOTE_DO_NOT_EXPORT' })
  await new Promise((resolve, reject) => { app.server.once('error', reject); app.server.listen(ports.library, '127.0.0.1', resolve) })
  const origin = ports.libraryOrigin
  const api = async (route, body, cookie) => {
    const response = await fetch(origin + route, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) })
    if (!response.ok) throw new Error(`Fixture API ${route}: ${response.status}`)
    return response
  }
  const cookie = (await api('/api/session', { username: 'writing-example', password })).headers.get('set-cookie').split(';')[0]
  const token = (await (await api('/api/settings/agent-tokens', { name: 'Native writing example', scopes: ['library:read', 'research:read'] }, cookie)).json()).data.token
  const otherPassword = crypto.randomBytes(24).toString('base64url')
  await app.settingsStore.createAccount({ username: 'other-writer', role: 'user', password: otherPassword })
  const otherCookie = (await api('/api/session', { username: 'other-writer', password: otherPassword })).headers.get('set-cookie').split(';')[0]
  const otherToken = (await (await api('/api/settings/agent-tokens', { name: 'Other writer', scopes: ['library:read', 'research:read'] }, otherCookie)).json()).data.token
  const map = (await (await api('/api/research/workspaces', {
    question: 'How does attention support sequence modeling?', paperIds: [paper.id], subquestions: [], findings: [], answer: 'Compare attention with recurrent baselines; this is a working interpretation.', nextSteps: 'Check results against the original paper.',
    canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'How does attention support sequence modeling?' }], edges: [] },
  }, cookie)).json()).data
  await fs.writeFile(statePath, JSON.stringify({ origin, username: 'writing-example', password, token, otherToken, paperId: paper.id, mapId: map.id }) + '\n', { mode: 0o600 })
  await fs.chmod(statePath, 0o600)
  console.log(`Synthetic LitraLib is ready at ${origin}. Private connection details written to the specified state file.`)
} catch (error) { await close(); throw error }
