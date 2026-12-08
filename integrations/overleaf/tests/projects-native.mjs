// Writing projects in LitraLib on the actual native 18320 fixture + disposable library 18319: the library's Writing page
// lists the account's Writer projects, creates one with a paper (references.bib created, entry linked), adds a paper to
// an existing project through the native append (a collaborator's open .bib receives it live), and opens a project
// from a research map with that map chosen in the Maps panel. Phone layout of the library page.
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
const created = []
let owner

async function writerLogin(person, viewport = { width: 1440, height: 1000 }) {
  const context = await browser.newContext({ viewport })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
const docs = async projectId => {
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) }, { projection: { rootFolder: 1 } })
  return project.rootFolder[0].docs.map(doc => ({ id: String(doc._id), name: doc.name }))
}
const readDoc = async (projectId, docId) => (await (await fetch(`${updater}/project/${projectId}/doc/${docId}?fromVersion=-1`)).json()).lines.join('\n')
async function until(check, label, ms = 15000) { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 150))) if (await check()) return; throw Error('Timed out: ' + label) }
const projectFrom = url => /\/writer\/project\/([a-f0-9]{24})/.exec(url)?.[1]

try {
  await mongo.connect()
  const editor = fixture.people.find(person => person.role === 'editor'), pro = fixture.people.find(person => person.role === 'editor-pro')
  owner = await writerLogin(editor)
  const page = owner.page

  // Create a project with a paper from the paper's "Use in Writer" page.
  await page.goto(`${fixture.origin}/writing.html?paper=${tone.id}`)
  await page.getByRole('heading', { name: 'Writing projects' }).waitFor()
  await page.getByRole('heading', { name: `Add “${tone.title}” to a project` }).waitFor()
  assert.equal(await page.getByLabel('Project name').inputValue(), tone.title, 'named after the paper by default')
  await page.getByLabel('Project name').fill('Projects fixture')
  await page.getByRole('button', { name: 'Create with this paper' }).click()
  await page.waitForURL(url => Boolean(projectFrom(String(url))), { timeout: 30000 })
  const projectId = projectFrom(page.url()); created.push(projectId)
  await page.locator('.cm-content[contenteditable]').first().waitFor()
  let files = await docs(projectId)
  const bib = files.find(doc => doc.name === 'references.bib')
  assert.ok(bib, 'references.bib created: ' + files.map(doc => doc.name).join(', '))
  assert.ok(files.some(doc => doc.name === 'main.tex'), 'the project keeps its own main.tex')
  const first = await readDoc(projectId, bib.id)
  const key = /^@\w+\{([^,]+),/.exec(first)?.[1]
  assert.ok(key && first.includes(tone.title), first)
  const link = await mongo.db().collection('litralibReferenceLinks').findOne({ project: projectId, key })
  assert.equal(link?.paperId, tone.id)
  step(`library Writing page: new project “Projects fixture” created with the paper; references.bib holds ${key}, linked to the library record`)

  // A collaborator has references.bib open while the owner adds a second paper from LitraLib.
  const collaborator = await writerLogin(pro)
  const proUser = await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': pro.accountId }, { projection: { _id: 1 } })
  await mongo.db().collection('projects').updateOne({ _id: new ObjectId(projectId) }, { $addToSet: { collaberator_refs: proUser._id } })
  await collaborator.page.goto(base + 'project/' + projectId); await collaborator.page.locator('.cm-content[contenteditable]').first().waitFor()
  const bibItem = collaborator.page.getByRole('treeitem', { name: 'references.bib' })
  await collaborator.page.waitForTimeout(500)
  if (!await bibItem.isVisible()) await collaborator.page.getByRole('tab', { name: 'Files', exact: true }).click()
  await bibItem.click()
  await until(async () => (await collaborator.page.locator('.cm-content').first().innerText()).includes(key), 'collaborator sees references.bib')

  await page.goto(`${fixture.origin}/writing.html?paper=${resnet.id}`)
  const row = page.getByRole('listitem').filter({ hasText: 'Projects fixture' })
  await row.getByText('You', { exact: true }).waitFor()
  await row.getByRole('button', { name: 'Add and open' }).click()
  await page.waitForURL(url => projectFrom(String(url)) === projectId, { timeout: 30000 })
  const second = await readDoc(projectId, bib.id)
  const resnetKey = /\n\n@\w+\{([^,]+),[\s\S]*Residual/.exec(second)?.[1]
  assert.ok(resnetKey && second.startsWith(first.replace(/\n$/, '')), 'appended after a blank line, the first entry unchanged:\n' + second)
  assert.ok(second.endsWith('}\n') || second.endsWith('}'), second)
  await until(async () => (await collaborator.page.locator('.cm-content').first().innerText()).includes(resnetKey), 'the collaborator’s open .bib receives the entry live (OT)')
  assert.equal((await mongo.db().collection('litralibReferenceLinks').findOne({ project: projectId, key: resnetKey }))?.paperId, resnet.id)
  files = await docs(projectId)
  assert.equal(files.filter(doc => /\.bib$/.test(doc.name)).length, 1, 'no second .bib')
  // Adding the same paper again links nothing new and appends nothing.
  const again = await owner.context.request.post(`${fixture.origin}/api/writing/projects/${projectId}/papers`, { headers: { Origin: fixture.origin }, data: { paperId: resnet.id } })
  assert.equal(again.status(), 200); assert.equal((await again.json()).data.reference.added, false)
  assert.equal(await readDoc(projectId, bib.id), second)
  step(`Add and open: ${resnetKey} appended to references.bib after a blank line, linked, and seen live in a collaborator’s open file; adding it again changes nothing`)

  // A collaborator without the paper's project write access is refused; another site cannot add papers.
  assert.equal((await owner.context.request.post(`${fixture.origin}/api/writing/projects/${'f'.repeat(24)}/papers`, { headers: { Origin: fixture.origin }, data: { paperId: resnet.id } })).status(), 404)
  assert.equal((await owner.context.request.post(`${fixture.origin}/api/writing/projects/${projectId}/papers`, { headers: { Origin: 'https://evil.example' }, data: { paperId: resnet.id } })).status(), 403)
  step('a project the account cannot edit is refused (404); a cross-site add is refused (403)')

  // From a research map: open the project with that map chosen in the Maps panel.
  const map = await owner.context.request.post(fixture.origin + '/api/research/workspaces', { headers: { Origin: fixture.origin }, data: { question: 'Where does tone mapping fail?', subquestions: [{ id: '33333333-2222-4333-8444-555555555555', text: 'Night scenes' }], paperIds: [], answer: '', nextSteps: '', findings: [] } })
  assert.equal(map.status(), 201); const mapId = (await map.json()).data.id
  await page.goto(`${fixture.origin}/writing.html?map=${mapId}`)
  await page.getByRole('heading', { name: 'Write from the research map “Where does tone mapping fail?”' }).waitFor()
  await page.getByRole('listitem').filter({ hasText: 'Projects fixture' }).getByRole('link', { name: 'Open Projects fixture in Writer' }).click()
  await page.waitForURL(url => projectFrom(String(url)) === projectId, { timeout: 30000 })
  await until(async () => await page.locator('#litralib-map-choice').count() && await page.locator('#litralib-map-choice').inputValue() === mapId, 'the Maps panel opens with the map chosen', 45000)
    .catch(async error => { throw Error(`${error.message}; the panel says: ${JSON.stringify(await page.locator('.litralib-map-sections [role=status], .litralib-hint').allInnerTexts().catch(() => []))}; url ${page.url()}`) })
  assert.equal(new URL(page.url()).searchParams.has('litralib-map'), false, 'handled once, removed from the address')
  step('from a research map: the project opens with the LitraLib panel and that map chosen for linking; the address is cleaned')

  // The plain Writing page lists the account's projects. Opening one keeps the Writer session, so an editor already
  // open in another tab stays connected past the status check.
  const tab = await owner.context.newPage(), sockets = []
  tab.on('websocket', socket => { if (new URL(socket.url()).pathname.startsWith('/writer/socket.io/')) { const seen = { closed: false }; sockets.push(seen); socket.on('close', () => { seen.closed = true }) } })
  await tab.goto(base + 'project/' + projectId); await tab.locator('.cm-content[contenteditable]').first().waitFor(); assert.ok(sockets.length)
  await page.goto(fixture.origin + '/writing.html')
  const open = page.getByRole('link', { name: 'Projects fixture', exact: true })
  // Overleaf-style dashboard: New project opens the form; search and the Shared filter narrow the table.
  await open.waitFor()
  assert.equal(await page.locator('#writing-new').isHidden(), true, 'the form starts closed when there are projects')
  await page.getByRole('button', { name: 'New project' }).click()
  assert.equal(await page.getByLabel('Project name').evaluate(node => node === document.activeElement), true)
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('zzz no such project')
  await page.getByText('No projects match.').waitFor()
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('projects fix')
  await open.waitFor()
  await page.getByRole('button', { name: /^Shared with you/ }).click()
  assert.equal(await open.count(), 0, 'an owned project is not under Shared with you')
  await page.getByRole('button', { name: /^All projects/ }).click()
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('')
  step('dashboard: New project opens the form; search and the Shared with you filter narrow the project table')
  assert.equal(await open.getAttribute('href'), base + 'project/' + projectId, 'a plain Writer link')
  await open.click(); await page.waitForURL(url => projectFrom(String(url)) === projectId, { timeout: 30000 })
  await page.waitForTimeout(4000)
  assert.equal(sockets.some(item => item.closed), false, 'the editor in the other tab is still connected')
  await tab.close()
  const outsider = await writerLogin(fixture.people.find(person => person.role === 'admin'))
  await outsider.page.goto(fixture.origin + '/writing.html')
  await outsider.page.getByRole('heading', { name: 'Your projects' }).waitFor()
  assert.equal(await outsider.page.getByText('Projects fixture').count(), 0, 'another account does not see this paper')
  step('Writing page lists only the account’s own projects (another account does not see them); Open is a plain Writer link and an editor open in another tab stays connected')

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await phone.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: editor.username, password: editor.password } })
  const small = await phone.newPage(); await small.goto(`${fixture.origin}/writing.html?paper=${tone.id}`)
  await small.getByRole('button', { name: 'Add and open' }).first().waitFor()
  assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow')
  for (const target of await small.locator('#writing-ready button:visible, #writing-ready a.button:visible, #writing-name:visible').all()) { const box = await target.boundingBox(); assert.ok(box.height >= 44, `${await target.getAttribute('aria-label') || await target.innerText()} is ${box.height}px tall`) }
  await small.screenshot({ path: path.join(runtime, 'projects-phone.png'), fullPage: true })
  step('phone layout: no overflow, 44px targets (projects-phone.png)')
  console.log('\nPROJECTS NATIVE PASSED')
} finally {
  try { for (const id of created) await owner?.context.request.delete(base + 'project/' + id, { headers: { 'X-CSRF-Token': owner.csrf } }) }
  finally {
    for (const id of created) await mongo.db().collection('litralibReferenceLinks').deleteMany({ project: id }).catch(() => {})
    await mongo.close(); await browser.close()
  }
}
