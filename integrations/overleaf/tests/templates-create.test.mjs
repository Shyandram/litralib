// Writer starts a project from a library template (Overleaf's own zip import, then the main document and compiler)
// or as a copy of a project the person owns (Overleaf's own duplicate, plus the spelling language). A template that is
// gone creates nothing; the temp zip is always removed; the same request ID opens the same project.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createProjectStarter, createTemplateRoutes } from '../module/templates/create.mjs'
import { TemplateError } from '../module/templates/client.mjs'

const USER = 'd'.repeat(24), OTHER = 'f'.repeat(24), SOURCE = 'c'.repeat(24), NEW = 'e'.repeat(24), ACC = '99999999-2222-4333-8444-555555555555'
const REQ = '22222222-2222-4333-8444-555555555555'
async function setup(over = {}) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'templates-create-'))
  const calls = []
  const deps = {
    library: { list: async () => [{ id: 'kit-ieee', name: 'IEEE' }], zip: async (accountId, id) => { calls.push(['zip', accountId, id]); return { bytes: Buffer.from('PK'), main: 'paper/main.tex', compiler: 'xelatex' } } },
    importZip: async (user, name, file) => { calls.push(['import', user, name, (await fs.readFile(file)).toString()]); return NEW },
    setRootDocFromName: async (project, main) => { calls.push(['main', project, main]) },
    setCompiler: async (project, compiler) => { calls.push(['compiler', project, compiler]) },
    duplicate: async (user, project, name) => { calls.push(['duplicate', user, project, name]); return NEW },
    projectFor: async id => id === SOURCE ? { owner: USER, spellCheckLanguage: 'de' } : id === OTHER ? { owner: OTHER, spellCheckLanguage: 'en' } : null,
    setSpellCheckLanguage: async (project, code) => { calls.push(['spell', project, code]) },
    ownedProjects: async () => [{ id: SOURCE, name: 'ATM-Night', lastUpdated: '2026-11-09T00:00:00.000Z' }],
    tempDir, ...over,
  }
  return { starter: createProjectStarter(deps), calls, tempDir }
}

test('from a template: import the zip under the name, then main document and compiler; the temp file goes', async () => {
  const { starter, calls, tempDir } = await setup()
  assert.equal(await starter.create(USER, 'My paper', { accountId: ACC, template: 'kit-ieee' }), NEW)
  assert.deepEqual(calls, [['zip', ACC, 'kit-ieee'], ['import', USER, 'My paper', 'PK'], ['main', NEW, 'paper/main.tex'], ['compiler', NEW, 'xelatex']])
  assert.deepEqual(await fs.readdir(tempDir), [])
})

test('a failed import removes the temp file; a gone template creates nothing', async () => {
  const failing = await setup({ importZip: async () => { throw Object.assign(Error('bad zip'), { status: 422 }) } })
  await assert.rejects(failing.starter.create(USER, 'P', { accountId: ACC, template: 'kit-ieee' }))
  assert.deepEqual(await fs.readdir(failing.tempDir), [])
  const gone = await setup({ library: { list: async () => [], zip: async () => { throw new TemplateError(404, 'That template is no longer available.') } } })
  await assert.rejects(gone.starter.create(USER, 'P', { accountId: ACC, template: 'kit-ieee' }), { status: 404, message: 'That template is no longer available.' })
  assert.ok(!gone.calls.some(call => call[0] === 'import'))
})

test('no main document from the library leaves the choice to Overleaf', async () => {
  const { starter, calls } = await setup({ library: { zip: async () => ({ bytes: Buffer.from('PK'), main: '', compiler: 'pdflatex' }) } })
  await starter.create(USER, 'P', { accountId: ACC, template: 'kit-ieee' })
  assert.ok(!calls.some(call => call[0] === 'main'))
})

