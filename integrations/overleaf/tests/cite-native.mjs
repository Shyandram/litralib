// \cite{ completion from the whole library on the actual native 18320 fixture + disposable library 18319: typing in a
// \cite suggests library papers; choosing one inserts the key as an editor edit and adds the entry to the paper's
// .bib on the server (a collaborator's open .bib receives it live) with the link recorded; compile resolves it.
// Read-only collaborators get no library suggestions and cannot add.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/', updater = 'http://127.0.0.1:18323'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const tone = fixture.papers.find(paper => /Tone/.test(paper.title)), resnet = fixture.papers.find(paper => /Residual/.test(paper.title))
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
let projectId, owner

async function writerLogin(person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
const readDoc = async docId => (await (await fetch(`${updater}/project/${projectId}/doc/${docId}?fromVersion=-1`)).json()).lines.join('\n')
async function setDoc(docId, text, userId) { assert.ok([200, 204].includes((await fetch(`${updater}/project/${projectId}/doc/${docId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines: text.split('\n'), source: 'fixture', user_id: userId, undoing: false }) })).status)) }
async function until(check, label, ms = 15000) { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 150))) if (await check()) return; throw Error('Timed out: ' + label) }
async function openFile(page, name) {
  const item = page.getByRole('treeitem', { name })
  await page.waitForTimeout(400)
  if (!await item.isVisible()) await page.getByRole('tab', { name: 'Files', exact: true }).click()
  await item.click()
}

try {
  await mongo.connect()
  const editor = fixture.people.find(person => person.role === 'editor'), pro = fixture.people.find(person => person.role === 'editor-pro'), admin = fixture.people.find(person => person.role === 'admin')
  owner = await writerLogin(editor)
  projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Cite completion fixture' } })).json()).project_id
  // The paper's first reference comes from LitraLib (creates references.bib), so there is a .bib to append to.
  assert.equal((await owner.context.request.post(`${fixture.origin}/api/writing/projects/${projectId}/papers`, { headers: { Origin: fixture.origin }, data: { paperId: tone.id } })).status(), 200)
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) }, { projection: { owner_ref: 1, rootDoc_id: 1, rootFolder: 1 } })
  const mainId = String(project.rootDoc_id), bibId = String(project.rootFolder[0].docs.find(doc => doc.name === 'references.bib')._id), ownerId = String(project.owner_ref)
  const existing = /^@\w+\{([^,]+),/.exec(await readDoc(bibId))[1]
  await setDoc(mainId, `\\documentclass{article}\n\\begin{document}\nResidual networks train deep models CITE_HERE\n\\bibliographystyle{plain}\n\\bibliography{references}\n\\end{document}\n`, ownerId)
  const collaborator = await writerLogin(pro), viewer = await writerLogin(admin)
  const proUser = await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': pro.accountId }, { projection: { _id: 1 } })
  const adminUser = await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': 'admin' }, { projection: { _id: 1 } })
  await mongo.db().collection('projects').updateOne({ _id: new ObjectId(projectId) }, { $addToSet: { collaberator_refs: proUser._id, readOnly_refs: adminUser._id } })
  step(`synthetic project: main.tex with \\bibliography{references}; references.bib holds ${existing} from LitraLib`)

  // A collaborator keeps references.bib open.
  await collaborator.page.goto(base + 'project/' + projectId); await collaborator.page.locator('.cm-content[contenteditable]').first().waitFor()
  await openFile(collaborator.page, 'references.bib')
  await until(async () => (await collaborator.page.locator('.cm-content').first().innerText()).includes(existing), 'collaborator sees references.bib')

  // The owner types a citation and picks a paper by title words.
  const page = owner.page
  await page.goto(base + 'project/' + projectId); await page.locator('.cm-content[contenteditable]').first().waitFor()
  await openFile(page, 'main.tex')
  const marker = page.locator('.cm-content').first().getByText('CITE_HERE')
  await marker.waitFor(); await marker.dblclick()
  await page.keyboard.type('\\cite{resid')
  const option = page.locator('.cm-tooltip-autocomplete li').filter({ hasText: 'from LitraLib' }).first()
  await option.waitFor({ timeout: 15000 })
  const suggested = (await option.locator('.cm-completionLabel').innerText()).trim()
  assert.match(suggested, /^he2016/, 'the ResNet paper is suggested by its title words with a new key: ' + suggested)
  await option.click()
  await until(async () => (await readDoc(mainId)).includes(`\\cite{${suggested}`), 'key inserted in main.tex')
  assert.doesNotMatch(await readDoc(mainId), /\\cite\{resid/, 'the typed words are replaced by the key')
  await until(async () => (await readDoc(bibId)).includes(`{${suggested},`), 'entry appended to references.bib')
  const bib = await readDoc(bibId)
  assert.ok(bib.includes('Residual') && bib.indexOf(existing) < bib.indexOf(suggested), 'appended after the existing entry')
  await until(async () => (await collaborator.page.locator('.cm-content').first().innerText()).includes(suggested), 'the collaborator’s open references.bib receives it live')
  await page.getByRole('status').filter({ hasText: `Added ${suggested} to references.bib` }).waitFor()
  assert.equal((await mongo.db().collection('litralibReferenceLinks').findOne({ project: projectId, key: suggested }))?.paperId, resnet.id)
  step(`typing \\cite{resid suggests ${suggested} “from LitraLib”; choosing it inserts the key and appends the entry to references.bib (live for a collaborator), linked to the library`)

  // Typing the paper again offers the key already in the project, and choosing it adds nothing.
  await page.keyboard.type('}, see also \\cite{residual')
  const inProject = page.locator('.cm-tooltip-autocomplete li').filter({ hasText: 'in project' }).first()
  await inProject.waitFor({ timeout: 15000 })
  assert.equal((await inProject.locator('.cm-completionLabel').innerText()).trim(), suggested)
  const before = await readDoc(bibId)
  await inProject.click(); await page.keyboard.type('}')
  await until(async () => (await readDoc(mainId)).includes(`\\cite{${suggested}}, see also \\cite{${suggested}}`), 'existing key inserted')
  await page.waitForTimeout(800)
  assert.equal(await readDoc(bibId), before, 'no second entry')
  step('a paper already in the project is offered with its key (“in project”) and adds nothing')

  // The citation compiles against the new entry.
  const compile = await owner.context.request.post(base + 'project/' + projectId + '/compile?auto_compile=false', { headers: { 'X-CSRF-Token': owner.csrf }, data: { rootDoc_id: null, draft: false, check: 'silent', incrementalCompilesEnabled: false, stopOnFirstError: false }, timeout: 120000 })
  const result = await compile.json(); assert.equal(result.status, 'success')
  const bbl = result.outputFiles.find(file => file.path === 'output.bbl')
  assert.ok(bbl, 'bibliography produced'); assert.match(await (await owner.context.request.get(new URL(bbl.url, base + 'project/' + projectId).href)).text(), new RegExp(suggested))
  step('compiles; the bibliography contains the new entry')
  // Through web and the native compiler over HTTP (retired browser-native.mjs): word count, source <-> PDF in both
  // directions, and the compiled PDF needs a project session.
  const projectUrl = base + 'project/' + projectId, outputPdf = result.outputFiles.find(file => file.type === 'pdf')
  const syncIdentity = { editorId: outputPdf.url.match(/\/user\/([^/]+)/)[1], buildId: outputPdf.build }
  const counted = await owner.context.request.get(projectUrl + '/wordcount'); assert.equal(counted.status(), 200)
  assert.ok((await counted.json()).texcount.textWords > 0)
  const forward = await owner.context.request.get(projectUrl + '/sync/code', { params: { ...syncIdentity, file: 'main.tex', line: '3', column: '0' } }); assert.equal(forward.status(), 200)
  const position = (await forward.json()).pdf[0]; assert.equal(position.page, 1)
  const backward = await owner.context.request.get(projectUrl + '/sync/pdf', { params: { ...syncIdentity, page: String(position.page), h: String(position.h), v: String(position.v) } }); assert.equal(backward.status(), 200)
  assert.ok((await backward.json()).code.some(location => location.file === 'main.tex' && location.line > 0))
  assert.equal((await owner.context.request.get(new URL(outputPdf.url, projectUrl).href)).status(), 200)
  const anonymous = await fetch(new URL(outputPdf.url, projectUrl), { redirect: 'manual' }); await anonymous.body?.cancel()
  assert.ok([302, 303, 401, 403].includes(anonymous.status), 'compiled PDF needs a project session: ' + anonymous.status)
  if (anonymous.status < 400) assert.match(anonymous.headers.get('location') || '', /\/login\b|\/api\/writing\/signin\?/, 'a redirect goes to sign-in')
  step('word count, source to PDF and back, and the compiled PDF only for the project')

  // Read-only collaborators get no library suggestions and cannot add.
  assert.equal((await viewer.context.request.post(`${base}project/${projectId}/litralib/references/complete`, { headers: { 'X-CSRF-Token': viewer.csrf }, data: { search: 'residual' } })).status(), 403)
  assert.equal((await viewer.context.request.post(`${base}project/${projectId}/litralib/references/add`, { headers: { 'X-CSRF-Token': viewer.csrf }, data: { paperId: resnet.id } })).status(), 403)
  step('read-only collaborator: completion and add refused (403)')
  console.log('\nCITE NATIVE PASSED')
} finally {
  try { if (projectId && owner) await owner.context.request.delete(base + 'project/' + projectId, { headers: { 'X-CSRF-Token': owner.csrf } }) }
  finally {
    if (projectId) await mongo.db().collection('litralibReferenceLinks').deleteMany({ project: projectId }).catch(() => {})
    await mongo.close(); await browser.close()
  }
}
