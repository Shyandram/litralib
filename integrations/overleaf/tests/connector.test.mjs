import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createPaperlibServer } from '../../../web/src/server.mjs'
import { createLibraryClient, libraryOrigin, citationKey, paperBibtex, researchBrief } from '../module/client.mjs'
import { createHandlers } from '../module/handlers.mjs'

const id = '11111111-2222-4333-8444-555555555555'
const token = 'llat_' + 'a'.repeat(43)

test('connector rejects arbitrary destinations and malformed tokens before network access', async () => {
  assert.equal(libraryOrigin('https://library.example'), 'https://library.example')
  assert.equal(libraryOrigin('http://127.0.0.1:3210'), 'http://127.0.0.1:3210')
  for (const url of ['http://remote.example', 'https://a:b@library.example', 'https://library.example/path', 'https://library.example?token=x', 'file:///etc/passwd', 'ftp://localhost', undefined]) assert.throws(() => libraryOrigin(url))
  let calls = 0
  const client = createLibraryClient({ origin: 'https://library.example', fetcher: async () => { calls++; return Response.json({ data: {} }) } })
  await assert.rejects(client.whoami('bad-token'), e => e.status === 401)
  assert.equal(calls, 0)
  assert.throws(() => client.paper(token, '../settings'))
})

test('requests do not follow redirects and bound unreadable responses', async () => {
  let options
  const client = createLibraryClient({ origin: 'https://library.example', fetcher: async (url, config) => { options = config; return Response.json({ data: { maps: [] } }) } })
  assert.deepEqual(await client.maps(token), { maps: [] })
  assert.equal(options.redirect, 'error')
  assert.equal(options.headers.Authorization, `Bearer ${token}`)
  for (const response of [new Response('bad JSON'), Response.json({ noData: true }), new Response('a'.repeat(2 * 1024 * 1024 + 1))]) {
    const invalid = createLibraryClient({ origin: 'https://library.example', fetcher: async () => response })
    await assert.rejects(invalid.maps(token), e => e.status === 502 && !e.message.includes(token))
  }
})

