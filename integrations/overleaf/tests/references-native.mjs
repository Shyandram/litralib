// Library reference links on the actual native18320 fixture + disposable library18319 (sso-library-fixture.mjs).
// Sign in with a library account, link an existing entry, add a new one in the editor, undo, pull a library change
// into a linked entry, check privacy and phone layout. Synthetic project only; no production/trial access.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/', updater = 'http://127.0.0.1:18323'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
assert.ok(fixture.papers?.length === 2, 'restart sso-library-fixture.mjs so it seeds the synthetic papers')
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const resnet = fixture.papers.find(paper => /Residual/.test(paper.title)), tone = fixture.papers.find(paper => /Tone/.test(paper.title))
let projectId, owner, librarian, restore

async function libraryContext(person, viewport = { width: 1440, height: 1000 }) {
  const context = await browser.newContext({ viewport })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  return context
}
async function writerLogin(person, viewport) {
  const context = await libraryContext(person, viewport), page = await context.newPage()
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
const readDoc = async docId => (await (await fetch(`${updater}/project/${projectId}/doc/${docId}?fromVersion=-1`)).json()).lines.join('\n')
async function until(check, label, ms = 10000) { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 150))) if (await check()) return; throw Error('Timed out: ' + label) }
async function openPanel(page) {
  await page.goto(base + 'project/' + projectId); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  const region = page.getByRole('region', { name: 'Library references' }), heading = region.getByRole('heading', { name: 'References in this paper' })
  await page.waitForTimeout(500) // the rail restores the last open panel; clicking its tab again would close it
  if (!(await heading.isVisible())) await page.getByRole('tab', { name: 'Sources', exact: true }).click()
  await heading.waitFor()
  return region
}
const status = region => region.getByRole('status').first()

