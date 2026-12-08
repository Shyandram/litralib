// Argument on the actual native18320 fixture + disposable library18319 (sso-library-fixture.mjs).
// Link a heading to a part of your own map (marker under the heading as an editor edit), Ctrl+Z, rename the heading,
// map changes (unrelated: still current; linked: outdated with then/now; Mark reviewed), node deleted (gone), the
// library's "Used in Writer" over loopback only, a collaborator sees nothing private, phone layout.
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/', updater = 'http://127.0.0.1:18323', web = 'http://127.0.0.1:18321'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const SUB = crypto.randomUUID(), UNRELATED = crypto.randomUUID()
let projectId, owner, mapId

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
  const region = page.getByRole('region', { name: 'Argument' })
  await page.waitForTimeout(500)
  if (!(await region.isVisible())) await page.getByRole('tab', { name: 'Argument', exact: true }).click()
  await region.getByRole('heading', { name: 'Sections linked to research maps' }).waitFor()
  return region
}
// Library map edits as the owner, through the library's own API (revision-checked like the research page).
async function editMap(context, change) {
  const current = (await (await context.request.get(`${fixture.origin}/api/research/workspaces/${mapId}`)).json()).data
  const response = await context.request.patch(`${fixture.origin}/api/research/workspaces/${mapId}`, { headers: { Origin: fixture.origin }, data: change(structuredClone(current)) })
  assert.equal(response.status(), 200, await response.text())
}
async function link(page, region, section, part = /^Sub-question: Pilot/) {
  await region.getByRole('button', { name: 'Link a section to a map' }).click()
  await region.getByLabel('Research map', { exact: true }).selectOption({ label: 'When does adaptive tone mapping help?' })
  const target = region.getByLabel('Part of the map', { exact: true })
  await target.waitFor()
  const option = (await target.locator('option').allTextContents()).find(text => part.test(text)); assert.ok(option, 'map part option')
  await target.selectOption({ label: option })
  const sections = region.getByLabel('Section in this paper', { exact: true })
  await sections.waitFor({ timeout: 8000 }).catch(async () => { await page.screenshot({ path: path.join(runtime, 'maps-debug.png') }); throw Error('no section list:\n' + await region.innerText()) })
  const heading = (await sections.locator('option').allTextContents()).find(text => text.trim().endsWith(section)); assert.ok(heading, 'section option')
  await sections.selectOption({ label: heading })
  await region.getByRole('button', { name: 'Link section' }).click()
  await until(async () => /^Linked/.test(await region.getByRole('status').first().textContent()), 'linked')
}