test('bibliography keys are stable and paper metadata cannot inject LaTeX commands', () => {
  const a = { id, title: 'One', authors: 'Ada; Lin', year: '2026' }
  const b = { ...a, title: 'Changed title', authors: 'Other author' }
  assert.equal(citationKey(a.id), citationKey(b.id))
  assert.match(paperBibtex(a), /author = \{Ada and Lin\}/)
  const hostile = paperBibtex({ ...a, title: '\\input{/etc/passwd} % comment & $money' })
  assert.doesNotMatch(hostile, /\\input\{/)
  assert.match(hostile, /textbackslash/)
  assert.match(hostile, /\\%/)
})

test('research snapshots omit non-current quotations and retain provenance', () => {
  const base = { id, question: 'Question', revision: 4, canvas: { nodes: [] }, findings: [
    { position: 'supports', note: 'My interpretation', evidence: { state: 'current', paperId: id, field: 'abstract', quote: 'A measured result', version: 'version-one', source: { title: 'Source paper' } } },
    ...['restricted', 'outdated', 'missing-paper', 'unknown'].map(state => ({ evidence: { state, quote: `PRIVATE_${state}`, paperId: id } })),
  ] }
  const result = researchBrief(base, 'https://library.example')
  assert.match(result, /A measured result/)
  assert.match(result, /version-one/)
  assert.match(result, /Interpretation: My interpretation/)
  assert.doesNotMatch(result, /PRIVATE_/)
})

async function invoke(handler, input) {
  const response = { code: 200, status(code) { this.code = code; return this }, set() { return this }, json(value) { this.value = value; return this } }
  await handler({ body: input, headers: { 'x-litralib-token': token }, params: { Project_id: 'project-one' } }, response)
  return response
}
test('native imports require explicit research sharing, matching revisions and validated references', async () => {
  const writes = []
  const handlers = createHandlers({
    client: () => ({ origin: 'https://library.example', map: async () => ({ map: { id, question: 'Q', revision: 3, findings: [] } }), paper: async () => ({ paper: { id, title: 'A paper' } }) }),
    userId: () => 'overleaf-user', addDocument: async (...args) => { writes.push(args); return { _id: 'new-doc' } },
  })
  assert.equal((await invoke(handlers.importDocument, { action: 'research', id, revision: 3 })).code, 400)
  assert.equal((await invoke(handlers.importDocument, { action: 'research', id, revision: 2, confirmShared: true })).code, 409)
  assert.equal((await invoke(handlers.importDocument, { action: 'references', ids: [id, id] })).code, 400)
  assert.equal(writes.length, 0)
  const result = await invoke(handlers.importDocument, { action: 'references', ids: [id] })
  assert.equal(result.code, 201)
  assert.match(result.value.name, /^litralib-references-[a-f0-9]{8}\.bib$/)
  assert.equal(writes[0][0], 'project-one')
  assert.equal(writes[0][5], 'overleaf-user')
  assert.match(writes[0][3].join('\n'), /@article/)
  assert.equal((await invoke(handlers.importDocument, { action: 'research', id, revision: 3, confirmShared: true })).code, 201)
  assert.equal(writes.length, 2)
})

test('real LitraLib API keeps account boundaries, scopes and revocation through the connector', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'overleaf-connector-'))
  const app = await createPaperlibServer({ dataDir: dir, password: 'connector-admin-password' })
  try {
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${app.server.address().port}`
    const api = async (route, cookie, method = 'GET', body) => {
      const response = await fetch(origin + route, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
      assert.ok(response.ok, `${method} ${route}: ${response.status}`)
      return response
    }
    const cookieFor = async name => {
      await app.settingsStore.createAccount({ username: name, role: 'user', password: name + '-test-password' })
      return (await api('/api/session', '', 'POST', { username: name, password: name + '-test-password' })).headers.get('set-cookie').split(';')[0]
    }
    const a = await cookieFor('writer-a'), b = await cookieFor('writer-b')
    const makeMap = async (cookie, question) => (await (await api('/api/research/workspaces', cookie, 'POST', { question, subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: question }], edges: [] } })).json()).data
    const mapA = await makeMap(a, 'Writer A notes'), mapB = await makeMap(b, 'Private B notes')
    const mint = async scopes => (await (await api('/api/settings/agent-tokens', a, 'POST', { name: 'Overleaf test', scopes })).json()).data
    const access = await mint(['library:read', 'research:read']), libraryOnly = await mint(['library:read'])
    const paper = await app.store.create({ title: 'A source to cite', authors: 'Ada', note: 'HIDDEN_PRIVATE_NOTE' })
    const client = createLibraryClient({ origin })
    assert.equal((await client.whoami(access.token)).identity.username, 'writer-a')
    const papers = await client.papers(access.token, 'source')
    assert.equal(papers.papers[0].id, paper.id)
    assert.doesNotMatch(JSON.stringify(await client.paper(access.token, paper.id)), /HIDDEN_PRIVATE_NOTE/)
    assert.deepEqual((await client.maps(access.token)).maps.map(m => m.id), [mapA.id])
    await assert.rejects(client.map(access.token, mapB.id), e => e.status === 404)
    await assert.rejects(client.maps(libraryOnly.token), e => e.status === 403)
    await api(`/api/settings/agent-tokens/${access.record.id}`, a, 'DELETE')
    await assert.rejects(client.whoami(access.token), e => e.status === 401)
  } finally { await app.close(); await fs.rm(dir, { recursive: true, force: true }) }
})

test('browser source links use public library origin while API traffic stays private', async () => {
  const privateOrigin='http://127.0.0.1:3210',publicOrigin='https://litralib.example.com',calls=[],writes=[]
  const client=createLibraryClient({origin:privateOrigin,fetcher:async(url)=>{calls.push(url);return Response.json({data:{map:{id,question:'Linked map',revision:1,findings:[]}}})}})
  const handlers=createHandlers({client:()=>client,publicOrigin:()=>publicOrigin,userId:()=> 'owner',addDocument:async(...args)=>{writes.push(args);return{_id:'doc'}}})
  const config=await invoke(handlers.config,{})
  assert.equal(config.value.origin,publicOrigin)
  const preview=await invoke(handlers.query,{action:'preview-map',id})
  assert.match(preview.value.text,/https:\/\/litralib\.example\.com\/research\.html/)
  assert.doesNotMatch(preview.value.text,/127\.0\.0\.1/)
  assert.equal((await invoke(handlers.importDocument,{action:'research',id,revision:1,confirmShared:true})).code,201)
  assert.doesNotMatch(writes[0][3].join('\n'),/127\.0\.0\.1/)
  assert.ok(calls.length>=2&&calls.every(url=>url.startsWith(privateOrigin+'/api/agent/v1/')))
  const bad=createHandlers({client:()=>client,publicOrigin:'http://remote.invalid',userId:()=> 'owner',addDocument:async()=>assert.fail('Invalid public origin must not write')})
  assert.equal((await invoke(bad.config,{})).code,503)
})