test('a copy: only of your own project, keeping the spelling language', async () => {
  const { starter, calls } = await setup()
  assert.equal(await starter.create(USER, 'Copy of ATM-Night', { accountId: ACC, copyOf: SOURCE }), NEW)
  assert.deepEqual(calls, [['duplicate', USER, SOURCE, 'Copy of ATM-Night'], ['spell', NEW, 'de']])
  await assert.rejects(starter.create(USER, 'Copy', { accountId: ACC, copyOf: OTHER }), { status: 404, message: 'This project is not available to copy.' })
  await assert.rejects(starter.create(USER, 'Copy', { accountId: ACC, copyOf: 'a'.repeat(24) }), { status: 404 })
  assert.equal(calls.filter(call => call[0] === 'duplicate').length, 1)
})

test('choices: templates (null from an older library) and the projects you own', async () => {
  const { starter } = await setup()
  assert.deepEqual(await starter.choices({ accountId: ACC, userId: USER }), { templates: [{ id: 'kit-ieee', name: 'IEEE' }], projects: [{ id: SOURCE, name: 'ATM-Night', lastUpdated: '2026-11-09T00:00:00.000Z' }] })
  const old = await setup({ library: { list: async () => null } })
  assert.deepEqual((await old.starter.choices({ accountId: ACC, userId: USER })).templates, null)
})

function response() { return { headers: {}, statusCode: 200, set(n, v) { this.headers[n] = v; return this }, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } } }
test('routes: list and create for the signed-in person; same request ID, same project; refusals', async () => {
  const { starter, calls } = await setup()
  const routes = createTemplateRoutes({ starter, userId: req => req.user, accountFor: async req => req.user === USER ? ACC : null })
  const call = async (name, body, user = USER) => { const res = response(); await routes[name]({ body, user }, res); return res }
  assert.equal((await call('choices', {})).body.projects[0].id, SOURCE)
  assert.equal((await call('choices', {}, OTHER)).statusCode, 403, 'no LitraLib account binding')
  const first = call('create', { name: '  My  paper ', requestId: REQ, template: 'kit-ieee' }), second = call('create', { name: 'My paper', requestId: REQ, template: 'kit-ieee' })
  assert.deepEqual([(await first).body, (await second).body], [{ projectId: NEW }, { projectId: NEW }])
  assert.equal(calls.filter(call => call[0] === 'import').length, 1)
  assert.equal(calls.find(call => call[0] === 'import')[2], 'My paper')
  for (const body of [{ name: 'P', requestId: REQ.replace('2222', '3333'), template: 'kit-ieee', copyOf: SOURCE }, { name: 'P', requestId: REQ.replace('2222', '4444') }, { name: '', requestId: REQ.replace('2222', '5555'), template: 'kit-ieee' }, { name: 'P', requestId: 'x', template: 'kit-ieee' }, { name: 'P', requestId: REQ.replace('2222', '6666'), template: '../x' }])
    assert.equal((await call('create', body)).statusCode, 400, JSON.stringify(body))
  const copy = await call('create', { name: 'C', requestId: REQ.replace('2222', '7777'), copyOf: OTHER })
  assert.deepEqual([copy.statusCode, copy.body], [404, { error: 'This project is not available to copy.' }])
})

test('a zip Overleaf refuses is a clear, permanent refusal, not "try again"', async () => {
  class ZipContentsTooLargeError extends Error { constructor() { super('zip_contents_too_large') } }
  const refused = await setup({ importZip: async () => { throw new ZipContentsTooLargeError() } })
  await assert.rejects(refused.starter.create(USER, 'P', { accountId: ACC, template: 'kit-ieee' }), { status: 400, message: 'Writer cannot import this template. Ask your Admin to check its zip.' })
  assert.deepEqual(await fs.readdir(refused.tempDir), [])
  const broken = await setup({ importZip: async () => { throw new Error('mongo down') } })
  await assert.rejects(broken.starter.create(USER, 'P', { accountId: ACC, template: 'kit-ieee' }), error => error.status === undefined)
})
