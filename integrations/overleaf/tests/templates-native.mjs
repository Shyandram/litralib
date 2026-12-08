// Project templates and copies on the actual native 18320 fixture + disposable library 18319 (synthetic data only):
// the Admin uploads a folder-wrapped zip in Settings, sets XeLaTeX and offers it; an Editor Pro creates a project from
// it on LitraLib's Writing page and from Writer's New project menu (folders and names kept, build leftovers dropped,
// main document and compiler set); hiding it removes it from both lists; a copy of one's own project keeps files,
// compiler, main document and spelling language but no comments, chat or sharing; a project only shared with the
// person is neither offered nor copyable; a repeated request ID opens the same project. A bundled venue kit is listed
// with its license and makes a project.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const librarySource = (await fs.readFile(path.join(runtime, 'sso-source-path.txt'), 'utf8')).trim()
const { writeZip } = await import(pathToFileURL(path.join(librarySource, 'web/src/zip.mjs')))
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const created = [], foreign = []
let pro, editor, admin, templateId

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const MAIN = '\\documentclass{article}\n\\usepackage{sty/venue}\n\\begin{document}\nFIXTURE_TEMPLATE_BODY\n\\end{document}\n'
const zip = writeZip([
  { name: 'venue-kit/paper/main.tex', data: Buffer.from(MAIN) },
  { name: 'venue-kit/paper/sty/venue.sty', data: Buffer.from('% FIXTURE_STYLE\n') },
  { name: 'venue-kit/paper/figs/a.png', data: PNG },
  { name: 'venue-kit/x.aux', data: Buffer.from('\\relax\n') },
])

