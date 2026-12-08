// Writer's client for the library's templates (POST /api/writing/agent, actions "templates" and "template-zip"): the
// list (or null from an older library), and one template's zip with its main document and compiler, within 50 MB.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTemplateLibrary, TemplateError } from '../module/templates/client.mjs'

const SECRET = 'b'.repeat(64)
const ID = '11111111-2222-4333-8444-555555555555'
function fake(reply) {
  const sent = []
  const fetcher = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) })
    const { status = 200, type = 'application/json', body, headers = {}, chunks } = reply(sent.at(-1).body)
    const bytes = chunks ?? [typeof body === 'string' || Buffer.isBuffer(body) ? Buffer.from(body) : Buffer.from(JSON.stringify(body))]
    return { ok: status < 400, status, headers: new Headers({ 'content-type': type, ...headers }), body: (async function * () { for (const chunk of bytes) yield chunk })() }
  }
  return { sent, library: createTemplateLibrary({ origin: 'http://127.0.0.1:18319', secret: SECRET, fetcher }) }
}

test('list asks for templates and keeps only well-formed rows', async () => {
  const { library, sent } = fake(() => ({ body: { data: { templates: [{ id: 'kit-ieee', kind: 'kit', name: 'IEEE', venue: 'IEEE', version: '2025', license: { name: 'LPPL', url: 'https://ctan.org/pkg/ieeetran' } }, { id: '../x', name: 'bad' }, { id: ID, kind: 'admin', name: '' }, { id: ID, kind: 'admin', name: 'Mine', description: 'D' }] } } }))
  const list = await library.list('acc')
  assert.deepEqual(sent[0], { url: 'http://127.0.0.1:18319/api/writing/agent', body: { action: 'templates', accountId: 'acc' } })
  assert.deepEqual(list.map(item => item.id), ['kit-ieee', ID])
  assert.deepEqual(list[0].license, { name: 'LPPL', url: 'https://ctan.org/pkg/ieeetran' })
})

test('an older or unreachable library gives null, not an error', async () => {
  assert.equal(await fake(() => ({ status: 400, body: { error: { code: 'INVALID_ACTION', message: 'Unknown action.' } } })).library.list('acc'), null)
  assert.equal(await createTemplateLibrary({ origin: 'http://127.0.0.1:18319', secret: SECRET, fetcher: async () => { throw Error('down') } }).list('acc'), null)
  assert.equal(await createTemplateLibrary({ origin: 'https://example.org', secret: SECRET }).list('acc'), null, 'only a loopback library')
})

test('zip returns the bytes, the main document and the compiler', async () => {
  const { library, sent } = fake(() => ({ type: 'application/zip', body: Buffer.from('PK-zip'), headers: { 'x-template-main': encodeURIComponent('paper/main ä.tex'), 'x-template-compiler': 'xelatex' } }))
  const got = await library.zip('acc', 'kit-ieee')
  assert.deepEqual(sent[0].body, { action: 'template-zip', accountId: 'acc', templateId: 'kit-ieee' })
  assert.equal(got.bytes.toString(), 'PK-zip'); assert.equal(got.main, 'paper/main ä.tex'); assert.equal(got.compiler, 'xelatex')
  const odd = await fake(() => ({ type: 'application/zip', body: 'PK', headers: { 'x-template-main': '%E0%A4%A', 'x-template-compiler': 'context' } })).library.zip('acc', 'kit-ieee')
  assert.deepEqual([odd.main, odd.compiler], ['', 'pdflatex'])
})

test('zip refusals: gone, not a zip, too large, a bad id', async () => {
  await assert.rejects(fake(() => ({ status: 404, body: { error: { code: 'WRITER_TEMPLATE_GONE', message: 'That template is no longer available.' } } })).library.zip('acc', ID), { status: 404, message: 'That template is no longer available.' })
  await assert.rejects(fake(() => ({ type: 'text/html', body: '<html>' })).library.zip('acc', ID), { status: 503 })
  const big = Array.from({ length: 51 }, () => Buffer.alloc(1024 * 1024))
  await assert.rejects(fake(() => ({ type: 'application/zip', chunks: big })).library.zip('acc', ID), { status: 413 })
  await assert.rejects(fake(() => ({ body: {} })).library.zip('acc', '../x'), { status: 404 })
  assert.ok(new TemplateError(404, 'x') instanceof Error)
})
