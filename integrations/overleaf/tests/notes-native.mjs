// Reading notes on the actual native18320 fixture + disposable library18319 (sso-library-fixture.mjs seeds an abstract,
// a multi-line page note and synthetic saved Pi summaries; no model call). Insert each kind at the cursor as comment
// lines, compile, Ctrl+Z; outdated summary label; a collaborator sees only their own notes; phone layout.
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

async function writerLogin(person, viewport = { width: 1440, height: 1000 }) {
  const context = await browser.newContext({ viewport })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
const readDoc = async docId => (await (await fetch(`${updater}/project/${projectId}/doc/${docId}?fromVersion=-1`)).json()).lines.join('\n')
async function setDoc(docId, text, userId) { assert.ok([200, 204].includes((await fetch(`${updater}/project/${projectId}/doc/${docId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines: text.split('\n'), source: 'fixture', user_id: userId, undoing: false }) })).status)) }
let explain = async () => ''
async function until(check, label, ms = 10000) { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 150))) if (await check()) return; throw Error('Timed out: ' + label + '\n' + await explain().catch(error => error.message)) }
async function openPanel(page) {
  await page.goto(base + 'project/' + projectId); await page.locator('.cm-content[contenteditable]').first().waitFor()
  const region = page.getByRole('region', { name: 'Library references' }), heading = region.getByRole('heading', { name: 'References in this paper' })
  await page.waitForTimeout(500)
  if (!(await heading.isVisible())) await page.getByRole('tab', { name: 'Sources', exact: true }).click()
  await heading.waitFor()
  return region
}
async function cursor(page, line, column) {
  await page.getByRole('tab', { name: 'Files', exact: true }).click()
  await page.getByRole('treeitem', { name: 'main.tex' }).click()
  await page.getByRole('tab', { name: 'Sources', exact: true }).click()
  await page.locator('.cm-content').first().getByText('First line text here.').waitFor()
  await page.locator('.cm-content').first().click(); await page.keyboard.press('ControlOrMeta+Home')
  for (let i = 1; i < line; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Home')
  if (column === 'end') await page.keyboard.press('End'); else for (let i = 0; i < column; i++) await page.keyboard.press('ArrowRight')
}
async function compile(context, csrf) {
  const response = await context.request.post(base + 'project/' + projectId + '/compile?auto_compile=false', { headers: { 'X-CSRF-Token': csrf }, data: { rootDoc_id: null, draft: false, check: 'silent', incrementalCompilesEnabled: false, stopOnFirstError: false }, timeout: 120000 })
  assert.equal(response.status(), 200)
  return (await response.json()).status
}
const notesFor = (region, key) => region.getByRole('group', { name: 'Reading notes for ' + key })

try {
  await mongo.connect()
  const editor = fixture.people.find(person => person.role === 'editor'), pro = fixture.people.find(person => person.role === 'editor-pro')
  owner = await writerLogin(editor)
  projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Reading notes fixture' } })).json()).project_id
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) }, { projection: { rootFolder: 1, owner_ref: 1, rootDoc_id: 1 } })
  const ownerId = String(project.owner_ref), mainId = String(project.rootDoc_id)
  const bibId = (await (await owner.context.request.post(base + 'project/' + projectId + '/doc', { headers: { 'X-CSRF-Token': owner.csrf }, data: { name: 'refs.bib', parent_folder_id: String(project.rootFolder[0]._id) } })).json())._id
  const main = '\\documentclass{article}\n\\begin{document}\nFirst line text here.\nSecond line.\n\\bibliographystyle{plain}\n\\bibliography{refs}\n\\end{document}\n'
  await setDoc(mainId, main, ownerId)
  const keys = {}
  let bib = ''
  for (const paper of [tone, resnet]) {
    const plan = await (await owner.context.request.post(base + 'project/' + projectId + '/litralib/references/plan', { headers: { 'X-CSRF-Token': owner.csrf }, data: { paperId: paper.id } })).json()
    bib += plan.add.insert.replace(/^\n/, '') + '\n'
    await setDoc(bibId, bib, ownerId)
    assert.equal((await owner.context.request.post(base + 'project/' + projectId + '/litralib/references/link', { headers: { 'X-CSRF-Token': owner.csrf }, data: { paperId: paper.id, key: plan.add.key, documentId: bibId } })).status(), 200)
    keys[paper.id] = plan.add.key
  }
  const key = keys[tone.id]
  step(`synthetic project: main.tex, refs.bib with linked ${key} and ${keys[resnet.id]}`)
  explain = async () => 'status: ' + await owner.page.getByRole('region', { name: 'Library references' }).getByRole('status').first().textContent({ timeout: 2000 }) + '\nmain.tex:\n' + await readDoc(mainId)

  let region = await openPanel(owner.page)
  await cursor(owner.page, 3, 'end')
  await region.locator('.litralib-links li', { hasText: key }).getByRole('button', { name: 'Reading notes' }).click()
  let notes = notesFor(region, key)
  await notes.getByRole('region', { name: 'From the paper' }).getByText('Second abstract line.', { exact: false }).waitFor()
  await notes.getByRole('region', { name: 'Your notes' }).getByText('FIXTURE_PAGE_NOTE line one', { exact: false }).waitFor()
  await notes.getByRole('region', { name: 'Generated summary' }).getByText('FIXTURE_RESULT two').waitFor()
  assert.equal(await notes.getByText('FIXTURE_TLDR: tone first.').count(), 1)
  assert.equal(await notes.getByRole('region', { name: 'Generated summary' }).getByText('Outdated').count(), 0)
  step('three kinds shown apart: abstract (original), your notes (personal), Pi summary (generated, current)')

  await notes.getByRole('button', { name: 'Insert abstract as comment' }).click()
  await until(async () => (await readDoc(mainId)).includes('% From the paper (abstract)'), 'abstract inserted')
  let text = await readDoc(mainId)
  assert.ok(text.startsWith('\\documentclass{article}\n\\begin{document}\nFirst line text here.\n% From the paper (abstract) — Fixture Tone Mapping'), text)
  assert.match(text, /\n% We map tone adaptively \(twice as fast\) & then enhance\.\n% Second abstract line\.\n% LitraLib: http:\/\/127\.0\.0\.1:18319\/#paper=[^\n]+\nSecond line\./)
  assert.equal(await compile(owner.context, owner.csrf), 'success', 'comment lines compile')
  await owner.page.locator('.cm-content').first().click(); await owner.page.keyboard.press('ControlOrMeta+Z')
  await until(async () => (await readDoc(mainId)) === main, 'undo restores the source exactly')
  step('abstract inserted at the cursor as comment lines with provenance; compiles; Ctrl+Z restores the source exactly')

  region = await openPanel(owner.page)
  await cursor(owner.page, 4, 5) // mid-line: "Secon|d line."
  await region.locator('.litralib-links li', { hasText: key }).getByRole('button', { name: 'Reading notes' }).click()
  notes = notesFor(region, key)
  await notes.getByRole('region', { name: 'Your notes' }).locator('li', { hasText: 'FIXTURE_PAGE_NOTE' }).getByRole('button', { name: 'Insert my note (visible to collaborators)' }).click()
  await until(async () => (await readDoc(mainId)).includes('% My note, PDF p. 3'), 'note inserted')
  text = await readDoc(mainId)
  assert.match(text, /\nSecon\n% My note, PDF p\. 3 — Fixture Tone Mapping[^\n]*\n% FIXTURE_PAGE_NOTE line one\n% line two with 10% & _x_\n% LitraLib: [^\n]*&annotation=[^\n]+\nd line\./, 'mid-line: own lines, the rest of the line kept')
  await notes.getByRole('region', { name: 'Generated summary' }).locator('li', { hasText: 'Results' }).getByRole('button', { name: 'Insert as comment' }).click()
  await until(async () => (await readDoc(mainId)).includes('% Generated summary (Pi, 2026-11-08, current, not reviewed), Results'), 'summary inserted')
  text = await readDoc(mainId)
  assert.match(text, /% Generated summary \(Pi, 2026-11-08, current, not reviewed\), Results — Fixture Tone Mapping[^\n]*\n% - FIXTURE_RESULT one\n% - FIXTURE_RESULT two\n/)
  for (const line of text.split('\n').filter(line => /FIXTURE_|LitraLib:|Generated summary|My note/.test(line))) assert.match(line, /^% /, 'every inserted line is a comment')
  assert.doesNotMatch(text, /FIXTURE_PRIVATE_NOTE/, 'a highlight comment you did not choose stays out')
  assert.equal(await compile(owner.context, owner.csrf), 'success')
  step('your multi-line note (mid-line) and a generated summary part inserted with their kind in the header; compiles')

  await region.locator('.litralib-links li', { hasText: keys[resnet.id] }).getByRole('button', { name: 'Reading notes' }).click()
  const stale = notesFor(region, keys[resnet.id])
  await stale.getByRole('region', { name: 'Generated summary' }).getByText('Outdated').waitFor()
  await stale.getByText('The paper changed after this summary was made.').waitFor()
  step('a summary made before the paper changed is labelled outdated')

  const other = await writerLogin(pro)
  const proUser = await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': pro.accountId }, { projection: { _id: 1 } })
  await mongo.db().collection('projects').updateOne({ _id: new ObjectId(projectId) }, { $addToSet: { collaberator_refs: proUser._id } })
  const read = await (await other.context.request.post(base + 'project/' + projectId + '/litralib/notes', { headers: { 'X-CSRF-Token': other.csrf }, data: { key } })).json()
  assert.deepEqual(read.personal.map(item => item.comment), ['OTHER_ACCOUNT_NOTE'], 'a collaborator reads only their own notes')
  assert.doesNotMatch(JSON.stringify(read), /FIXTURE_PAGE_NOTE|FIXTURE_PRIVATE_NOTE/)
  assert.equal((await other.context.request.post(base + 'project/' + projectId + '/litralib/notes', { headers: { 'X-CSRF-Token': other.csrf }, data: { key: 'not-linked' } })).status(), 409)
  assert.equal((await other.context.request.post(base + 'project/' + projectId + '/litralib/notes', { data: { key } })).status(), 403, 'CSRF required')
  const theirs = await openPanel(other.page)
  await theirs.locator('.litralib-links li', { hasText: key }).getByRole('button', { name: 'Reading notes' }).click()
  await notesFor(theirs, key).getByText('OTHER_ACCOUNT_NOTE').waitFor()
  assert.equal(await notesFor(theirs, key).getByText(/FIXTURE_PAGE_NOTE/).count(), 0)
  step("an editor collaborator sees only their own notes beside the same paper (the author's notes only where inserted)")

  const phone = await writerLogin(editor, { width: 390, height: 844 })
  await phone.page.goto(base + 'project/' + projectId)
  await phone.page.getByRole('navigation', { name: 'Writer view' }).getByRole('button', { name: 'Paper', exact: true }).click()
  const phoneRegion = phone.page.getByRole('region', { name: 'Library references' })
  await phoneRegion.getByRole('heading', { name: 'References in this paper' }).waitFor()
  await phoneRegion.locator('.litralib-links li', { hasText: key }).getByRole('button', { name: 'Reading notes' }).click()
  await notesFor(phoneRegion, key).getByText('FIXTURE_RESULT one').waitFor()
  const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 1, 'no horizontal page overflow on a phone: ' + overflow)
  const small = await phoneRegion.locator('button:visible, .litralib-check:visible').evaluateAll(nodes => nodes.filter(node => node.getBoundingClientRect().height < 44).map(node => node.textContent.slice(0, 30)))
  assert.deepEqual(small, [], 'touch targets are at least 44px on a phone')
  await phone.page.screenshot({ path: path.join(runtime, 'notes-phone.png') })
  step('phone layout with reading notes open: no overflow, 44px targets (notes-phone.png)')
  console.log('\nNOTES NATIVE PASSED')
} finally {
  try { if (projectId && owner) await owner.context.request.delete(base + 'project/' + projectId, { headers: { 'X-CSRF-Token': owner.csrf } }) }
  finally {
    if (projectId) await mongo.db().collection('litralibReferenceLinks').deleteMany({ project: projectId }).catch(() => {})
    await mongo.close(); await browser.close()
  }
}
