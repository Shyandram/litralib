// Writer Agent release 2 on the actual native18320 fixture + disposable library18319 (canned agent runner, no model):
// the manuscript outline, the last compile's errors (with the "+ N compile errors" chip) and the cited library paper
// reach the agent as read-only .litralib notes; a change to a note never reaches the project; .bib fixes apply, while
// an added entry or a changed library-linked entry is left alone with its reason; the Admin's "read the cited papers"
// and "fix .bib entries" settings take effect. Synthetic project only; the settings are put back afterwards.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/', updater = 'http://127.0.0.1:18323'
const resnet = fixture.papers.find(paper => /Residual/.test(paper.title))
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
let projectId

const readDoc = async docId => (await (await fetch(`${updater}/project/${projectId}/doc/${docId}?fromVersion=-1`)).json()).lines.join('\n')
async function setDoc(docId, text, userId) { assert.ok([200, 204].includes((await fetch(`${updater}/project/${projectId}/doc/${docId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines: text.split('\n'), source: 'agent-context-fixture', user_id: userId, undoing: false }) })).status)) }

const admin = fixture.people.find(person => person.role === 'admin'), pro = fixture.people.find(person => person.role === 'editor-pro')
const library = await browser.newContext()
assert.equal((await library.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: admin.username, password: admin.password } })).status(), 200)
const settings = async change => {
  const response = await library.request.patch(fixture.origin + '/api/admin/writer-agent', { headers: { Origin: fixture.origin }, data: change })
  assert.equal(response.status(), 200, await response.text())
  return (await response.json()).data.settings
}
let context
try {
  await mongo.connect()
  await settings({ editBib: true, readPapers: true })
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: pro.username, password: pro.password } })).status(), 200)
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(30000)
  const audit = auditMount(page, base)
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Agent context fixture' } })).json()).project_id
  assert.match(projectId, /^[0-9a-f]{24}$/)
  // The ResNet paper from the library: references.bib with its entry, linked to the library.
  assert.equal((await context.request.post(`${fixture.origin}/api/writing/projects/${projectId}/papers`, { headers: { Origin: fixture.origin }, data: { paperId: resnet.id } })).status(), 200)
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) }, { projection: { owner_ref: 1, rootDoc_id: 1, rootFolder: 1 } })
  const mainId = String(project.rootDoc_id), bibId = String(project.rootFolder[0].docs.find(doc => doc.name === 'references.bib')._id), ownerId = String(project.owner_ref)
  const key = (await mongo.db().collection('litralibReferenceLinks').findOne({ project: projectId, paperId: resnet.id }))?.key
  assert.ok(key, 'the paper is linked')
  const linkedBib = await readDoc(bibId)
  await setDoc(bibId, linkedBib.replace(/\s*$/, '\n\n@misc{unlinked2020,\n  title = {An Unlinked Paper},\n  year = {2020}\n}\n'), ownerId)
  await setDoc(mainId, `\\documentclass{article}\n\\begin{document}\n\\section{Introduction}\nResidual networks \\cite{${key}} train very deep models.\n\\undefinedmacro\n\\bibliographystyle{plain}\n\\bibliography{references}\n\\end{document}\n`, ownerId)
  step(`synthetic project: main.tex cites ${key} (linked) next to a deliberate error; references.bib also holds unlinked2020`)

  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  const chip = page.locator('.lt-agent-compile')
  await chip.waitFor({ timeout: 90000 })
  const chipErrors = Number((await chip.innerText()).match(/^\+ (\d+) compile errors?$/)?.[1])
  assert.ok(chipErrors >= 1, await chip.innerText())
  step(`the last compile's errors show as "${(await chip.innerText()).trim()}" above the Agent input`)

  await page.locator('.cm-line', { hasText: 'Residual networks' }).first().click({ position: { x: 3, y: 6 } })
  await page.keyboard.press('Home'); await page.keyboard.press('Shift+End')
  await page.waitForFunction(() => /^Selection · main\.tex/.test(document.querySelector('.lt-agent-focus')?.innerText.trim() ?? ''))
  const ask = async request => {
    const input = page.getByLabel('Ask the agent', { exact: true })
    await input.fill(request); await input.press('Enter')
    const turn = page.locator('.lt-agent-turn', { hasText: request })
    const answer = turn.locator('.lt-agent-answer', { hasText: 'Notes:' })
    await answer.waitFor({ timeout: 60000 }).catch(async error => { console.log('Agent panel:\n' + await page.locator('.lt-agent').innerText().catch(() => '(none)')); throw error })
    await page.getByText('Working on it…').waitFor({ state: 'hidden' })
    await page.waitForFunction(text => [...document.querySelectorAll('.lt-agent-turn')].some(item => item.innerText.includes(text) && !/Saving|Waiting/.test(item.querySelector('.lt-agent-files')?.innerText ?? '')), request)
    return { turn, text: (await answer.innerText()).replace(/[ \t]+/g, ' ') }
  }

  const first = await ask('Tighten this sentence')
  const slug = key.replace(/[^A-Za-z0-9_-]/g, '-')
  // A library that takes the History note (Release 4) also gets .litralib/history.md.
  const history = (fixture.agentFeatures ?? []).includes('history-notes') ? '\\.litralib/history\\.md, ' : ''
  assert.match(first.text, new RegExp(`Notes: \\.litralib/compile\\.md, ${history}\\.litralib/outline\\.md, \\.litralib/papers/${slug}\\.md\n`))
  assert.match(first.text, new RegExp(`Papers: ${key}\\b`))
  assert.match(first.text, new RegExp(`Compile errors: ${chipErrors}\\b`))
  assert.match(first.text, /Outline: Introduction/)
  assert.match(first.text, /Bib edit: on/)
  step('the outline, the compile errors and the cited library paper reach the agent as read-only notes')

  await ask('Rewrite the litralib outline')
  const names = async () => (await (await context.request.get(base + `project/${projectId}/litralib/sources`)).json()).documents.map(doc => doc.path)
  assert.ok(!(await names()).some(name => name.startsWith('.litralib')), 'no .litralib file in the project')
  step('a change to a .litralib note never reaches the project')

  const before = await readDoc(bibId)
  const added = await ask('Please add bib entry')
  await added.turn.getByText('The Agent may not add references; add the paper from Sources.').waitFor()
  const linked = await ask('Please edit linked bib entry')
  await linked.turn.getByText('A library-linked entry changed; update it from Sources.').waitFor()
  assert.equal(await readDoc(bibId), before, 'neither reached references.bib')
  step('an added entry and a changed library-linked entry are left alone, each with its reason')

  const fixed = await ask('Please fix bib entry')
  const changed = await readDoc(bibId)
  assert.match(changed, /\{unlinked2020,\n {2}note = \{fixture agent\},/)
  assert.ok(!new RegExp(`\\{${key},\\n  note`).test(changed), 'the linked entry is unchanged')
  await fixed.turn.getByRole('button', { name: "Undo the agent's changes" }).click()
  for (const end = Date.now() + 20000; Date.now() < end && (await readDoc(bibId)) !== before;) await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(await readDoc(bibId), before)
  step('a fix to an unlinked entry applies, and Undo reverses it')

  await settings({ readPapers: false })
  const unread = await ask('Tighten it once more')
  assert.match(unread.text, /Papers: none/)
  await settings({ editBib: false })
  const locked = await ask('Please fix bib entry again')
  assert.match(locked.text, /Bib edit: off/)
  assert.equal(await readDoc(bibId), before)
  step('with "read the cited papers" off no paper goes; with ".bib fixing" off no .bib change applies')

  assert.deepEqual(errors, [])
  audit.assertScoped()
  console.log('\nAGENT CONTEXT NATIVE PASSED')
} finally {
  await settings({ editBib: true, readPapers: true }).catch(error => console.log('could not restore the Writer Agent settings: ' + error.message))
  await context?.close().catch(() => {})
  await library.close().catch(() => {}); await mongo.close().catch(() => {}); await browser.close()
}