async function writerLogin(person, viewport = { width: 1440, height: 1000 }) {
  const context = await browser.newContext({ viewport })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
const projectFrom = url => /\/writer\/project\/([a-f0-9]{24})/.exec(url)?.[1]
const projects = () => mongo.db().collection('projects')
// Every path in the paper's file tree, docs and binary files alike, with the doc IDs.
async function tree(projectId) {
  const project = await projects().findOne({ _id: new ObjectId(projectId) })
  const paths = [], docIds = {}
  const walk = (folder, prefix) => {
    for (const doc of folder.docs ?? []) { paths.push(prefix + doc.name); docIds[prefix + doc.name] = String(doc._id) }
    for (const file of folder.fileRefs ?? []) paths.push(prefix + file.name)
    for (const child of folder.folders ?? []) walk(child, prefix + child.name + '/')
  }
  walk(project.rootFolder[0], '')
  return { project, paths: paths.sort(), docIds, main: Object.entries(docIds).find(([, id]) => id === String(project.rootDoc_id))?.[0] ?? '' }
}
const libraryTemplates = async who => (await (await who.context.request.get(fixture.origin + '/api/writing/templates')).json()).data.templates
const writerChoices = async who => (await who.context.request.get(base + 'litralib/templates')).json()
const writerCreate = (who, body) => who.context.request.post(base + 'litralib/templates/create', { headers: { 'X-CSRF-Token': who.csrf }, data: body })
const libraryCreate = (who, body) => who.context.request.post(fixture.origin + '/api/writing/projects', { headers: { Origin: fixture.origin }, data: body })

try {
  await mongo.connect()
  const people = role => fixture.people.find(person => person.role === role)
  admin = await writerLogin(people('admin')); pro = await writerLogin(people('editor-pro')); editor = await writerLogin(people('editor'))

  // The Admin uploads the zip in Settings -> Writer templates: hidden at first, named from the file, main guessed.
  const settings = admin.page
  await settings.goto(fixture.origin + '/')
  await settings.locator('#settings-button').click()
  await settings.locator('[data-settings-category=writer]').click()
  const host = settings.locator('#writer-templates-settings')
  await host.getByRole('heading', { name: 'Venue kits bundled with LitraLib' }).waitFor()
  await host.getByText('IEEE conference paper (IEEEtran)').waitFor()
  await host.locator('input[type=file]').setInputFiles({ name: 'Fixture Venue 2027.zip', mimeType: 'application/zip', buffer: zip })
  await host.getByRole('button', { name: 'Upload' }).click()
  await host.getByText('Uploaded. Hidden until you choose Offer to writers.').waitFor()
  const form = host.getByRole('form', { name: 'Template Fixture Venue 2027' })
  assert.equal(await form.getByLabel('Main document').inputValue(), 'paper/main.tex', 'the main document is guessed with the wrapping folder stripped')
  assert.equal((await libraryTemplates(pro)).some(item => item.name === 'Fixture Venue 2027'), false, 'hidden until offered')
  await form.getByLabel('Compiler').selectOption('xelatex')
  await form.getByLabel('Description').fill('Synthetic fixture venue.')
  await form.getByText('Offer to writers').click()
  await form.getByRole('button', { name: 'Save' }).click()
  await host.getByText('Saved.').waitFor()
  const offered = (await libraryTemplates(pro)).find(item => item.name === 'Fixture Venue 2027')
  assert.ok(offered, 'offered to writers'); templateId = offered.id
  assert.equal(offered.texFiles, undefined, 'writers do not get the Admin-only fields')
  step('Settings → Writer templates: bundled kits listed; the Admin uploads a folder-wrapped zip (hidden, named from the file, main paper/main.tex guessed), sets XeLaTeX and offers it')

  // LitraLib's Writing page: Start from the template; the project opens in Writer with Overleaf's import result.
  const page = pro.page
  await page.goto(fixture.origin + '/writing.html')
  await page.getByRole('heading', { name: 'Writing projects' }).waitFor()
  if (await page.locator('#writing-new').isHidden()) await page.getByRole('button', { name: 'New project' }).click()
  await page.locator('#writing-start option[value="template:' + templateId + '"]').waitFor({ state: 'attached' })
  const kitOption = page.locator('#writing-start option', { hasText: 'IEEE conference paper (IEEEtran)' })
  const kitValue = await kitOption.getAttribute('value')
  await page.locator('#writing-start').selectOption(kitValue)
  assert.equal(await page.locator('#writing-license').getAttribute('href'), 'https://ctan.org/pkg/ieeetran')
  assert.match(await page.locator('#writing-license').innerText(), /License: LPPL 1\.3/)
  await page.locator('#writing-start').selectOption('template:' + templateId)
  assert.equal(await page.locator('#writing-license').isHidden(), true, 'an uploaded template shows no license link')
  assert.equal(await page.getByLabel('Project name').inputValue(), 'Fixture Venue 2027', 'the name is suggested from the template')
  await page.getByLabel('Project name').fill('Templates fixture A')
  await page.locator('#writing-create').click()
  await page.waitForURL(url => Boolean(projectFrom(String(url))), { timeout: 60000 })
  const first = projectFrom(page.url()); created.push(first)
  await page.locator('.cm-content[contenteditable]').first().waitFor({ timeout: 30000 })
  let made = await tree(first)
  assert.deepEqual(made.paths, ['paper/figs/a.png', 'paper/main.tex', 'paper/sty/venue.sty'], 'folders and names kept, the wrapping folder stripped, x.aux dropped')
  assert.equal(made.main, 'paper/main.tex'); assert.equal(made.project.compiler, 'xelatex'); assert.equal(made.project.name, 'Templates fixture A')
  assert.ok((await page.locator('.cm-content').first().innerText()).includes('FIXTURE_TEMPLATE_BODY'), 'the main document opens')
  step('Writing page: Start from lists kits (with their license link) and the upload; “Templates fixture A” opens in Writer with paper/main.tex, paper/sty/venue.sty, paper/figs/a.png, no x.aux, main document and XeLaTeX set')

  // Writer's New project menu -> From a template…
  await page.goto(base + 'project')
  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByRole('menuitem', { name: 'From a template…' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('heading', { name: 'New project from a template' }).waitFor()
  await dialog.getByRole('button', { name: /^Fixture Venue 2027/ }).click()
  assert.equal(await dialog.getByLabel('Project name').inputValue(), 'Fixture Venue 2027')
  assert.ok(await dialog.getByRole('link', { name: 'License: LPPL 1.3' }).count() >= 1, 'kits show their license in the dialog')
  await dialog.getByLabel('Project name').fill('Templates fixture B')
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await page.waitForURL(url => Boolean(projectFrom(String(url))) && projectFrom(String(url)) !== first, { timeout: 60000 })
  const second = projectFrom(page.url()); created.push(second)
  made = await tree(second)
  assert.deepEqual(made.paths, ['paper/figs/a.png', 'paper/main.tex', 'paper/sty/venue.sty'])
  assert.equal(made.main, 'paper/main.tex'); assert.equal(made.project.compiler, 'xelatex')
  step('Writer: New project → From a template… lists the same templates; “Templates fixture B” is created with the same files, main document and compiler')

  // A bundled kit makes a project too (its own files, template.json left out).
  const kit = await writerCreate(pro, { name: 'Templates fixture kit', requestId: crypto.randomUUID(), template: kitValue.split(':')[1] })
  assert.equal(kit.status(), 200, await kit.text()); const kitProject = (await kit.json()).projectId; created.push(kitProject)
  made = await tree(kitProject)
  assert.ok(made.paths.includes('IEEEtran.cls') && made.paths.includes('bibtex/IEEEtran.bst') && !made.paths.includes('template.json'), made.paths.join(', '))
  assert.equal(made.main, 'bare_conf.tex'); assert.equal(made.project.compiler, 'pdflatex')
  step(`a bundled kit (IEEEtran) makes a project: ${made.paths.length} files with their folders, bare_conf.tex as main document, no template.json`)

  // The same request ID opens the same project, in both places; a different one makes another.
  const requestId = crypto.randomUUID()
  const one = await writerCreate(pro, { name: 'Templates fixture once', requestId, template: templateId }), two = await writerCreate(pro, { name: 'Templates fixture once', requestId, template: templateId })
  assert.equal(one.status(), 200, await one.text()); assert.equal(two.status(), 200)
  const onceId = (await one.json()).projectId; created.push(onceId)
  assert.equal((await two.json()).projectId, onceId)
  const libraryRequest = crypto.randomUUID()
  const three = await libraryCreate(pro, { name: 'Templates fixture once L', requestId: libraryRequest, template: templateId }), four = await libraryCreate(pro, { name: 'Templates fixture once L', requestId: libraryRequest, template: templateId })
  assert.equal(three.status(), 201, await three.text())
  const onceLibrary = projectFrom((await three.json()).data.url); created.push(onceLibrary)
  assert.equal(projectFrom((await four.json()).data.url), onceLibrary)
  assert.equal((await projects().countDocuments({ name: { $in: ['Templates fixture once', 'Templates fixture once L'] } })), 2)
  step('a repeated request ID opens the same project (Writer’s dialog route and the Writing page route)')

  // Both a template and a copy, or junk, is refused.
  assert.equal((await writerCreate(pro, { name: 'x', requestId: crypto.randomUUID(), template: templateId, copyOf: first })).status(), 400)
  assert.equal((await writerCreate(pro, { name: 'x', requestId: crypto.randomUUID() })).status(), 400)
  assert.equal((await libraryCreate(pro, { name: 'x', requestId: crypto.randomUUID(), template: templateId, copyOf: first })).status(), 400)
  assert.equal((await pro.context.request.post(base + 'litralib/templates/create', { data: { name: 'x', requestId: crypto.randomUUID(), template: templateId } })).status(), 403, 'no CSRF token, no project')

  // The source of the copy: XeLaTeX, German spelling, main document in a folder, a comment, a chat message, shared.
  const sourceId = onceId, sourceTree = await tree(sourceId)
  const proUser = sourceTree.project.owner_ref, editorUser = (await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': people('editor').accountId }, { projection: { _id: 1 } }))._id
  assert.equal((await pro.context.request.post(base + 'project/' + sourceId + '/settings', { headers: { 'X-CSRF-Token': pro.csrf }, data: { spellCheckLanguage: 'de' } })).status(), 204)
  assert.equal((await pro.context.request.post(base + 'project/' + sourceId + '/messages', { headers: { 'X-CSRF-Token': pro.csrf }, data: { content: 'FIXTURE_CHAT_MESSAGE', client_id: 'fixture' } })).status(), 204)
  const threadId = new ObjectId(), mainDoc = new ObjectId(sourceTree.docIds['paper/main.tex'])
  const ranged = await mongo.db().collection('docs').updateOne({ _id: mainDoc }, { $set: { ranges: { comments: [{ id: threadId, op: { c: 'FIXTURE', p: MAIN.indexOf('FIXTURE'), t: threadId } }] } } })
  assert.equal(ranged.matchedCount, 1, 'the source main document is in the document store')
  assert.equal((await pro.context.request.post(`${base}project/${sourceId}/thread/${threadId}/messages`, { headers: { 'X-CSRF-Token': pro.csrf }, data: { content: 'FIXTURE_COMMENT' } })).status(), 204)
  await projects().updateOne({ _id: new ObjectId(sourceId) }, { $addToSet: { collaberator_refs: editorUser } })
  assert.ok(Object.keys(await (await pro.context.request.get(`${base}project/${sourceId}/threads`)).json()).length >= 1, 'the source has a comment thread')

  // A project the Editor Pro only collaborates on is not offered, and cannot be copied by asking directly.
  const theirs = await editor.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': editor.csrf }, data: { projectName: 'Templates fixture shared', template: 'none' } })
  assert.equal(theirs.status(), 200, await theirs.text()); const sharedId = (await theirs.json()).project_id; foreign.push(sharedId)
  await projects().updateOne({ _id: new ObjectId(sharedId) }, { $addToSet: { collaberator_refs: proUser } })
  const choices = await writerChoices(pro)
  assert.ok(choices.projects.some(item => item.id === sourceId), 'own projects are offered')
  assert.equal(choices.projects.some(item => item.id === sharedId), false, 'a project shared with the person is not offered')
  const refused = await writerCreate(pro, { name: 'Stolen copy', requestId: crypto.randomUUID(), copyOf: sharedId })
  assert.equal(refused.status(), 404); assert.equal((await refused.json()).error, 'This project is not available to copy.')
  const refusedLibrary = await libraryCreate(pro, { name: 'Stolen copy', requestId: crypto.randomUUID(), copyOf: sharedId })
  assert.ok(refusedLibrary.status() >= 400 && refusedLibrary.status() < 500, 'refused from the Writing page too: ' + refusedLibrary.status())
  assert.equal(await projects().countDocuments({ name: 'Stolen copy' }), 0)
  await page.goto(fixture.origin + '/writing.html')
  await page.locator('#writing-start option[value="copy:' + sourceId + '"]').waitFor({ state: 'attached' })
  assert.equal(await page.locator('#writing-start option[value="copy:' + sharedId + '"]').count(), 0, 'the Writing page offers only owned projects to copy')
  step('a project only shared with the person is not offered in either place, and a direct copy request is refused (404, nothing created)')

  // Copy from Writer's dialog.
  await page.goto(base + 'project')
  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByRole('menuitem', { name: 'From a template…' }).click()
  await dialog.getByRole('heading', { name: 'Copy of my project' }).waitFor()
  await dialog.getByRole('button', { name: /^Templates fixture once(?! L)/ }).click()
  assert.equal(await dialog.getByLabel('Project name').inputValue(), 'Copy of Templates fixture once')
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await page.waitForURL(url => Boolean(projectFrom(String(url))), { timeout: 60000 })
  const copyId = projectFrom(page.url()); created.push(copyId)
  assert.notEqual(copyId, sourceId)
  const copy = await tree(copyId)
  assert.deepEqual(copy.paths, sourceTree.paths, 'the same files in the same folders')
  assert.equal(copy.main, 'paper/main.tex'); assert.equal(copy.project.compiler, 'xelatex'); assert.equal(copy.project.spellCheckLanguage, 'de')
  assert.equal(String(copy.project.owner_ref), String(proUser))
  assert.deepEqual([copy.project.collaberator_refs ?? [], copy.project.readOnly_refs ?? []].flat(), [], 'not shared')
  assert.deepEqual(await (await pro.context.request.get(`${base}project/${copyId}/messages`)).json(), [], 'no chat')
  assert.deepEqual(await (await pro.context.request.get(`${base}project/${copyId}/threads`)).json(), {}, 'no comment threads')
  const copiedDoc = await mongo.db().collection('docs').findOne({ _id: new ObjectId(copy.docIds['paper/main.tex']) })
  assert.ok(!copiedDoc?.ranges?.comments?.length, 'no comment ranges')
  step('“Copy of Templates fixture once” from the dialog: same files and folders, XeLaTeX, main document and German spelling kept; no chat, no comments, not shared')

  // A copy from the Writing page route.
  const viaLibrary = await libraryCreate(pro, { name: 'Templates fixture copy L', requestId: crypto.randomUUID(), copyOf: sourceId })
  assert.equal(viaLibrary.status(), 201, await viaLibrary.text()); const copyLibrary = projectFrom((await viaLibrary.json()).data.url); created.push(copyLibrary)
  assert.equal((await tree(copyLibrary)).project.spellCheckLanguage, 'de')

  // Hiding the template removes it from both lists; creating from it now says it is gone.
  await settings.reload(); await settings.locator('#settings-button').click(); await settings.locator('[data-settings-category=writer]').click()
  await form.getByText('Offer to writers').click(); await form.getByRole('button', { name: 'Save' }).click(); await host.getByText('Saved.').waitFor()
  assert.equal((await libraryTemplates(pro)).some(item => item.id === templateId), false)
  assert.equal((await writerChoices(pro)).templates.some(item => item.id === templateId), false)
  assert.ok((await libraryTemplates(admin)).some(item => item.id === templateId), 'the Admin still sees it')
  const gone = await writerCreate(pro, { name: 'Templates fixture gone', requestId: crypto.randomUUID(), template: templateId })
  assert.equal(gone.status(), 404); assert.match((await gone.json()).error, /no longer available/)
  step('hiding the template removes it from the Writing page and from Writer’s dialog; a late request is told it is no longer available')

  // Deleting it in Settings.
  settings.once('dialog', prompt => prompt.accept())
  await form.getByRole('button', { name: 'Delete' }).click(); await host.getByText('Deleted.').waitFor()
  assert.equal((await libraryTemplates(admin)).some(item => item.id === templateId), false); templateId = null
  assert.deepEqual((await tree(first)).paths, ['paper/figs/a.png', 'paper/main.tex', 'paper/sty/venue.sty'], 'projects already made stay as they are')
  step('the Admin deletes the template; projects made from it are unchanged')

  // Phone: the Writing page form with Start from.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await phone.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: people('editor-pro').username, password: people('editor-pro').password } })
  const small = await phone.newPage(); await small.goto(fixture.origin + '/writing.html')
  await small.getByRole('heading', { name: 'Writing projects' }).waitFor()
  if (await small.locator('#writing-new').isHidden()) await small.getByRole('button', { name: 'New project' }).click()
  await small.locator('#writing-start option[value^="template:"]').first().waitFor({ state: 'attached' })
  await small.locator('#writing-start').selectOption(kitValue)
  assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow')
  assert.ok((await small.locator('#writing-start').boundingBox()).height >= 44)
  await small.screenshot({ path: path.join(runtime, 'templates-phone.png'), fullPage: true })
  step('phone layout: Start from fits with a 44px target (templates-phone.png)')
  console.log('\nTEMPLATES NATIVE PASSED')
} finally {
  try {
    if (templateId && admin) await admin.context.request.delete(fixture.origin + '/api/admin/writer-templates/' + templateId, { headers: { Origin: fixture.origin } }).catch(() => {})
    for (const id of created) await pro?.context.request.delete(base + 'project/' + id, { headers: { 'X-CSRF-Token': pro.csrf } }).catch(() => {})
    for (const id of foreign) await editor?.context.request.delete(base + 'project/' + id, { headers: { 'X-CSRF-Token': editor.csrf } }).catch(() => {})
  } finally { await mongo.close(); await browser.close() }
}