try {
  await mongo.connect()
  const editor = fixture.people.find(person => person.role === 'editor'), admin = fixture.people.find(person => person.role === 'admin'), pro = fixture.people.find(person => person.role === 'editor-pro')
  librarian = await libraryContext(admin)
  const setVolume = async volume => assert.equal((await librarian.request.patch(fixture.origin + '/api/papers/' + resnet.id, { headers: { Origin: fixture.origin }, data: { volume } })).status(), 200)
  restore = () => setVolume('')
  await restore() // the fixture library outlives a run; start from the seeded record
  owner = await writerLogin(editor)
  projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Library references fixture' } })).json()).project_id
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) }, { projection: { rootFolder: 1, owner_ref: 1 } })
  const bib = await (await owner.context.request.post(base + 'project/' + projectId + '/doc', { headers: { 'X-CSRF-Token': owner.csrf }, data: { name: 'refs.bib', parent_folder_id: String(project.rootFolder[0]._id) } })).json()
  const bibId = bib._id
  const initial = '@inproceedings{resnet,\n  title = {Deep Residual Learning for Image Recognition},\n  author = {Kaiming He and Xiangyu Zhang and Shaoqing Ren and Jian Sun},\n  booktitle = {IEEE Conference on Computer Vision and Pattern Recognition},\n  year = {2016},\n  pages = {770--778},\n  doi = {10.1109/CVPR.2016.90},\n  note = {keep}\n}\n'
  assert.ok([200, 204].includes((await fetch(`${updater}/project/${projectId}/doc/${bibId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines: initial.split('\n'), source: 'fixture', user_id: String(project.owner_ref), undoing: false }) })).status))
  step('synthetic project with refs.bib holding an existing ResNet entry (key resnet)')

  let region = await openPanel(owner.page)
  // The Papers panel lists the paper's references (the .bib entries), linked to the library or not.
  const listed = region.locator('.litralib-refs li', { hasText: 'resnet' })
  await listed.getByText('Deep Residual Learning for Image Recognition').waitFor()
  await listed.getByText('He, Zhang, Ren et al. · 2016', { exact: false }).waitFor()
  await listed.getByText('Not in your library').waitFor()
  await listed.getByText('Not cited').waitFor()
  await listed.getByRole('button', { name: 'Find in library' }).waitFor()
  step('the Papers panel lists refs.bib entries with title, authors and year; resnet shows as not in the library and not cited')
  await owner.page.screenshot({ path: path.join(runtime, 'references-desktop.png') })
  await region.getByLabel('Find a paper').fill('Residual'); await region.getByRole('button', { name: 'Search' }).click()
  await region.getByRole('button', { name: 'Use in this paper' }).first().click()
  await region.getByText('Already in this paper:').waitFor()
  await region.getByRole('button', { name: 'Link this entry' }).click()
  await until(async () => /Linked resnet/.test(await status(region).textContent()), 'link existing')
  assert.equal(await readDoc(bibId), initial, 'linking does not touch the source')
  step('a paper with the same DOI links the existing entry instead of adding a duplicate')

  await region.getByLabel('Find a paper').fill('Fixture Tone'); await region.getByRole('button', { name: 'Search' }).click()
  await region.getByRole('button', { name: 'Use in this paper' }).first().click()
  await region.getByRole('button', { name: 'Add to refs.bib' }).click()
  await until(async () => /Added author2026fixture/.test(await status(region).textContent()), 'add new entry')
  const added = await readDoc(bibId)
  assert.ok(added.startsWith(initial), 'existing text untouched')
  assert.match(added, /@misc\{author2026fixture,\n  title = \{Fixture Tone Mapping for Night Scenes\},\n  author = \{Fixture Author and Second Author\},\n  year = \{2026\},\n  eprint = \{2601\.01234\},\n  archiveprefix = \{arXiv\}\n\}/)
  await until(async () => (await region.locator('.litralib-state-current').count()) === 2, 'both links up to date')
  assert.equal(await region.locator('.litralib-links li').count(), 2)
  const rows = await mongo.db().collection('litralibReferenceLinks').find({ project: projectId }).toArray()
  assert.deepEqual(rows.map(row => [row.key, row.paperId]).sort(), [['author2026fixture', tone.id], ['resnet', resnet.id]].sort())
  step('a new paper is added to refs.bib through the editor and both links are up to date')

  await owner.page.keyboard.press('ControlOrMeta+Z')
  await until(async () => !(await readDoc(bibId)).includes('author2026fixture'), 'editor undo')
  region = await openPanel(owner.page)
  await until(async () => (await region.locator('.litralib-state-missing').count()) === 1, 'missing after undo')
  await region.locator('.litralib-links li', { hasText: 'author2026fixture' }).getByRole('button', { name: 'Unlink' }).click()
  await until(async () => (await region.locator('.litralib-links li').count()) === 1, 'unlink')
  step('Ctrl+Z in the editor removes the added entry; the link then shows "Entry not found" and can be unlinked')

  await setVolume('35')
  region = await openPanel(owner.page)
  const item = region.locator('.litralib-links li', { hasText: 'resnet' })
  await item.locator('.litralib-state-changed').waitFor()
  await item.getByRole('button', { name: 'Review changes' }).click()
  const table = item.getByRole('group', { name: 'Library changes for resnet' })
  assert.deepEqual(await table.locator('tbody tr td:first-child').allTextContents(), ['volume'])
  await table.getByRole('button', { name: 'Apply to refs.bib' }).click()
  await until(async () => /Updated resnet/.test(await status(region).textContent()), 'apply library update')
  const updated = await readDoc(bibId)
  assert.match(updated, /^@inproceedings\{resnet,/)
  assert.match(updated, /volume = \{35\}/)
  assert.match(updated, /note = \{keep\}/)
  await item.locator('.litralib-state-current').waitFor()
  const history = await owner.context.request.get(base + 'project/' + projectId + '/updates?min_count=10')
  assert.equal(history.status(), 200)
  step('a library change shows as "Library changed", previews only the changed field and applies in the editor keeping key and local fields')

  const outsider = await writerLogin(pro)
  for (const [method, route] of [['get', 'references'], ['post', 'references/search'], ['post', 'references/plan']]) {
    const response = await outsider.context.request[method](base + 'project/' + projectId + '/litralib/' + route, { headers: { 'X-CSRF-Token': outsider.csrf }, ...(method === 'post' ? { data: { paperId: resnet.id } } : {}), maxRedirects: 0 })
    assert.ok([302, 403, 404].includes(response.status()), route + ' refused for a non-member: ' + response.status())
  }
  const forged = await owner.context.request.post(base + 'project/' + projectId + '/litralib/references/link', { headers: { 'X-CSRF-Token': owner.csrf }, data: { paperId: tone.id, key: 'resnet', documentId: bibId } })
  assert.equal(forged.status(), 409, 'cannot link an entry to a paper with a different identity')
  assert.equal((await owner.context.request.post(base + 'project/' + projectId + '/litralib/references/link', { data: { paperId: tone.id, key: 'resnet', documentId: bibId } })).status(), 403, 'CSRF required')
  step('non-members are refused, CSRF is required, and a contradicting link is rejected')

  const phone = await writerLogin(editor, { width: 390, height: 844 })
  await phone.page.goto(base + 'project/' + projectId)
  await phone.page.getByRole('navigation', { name: 'Writer view' }).getByRole('button', { name: 'Paper', exact: true }).click()
  const phoneRegion = phone.page.getByRole('region', { name: 'Library references' })
  await phoneRegion.getByRole('heading', { name: 'References in this paper' }).waitFor()
  const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 1, 'no horizontal page overflow on a phone: ' + overflow)
  const small = await phoneRegion.locator('button:visible').evaluateAll(buttons => buttons.filter(button => button.getBoundingClientRect().height < 44).map(button => button.textContent + ' ' + Math.round(button.getBoundingClientRect().height) + 'px'))
  assert.deepEqual(small, [], 'touch targets are at least 44px on a phone')
  await phone.page.screenshot({ path: path.join(runtime, 'references-phone.png') })
  step('phone layout: no overflow, 44px targets (references-phone.png)')
  console.log('\nREFERENCES NATIVE PASSED')
} finally {
  try { await restore?.() } catch {}
  try { if (projectId && owner) await owner.context.request.delete(base + 'project/' + projectId, { headers: { 'X-CSRF-Token': owner.csrf } }) }
  finally { if (projectId) await mongo.db().collection('litralibReferenceLinks').deleteMany({ project: projectId }).catch(() => {}); await mongo.close(); await browser.close() }
}