try {
  await mongo.connect()
  const editor = fixture.people.find(person => person.role === 'editor'), pro = fixture.people.find(person => person.role === 'editor-pro')
  owner = await writerLogin(editor)
  const created = await owner.context.request.post(fixture.origin + '/api/research/workspaces', { headers: { Origin: fixture.origin }, data: { question: 'When does adaptive tone mapping help?', subquestions: [{ id: SUB, text: 'Pilot result: accuracy +1.2 points on the held-out split' }, { id: UNRELATED, text: 'Unrelated branch' }], paperIds: [], answer: '', nextSteps: '', findings: [] } })
  assert.equal(created.status(), 201, await created.text())
  mapId = (await created.json()).data.id
  projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Map sections fixture' } })).json()).project_id
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) }, { projection: { owner_ref: 1, rootDoc_id: 1 } })
  const ownerId = String(project.owner_ref), mainId = String(project.rootDoc_id)
  const main = '\\documentclass{article}\n\\begin{document}\n\\section{Introduction}\nWhy it matters.\n\\section{Method}\\label{sec:method} % keep\nWe map tone.\n\\subsection{Ablation}\nMore.\n\\end{document}\n'
  await setDoc(mainId, main, ownerId)
  step('synthetic map (two sub-questions) in the library; project with three headings')
  explain = async () => 'status: ' + await owner.page.getByRole('region', { name: 'Argument' }).getByRole('status').first().textContent({ timeout: 2000 }) + '\nmain.tex:\n' + await readDoc(mainId)

  let region = await openPanel(owner.page)
  await region.getByText('No sections are linked to research maps yet.').waitFor()
  await link(owner.page, region, 'Method')
  let text = await readDoc(mainId)
  assert.match(text, /\\section\{Method\}\\label\{sec:method\} % keep\n% litralib:map [a-z2-7]{8}\nWe map tone\./, 'marker on its own line under the heading; prose untouched')
  const links = region.locator('.litralib-map-links li')
  await until(async () => (await links.count()) === 1, 'listed')
  await links.first().getByText('Up to date').waitFor()
  await links.first().getByText('Sub-question: Pilot result: accuracy +1.2 points on the held-out split').waitFor()
  assert.equal(await links.first().getByRole('link', { name: 'Open in LitraLib ↗' }).getAttribute('href'), `${fixture.origin}/research.html?id=${mapId}&node=${SUB}`)
  step('link “Method” to a sub-question: marker typed under the heading (after \\label and a comment), listed as up to date with the library link')

  await owner.page.locator('.cm-content').first().click(); await owner.page.keyboard.press('ControlOrMeta+Z')
  await until(async () => !(await readDoc(mainId)).includes('litralib:map'), 'undo')
  assert.equal(await readDoc(mainId), main)
  region = await openPanel(owner.page)
  await region.locator('.litralib-map-links li').first().getByText('Marker removed from the draft').waitFor()
  await region.locator('.litralib-map-links li').first().getByRole('button', { name: 'Forget' }).click()
  await until(async () => (await region.locator('.litralib-map-links li').count()) === 0, 'forget')
  assert.equal(await mongo.db().collection('litralibMapLinks').countDocuments({ project: projectId }), 0, 'forgetting deletes the stored snapshot')
  step('Ctrl+Z removes the marker exactly; the link shows as removed and Forget deletes its row')

  await link(owner.page, region, 'Method')
  await until(async () => (await region.locator('.litralib-map-links li').count()) === 1, 'relinked')
  await setDoc(mainId, (await readDoc(mainId)).replace('\\section{Method}', '\\section{Methods and setup}'), ownerId)
  region = await openPanel(owner.page)
  await region.locator('.litralib-map-links li strong', { hasText: 'Methods and setup' }).waitFor()
  await region.locator('.litralib-map-links li').first().getByText('Up to date').waitFor()
  step('renaming the heading keeps the link (the marker identifies it)')

  await editMap(owner.context, map => { map.subquestions.find(q => q.id === UNRELATED).text = 'Unrelated branch, edited'; return map })
  region = await openPanel(owner.page)
  await region.locator('.litralib-map-links li').first().getByText('Up to date').waitFor()
  await editMap(owner.context, map => { map.subquestions.find(q => q.id === SUB).text = 'Pilot result: accuracy +0.4 points after the fix'; return map })
  region = await openPanel(owner.page)
  const item = region.locator('.litralib-map-links li').first()
  await item.getByText('Map changed').waitFor()
  await item.getByRole('button', { name: 'Compare with the map' }).click()
  const compare = region.getByRole('group', { name: /Map changes for/ })
  await compare.getByText('Pilot result: accuracy +1.2 points on the held-out split').first().waitFor()
  await compare.getByText('Pilot result: accuracy +0.4 points after the fix').first().waitFor()
  const beforeReview = await readDoc(mainId)
  await compare.getByRole('button', { name: 'Mark reviewed' }).click()
  await item.getByText('Up to date').waitFor()
  assert.equal(await readDoc(mainId), beforeReview, 'reviewing never rewrites the manuscript')
  const reviewed = await mongo.db().collection('litralibMapLinks').findOne({ project: projectId })
  assert.deepEqual([reviewed.label, reviewed.snapshot], ['Pilot result: accuracy +0.4 points after the fix', ''], 'Mark reviewed overwrites the stored label/snapshot (a sub-question has its wording as label, no extra text)')
  await item.getByText('Sub-question: Pilot result: accuracy +0.4 points after the fix').waitFor()
  step('an unrelated map edit keeps it current; editing the linked part shows then/now; Mark reviewed returns to current without touching the draft')

  const used = await (await owner.context.request.get(`${fixture.origin}/api/research/workspaces/${mapId}/writer-sections`)).json()
  assert.deepEqual(used.data.sections.map(s => [s.projectName, s.heading, s.targetId, s.url]), [['Map sections fixture', 'Methods and setup', SUB, `${base}project/${projectId}`]])
  const body = JSON.stringify({ accountId: editor.accountId, mapId })
  assert.equal((await fetch(web + '/internal/litralib/map-sections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).status, 401, 'no secret')
  for (const url of [base + 'internal/litralib/map-sections', 'http://127.0.0.1:18320/internal/litralib/map-sections']) {
    const status = (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + fixture.secret }, body })).status
    assert.ok([401, 404].includes(status), 'refused through the gateway, even with the secret: ' + url + ' ' + status)
  }
  step('library “Used in Writer” lists the section over loopback; the endpoint refuses calls without the secret or through the gateway')

  // The older token-based Markdown snapshot import still works beside the durable links (synthetic token, never printed).
  const minted = await owner.context.request.post(fixture.origin + '/api/settings/agent-tokens', { headers: { Origin: fixture.origin }, data: { name: 'maps fixture', scopes: ['library:read', 'research:read'], expiresInDays: 7 } })
  assert.equal(minted.status(), 201)
  const token = /llat_[A-Za-z0-9_-]+/.exec(await minted.text())?.[0]; assert.ok(token, 'token minted')
  await openPanel(owner.page)
  await owner.page.getByRole('tab', { name: 'Sources', exact: true }).click()
  await owner.page.locator('summary', { hasText: 'Research maps and token access' }).click()
  await owner.page.getByLabel('Personal access token').fill(token)
  await owner.page.getByRole('button', { name: 'Connect library' }).click()
  await owner.page.getByRole('button', { name: 'Research maps', exact: true }).click()
  await owner.page.getByRole('button', { name: 'When does adaptive tone mapping help?' }).click()
  const snapshot = owner.page.getByRole('region', { name: 'Research import preview' })
  await snapshot.getByLabel("Share this snapshot with this paper's collaborators").check()
  await snapshot.getByRole('button', { name: 'Add research notes to this paper' }).click()
  await until(async () => /Added .+\. Future map edits/.test(await owner.page.locator('.lt-dock-panel[data-dock-panel="sources"] .litralib-status').last().textContent()), 'snapshot import')
  step('the token-based Markdown snapshot import still adds research notes (explicit sharing) beside the section links')

  const outsider = await writerLogin(pro)
  const proUser = await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': pro.accountId }, { projection: { _id: 1 } })
  await mongo.db().collection('projects').updateOne({ _id: new ObjectId(projectId) }, { $addToSet: { collaberator_refs: proUser._id } })
  const listed = await (await outsider.context.request.get(base + 'project/' + projectId + '/litralib/maps')).json()
  assert.deepEqual(Object.keys(listed.links[0]).sort(), ['draft', 'heading', 'linkId', 'mine', 'where'])
  assert.doesNotMatch(JSON.stringify(listed), /Pilot|accuracy|research\.html|subquestion/i)
  assert.equal((await outsider.context.request.post(base + 'project/' + projectId + '/litralib/maps/plan', { headers: { 'X-CSRF-Token': outsider.csrf }, data: { mapId, targetId: SUB } })).status(), 404, "nobody links another account's map")
  assert.equal((await outsider.context.request.post(base + 'project/' + projectId + '/litralib/maps/review', { headers: { 'X-CSRF-Token': outsider.csrf }, data: { linkId: listed.links[0].linkId } })).status(), 404)
  assert.equal((await outsider.context.request.post(base + 'project/' + projectId + '/litralib/maps/remove', { headers: { 'X-CSRF-Token': outsider.csrf }, data: { linkId: listed.links[0].linkId } })).status(), 403)
  const theirs = await openPanel(outsider.page)
  await theirs.locator('.litralib-map-links li').first().getByText('Research link').waitFor()
  assert.equal(await theirs.getByRole('button', { name: /Compare|Mark reviewed|Forget/ }).count(), 0)
  assert.equal(await theirs.getByRole('link', { name: 'Open in LitraLib ↗' }).count(), 0)
  const theirsUsed = await outsider.context.request.get(`${fixture.origin}/api/research/workspaces/${mapId}/writer-sections`)
  assert.equal(theirsUsed.status(), 404, "another account cannot ask for this map's sections")
  step("an editor collaborator sees only that “Methods and setup” has a research link; no target, state, preview or link; cannot review or remove it")

  await editMap(owner.context, map => { map.subquestions = map.subquestions.filter(q => q.id !== SUB); return map })
  region = await openPanel(owner.page)
  await region.locator('.litralib-map-links li').first().getByText('Removed from the map').waitFor()
  assert.equal(await region.locator('.litralib-map-links li').first().getByRole('link', { name: 'Open in LitraLib ↗' }).count(), 0)
  step('deleting the node in the library shows the link as removed from the map')

  // Link the storyline: every remaining point of the map under the heading its storyline section matches, in one go.
  const markersBefore = ((await readDoc(mainId)).match(/% litralib:map /g) || []).length, linksBefore = await mongo.db().collection('litralibMapLinks').countDocuments({ project: projectId })
  region = await openPanel(owner.page)
  await region.getByRole('button', { name: 'Link a section to a map' }).click()
  await region.getByLabel('Research map', { exact: true }).selectOption({ label: 'When does adaptive tone mapping help?' })
  const whole = region.getByRole('group', { name: 'Link the whole storyline' })
  await whole.getByText('Link 2 points of the storyline under the headings that match: Introduction (2).').waitFor()
  await whole.getByRole('button', { name: 'Link the storyline' }).click()
  await until(async () => /^Linked 2 points of the storyline/.test(await region.getByRole('status').first().textContent()), 'storyline linked')
  const afterWhole = await readDoc(mainId)
  assert.equal((afterWhole.match(/% litralib:map /g) || []).length, markersBefore + 2)
  assert.match(afterWhole, /\\section\{Introduction\}\n% litralib:map [a-z2-7]{8}\n% litralib:map [a-z2-7]{8}\nWhy it matters\./, 'both markers under Introduction; prose untouched')
  await until(async () => await mongo.db().collection('litralibMapLinks').countDocuments({ project: projectId }) === linksBefore + 2, 'two links recorded')
  await region.getByRole('button', { name: 'Link a section to a map' }).click()
  await region.getByLabel('Research map', { exact: true }).selectOption({ label: 'When does adaptive tone mapping help?' })
  await region.getByRole('group', { name: 'Link the whole storyline' }).getByText(/No point is left to link/).waitFor()
  await region.getByRole('button', { name: 'Close', exact: true }).click()
  step('Link the storyline: the question and the remaining sub-question go under Introduction as two markers, recorded as links; then nothing is left')

  const phone = await writerLogin(editor, { width: 390, height: 844 })
  await phone.page.goto(base + 'project/' + projectId)
  await phone.page.getByRole('navigation', { name: 'Writer view' }).getByRole('button', { name: 'Paper', exact: true }).click()
  await phone.page.getByRole('tab', { name: 'Argument', exact: true }).click()
  const phoneRegion = phone.page.getByRole('region', { name: 'Argument' })
  await phoneRegion.getByRole('heading', { name: 'Sections linked to research maps' }).waitFor()
  await phoneRegion.getByRole('button', { name: 'Link a section to a map' }).click()
  await phoneRegion.getByLabel('Research map', { exact: true }).waitFor()
  await phoneRegion.scrollIntoViewIfNeeded()
  const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 1, 'no horizontal page overflow on a phone: ' + overflow)
  const small = await phoneRegion.locator('button:visible, select:visible, .litralib-link:visible').evaluateAll(nodes => nodes.filter(node => node.getBoundingClientRect().height < 44).map(node => node.textContent.slice(0, 30)))
  assert.deepEqual(small, [], 'touch targets are at least 44px on a phone')
  await phone.page.screenshot({ path: path.join(runtime, 'maps-phone.png') })
  step('phone layout with the link form open: no overflow, 44px targets (maps-phone.png)')
  console.log('\nMAPS NATIVE PASSED')
} finally {
  try { if (projectId && owner) await owner.context.request.delete(base + 'project/' + projectId, { headers: { 'X-CSRF-Token': owner.csrf } }) }
  finally {
    if (projectId) await mongo.db().collection('litralibMapLinks').deleteMany({ project: projectId }).catch(() => {})
    await mongo.close(); await browser.close()
  }
}
