// Quotes from library highlights on the actual native18320 fixture + disposable library18319 (sso-library-fixture.mjs).
// Insert your own highlight at the cursor (mid-line, line end, inside an environment), compile, undo, find it again;
// a read-only collaborator sees no annotation state or content; phone layout. Also the priority 1 guards that need a
// second editor: bibliography hash guard after a concurrent edit, and the read-only references path.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/', updater = 'http://127.0.0.1:18323'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const tone = fixture.papers.find(paper => /Tone/.test(paper.title))
assert.ok(tone?.highlights?.editor, 'restart sso-library-fixture.mjs so it seeds the synthetic highlights')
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
// Cursor at (line, column) of main.tex with real keys (Overleaf reopens the last file, so open main.tex first).
async function cursor(page, line, column) {
  await page.getByRole('tab', { name: 'Files', exact: true }).click()
  await page.getByRole('treeitem', { name: 'main.tex' }).click()
  await page.getByRole('tab', { name: 'Sources', exact: true }).click()
  await page.locator('.cm-content').first().getByText('First line text here.').or(page.locator('.cm-content').first().getByText('\\documentclass')).first().waitFor()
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

try {
  await mongo.connect()
  const editor = fixture.people.find(person => person.role === 'editor'), pro = fixture.people.find(person => person.role === 'editor-pro')
  owner = await writerLogin(editor)
  projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Quotes fixture' } })).json()).project_id
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) }, { projection: { rootFolder: 1, owner_ref: 1, rootDoc_id: 1 } })
  const ownerId = String(project.owner_ref), mainId = String(project.rootDoc_id)
  const bibId = (await (await owner.context.request.post(base + 'project/' + projectId + '/doc', { headers: { 'X-CSRF-Token': owner.csrf }, data: { name: 'refs.bib', parent_folder_id: String(project.rootFolder[0]._id) } })).json())._id
  const main = '\\documentclass{article}\n\\begin{document}\nFirst line text here.\n\\begin{itemize}\n\\item Item one\n\\end{itemize}\n\\bibliographystyle{plain}\n\\bibliography{refs}\n\\end{document}\n'
  await setDoc(mainId, main, ownerId)
  const plan = await (await owner.context.request.post(base + 'project/' + projectId + '/litralib/references/plan', { headers: { 'X-CSRF-Token': owner.csrf }, data: { paperId: tone.id } })).json()
  await setDoc(bibId, plan.add.insert.replace(/^\n/, ''), ownerId)
  assert.equal((await owner.context.request.post(base + 'project/' + projectId + '/litralib/references/link', { headers: { 'X-CSRF-Token': owner.csrf }, data: { paperId: tone.id, key: plan.add.key, documentId: bibId } })).status(), 200)
  const key = plan.add.key
  step(`synthetic project: main.tex, refs.bib with linked ${key}`)

  // Priority 1 guard: a concurrent bibliography edit between preview and Add is refused.
  explain = async () => 'status: ' + await owner.page.getByRole('region', { name: 'Library references' }).getByRole('status').first().textContent({ timeout: 2000 }) + '\nmain.tex:\n' + await readDoc(mainId)
  let region = await openPanel(owner.page)
  await region.getByLabel('Find a paper').fill('Residual'); await region.getByRole('button', { name: 'Search' }).click()
  await region.getByRole('button', { name: 'Use in this paper' }).first().click()
  await region.getByRole('button', { name: 'Add to refs.bib' }).waitFor()
  const bibBefore = await readDoc(bibId)
  await setDoc(bibId, bibBefore + '% edited in another tab\n', ownerId)
  await owner.page.waitForTimeout(1500)
  await region.getByRole('button', { name: 'Add to refs.bib' }).click()
  await until(async () => /bibliography file changed/i.test(await region.getByRole('status').first().textContent()), 'hash guard')
  assert.equal(await readDoc(bibId), bibBefore + '% edited in another tab\n', 'nothing inserted into the changed file')
  step('Add after a concurrent edit to refs.bib is refused and inserts nothing')

  region = await openPanel(owner.page)
  await cursor(owner.page, 3, 6) // "First |line text here."
  await region.locator('.litralib-links li', { hasText: key }).getByRole('button', { name: 'Quote a highlight' }).click()
  const picker = region.getByRole('group', { name: 'Your highlights in ' + key })
  await picker.locator('blockquote', { hasText: 'Tone fell 50%' }).waitFor()
  assert.equal(await picker.locator('blockquote').count(), 1, "only the editor's own highlight")
  assert.equal(await picker.getByText('OTHER_ACCOUNT_PASSAGE').count(), 0)
  await picker.getByRole('button', { name: 'Insert at cursor' }).click()
  await until(async () => /Quoted page 7/.test(await region.getByRole('status').first().textContent()), 'insert mid-line')
  let text = await readDoc(mainId)
  const midline = /First \n``Tone fell 50\\% \\& the first estimation step\\_2 converged\.''~\\cite\{author2026fixture\}\n% litralib:quote ([a-z2-7]{8})\nline text here\.\n/.exec(text)
  assert.ok(midline, 'escaped quote on its own line; the rest of the line is not commented out:\n' + text)
  assert.doesNotMatch(text, /FIXTURE_PRIVATE_NOTE|PDF p\./, 'no note or page unless asked')
  const quotes = region.locator('.litralib-quote-anchors li')
  await until(async () => (await quotes.count()) === 1, 'quote listed')
  await quotes.first().getByText('Your highlight').waitFor()
  assert.match(await quotes.first().getByRole('link').getAttribute('href'), new RegExp(`#read=${tone.id}&page=7&source=pdf&annotation=${tone.highlights.editor}$`))
  assert.equal(await compile(owner.context, owner.csrf), 'success', 'the project compiles with the inserted quote')
  step('mid-line insertion: escaped, own line, marker found, links to the highlight, compiles')

  await owner.page.locator('.cm-content').first().click(); await owner.page.keyboard.press('ControlOrMeta+Z')
  await until(async () => !(await readDoc(mainId)).includes('litralib:quote'), 'undo')
  assert.equal(await readDoc(mainId), main)
  region = await openPanel(owner.page)
  await region.locator('.litralib-quote-anchors li').first().getByText('Quote removed from the draft').waitFor()
  await region.locator('.litralib-quote-anchors li').first().getByRole('button', { name: 'Forget' }).click()
  await until(async () => (await region.locator('.litralib-quote-anchors li').count()) === 0, 'forget')
  step('Ctrl+Z removes the quote exactly; the list shows it as removed and it can be forgotten')

  await cursor(owner.page, 5, 'end') // "\item Item one|" inside itemize
  await region.locator('.litralib-links li', { hasText: key }).getByRole('button', { name: 'Quote a highlight' }).click()
  await region.getByLabel('Add the PDF page to the citation').check()
  await region.getByLabel(/Include my note in the draft/).check()
  await region.getByRole('button', { name: 'Insert at cursor' }).click()
  await until(async () => /Quoted page 7/.test(await region.getByRole('status').first().textContent()), 'insert in environment')
  text = await readDoc(mainId)
  assert.match(text, /\\item Item one\n``Tone fell[^\n]*''~\\cite\[PDF p\.~7\]\{author2026fixture\}\n% Note: FIXTURE_PRIVATE_NOTE: compare with ours\n% litralib:quote [a-z2-7]{8}\n\\end\{itemize\}/)
  assert.equal(await compile(owner.context, owner.csrf), 'success')
  step('line-end insertion inside itemize with the opted-in PDF page and note; compiles')

  // A read-only collaborator: references are visible without write actions; quotes show no annotation state.
  const outsider = await writerLogin(pro)
  const proUser = await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': pro.accountId }, { projection: { _id: 1 } })
  await mongo.db().collection('projects').updateOne({ _id: new ObjectId(projectId) }, { $addToSet: { readOnly_refs: proUser._id } })
  const listed = await (await outsider.context.request.get(base + 'project/' + projectId + '/litralib/quotes')).json()
  assert.equal(listed.quotes.length, 1)
  assert.deepEqual([listed.quotes[0].mine, listed.quotes[0].source], [false, 'available'])
  assert.equal(listed.quotes[0].page, 7, 'this quote put the PDF page in the draft, so others may see it')
  assert.match(listed.quotes[0].url, /#read=[^&]+&page=7&source=pdf$/)
  assert.doesNotMatch(listed.quotes[0].url, /annotation=/)
  assert.doesNotMatch(JSON.stringify(listed), /Tone fell|FIXTURE_PRIVATE|accountId/)
  // The library's "Cited in" / "Quoted in" (Writer answers over loopback): the owner sees this project with its key and
  // their own quote; the read-only collaborator sees that it cites the paper, never the owner's quotes.
  const usesOf = async person => (await (await person.context.request.get(`${fixture.origin}/api/writing/uses?paperId=${tone.id}`)).json()).data
  const ownerUse = (await usesOf(owner)).projects.find(item => item.id === projectId)
  assert.deepEqual([ownerUse?.keys, ownerUse?.quotes], [[key], [tone.highlights.editor.toLowerCase()]], 'the owner: cited with its key, quoted with their highlight')
  assert.equal(ownerUse.url, `${base}project/${projectId}`)
  const theirUse = (await usesOf(outsider)).projects.find(item => item.id === projectId)
  assert.deepEqual([theirUse?.keys, theirUse?.quotes], [[key], []], "a collaborator never sees another account's quotes")
  step('library “Cited in / Quoted in”: the owner’s project with its key and own quote; a collaborator sees only that it cites the paper')
  const own = await (await outsider.context.request.post(base + 'project/' + projectId + '/litralib/quotes/highlights', { headers: { 'X-CSRF-Token': outsider.csrf }, data: { paperId: tone.id } })).json()
  assert.deepEqual(own.highlights.map(item => item.quote), ['OTHER_ACCOUNT_PASSAGE'], 'each account sees only its own highlights')
  assert.equal((await outsider.context.request.post(base + 'project/' + projectId + '/litralib/quotes/plan', { headers: { 'X-CSRF-Token': outsider.csrf }, data: { paperId: tone.id, annotationId: tone.highlights.editor, key } })).status(), 403, 'read-only cannot plan')
  const readOnly = await openPanel(outsider.page)
  await readOnly.locator('.litralib-quote-anchors li').first().getByText('Paper available').waitFor()
  assert.equal(await readOnly.getByRole('button', { name: /Quote a highlight|Unlink|Forget/ }).count(), 0, 'no write actions for read-only')
  await readOnly.getByLabel('Find a paper').fill('Residual'); await readOnly.getByRole('button', { name: 'Search' }).click()
  await readOnly.getByRole('button', { name: 'Check in this paper' }).first().waitFor()
  await mongo.db().collection('projects').updateOne({ _id: new ObjectId(projectId) }, { $pull: { readOnly_refs: proUser._id }, $addToSet: { collaberator_refs: proUser._id } })
  assert.equal((await outsider.context.request.post(base + 'project/' + projectId + '/litralib/quotes/plan', { headers: { 'X-CSRF-Token': outsider.csrf }, data: { paperId: tone.id, annotationId: tone.highlights.editor, key } })).status(), 404, "an editor cannot quote someone else's highlight")
  step("read-only collaborator: references without write actions, quotes without annotation state or content; nobody quotes another account's highlight")

  const phone = await writerLogin(editor, { width: 390, height: 844 })
  await phone.page.goto(base + 'project/' + projectId)
  await phone.page.getByRole('navigation', { name: 'Writer view' }).getByRole('button', { name: 'Paper', exact: true }).click()
  const phoneRegion = phone.page.getByRole('region', { name: 'Library references' })
  await phoneRegion.getByRole('heading', { name: 'References in this paper' }).waitFor()
  await phoneRegion.locator('.litralib-links li', { hasText: key }).getByRole('button', { name: 'Quote a highlight' }).click()
  await phoneRegion.locator('blockquote').first().waitFor()
  const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 1, 'no horizontal page overflow on a phone: ' + overflow)
  const small = await phoneRegion.locator('button:visible, .litralib-check:visible').evaluateAll(nodes => nodes.filter(node => node.getBoundingClientRect().height < 44).map(node => node.textContent.slice(0, 30)))
  assert.deepEqual(small, [], 'touch targets are at least 44px on a phone')
  await phone.page.screenshot({ path: path.join(runtime, 'quotes-phone.png') })
  step('phone layout with the highlight picker open: no overflow, 44px targets (quotes-phone.png)')
  console.log('\nQUOTES NATIVE PASSED')
} finally {
  try { if (projectId && owner) await owner.context.request.delete(base + 'project/' + projectId, { headers: { 'X-CSRF-Token': owner.csrf } }) }
  finally {
    if (projectId) for (const name of ['litralibReferenceLinks', 'litralibQuoteAnchors']) await mongo.db().collection(name).deleteMany({ project: projectId }).catch(() => {})
    await mongo.close(); await browser.close()
  }
}
