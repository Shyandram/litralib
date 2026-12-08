// The Argument panel on the actual native18320 fixture + disposable library18319 (synthetic data only): a project
// started from a research map says how many of the map's points are written, shows what the section under the cursor
// argues, lists the map's storyline with where each point is written, links a new point to the section the cursor is
// in, and flags a point the map changed. A collaborator sees no map text. Nothing here asks a model.
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/', updater = 'http://127.0.0.1:18323'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const [resnet, tone] = fixture.papers, made = []
const MOTIVATION = crypto.randomUUID(), CHALLENGE = crypto.randomUUID(), CLAIM = crypto.randomUUID(), PASSAGE = crypto.randomUUID()
const EXPERIMENT = crypto.randomUUID()
let owner, mapId

async function writerLogin(person, viewport = { width: 1440, height: 1000 }) {
  const context = await browser.newContext({ viewport })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
const projectFrom = url => /\/writer\/project\/([a-f0-9]{24})/.exec(url)?.[1]
const readDoc = async (projectId, docId) => (await (await fetch(`${updater}/project/${projectId}/doc/${docId}?fromVersion=-1`)).json()).lines.join('\n')
// The paper's main document and every doc by path.
async function files(projectId) {
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) }), docs = {}
  const walk = (folder, prefix) => { for (const doc of folder.docs ?? []) docs[prefix + doc.name] = String(doc._id); for (const child of folder.folders ?? []) walk(child, prefix + child.name + '/') }
  walk(project.rootFolder[0], '')
  return { docs, main: await readDoc(projectId, String(project.rootDoc_id)) }
}
async function until(check, label, ms = 15000) { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 150))) if (await check()) return; throw Error('Timed out: ' + label) }
async function openPanel(page, projectId) {
  await page.goto(base + 'project/' + projectId); await page.locator('.cm-content[contenteditable]').first().waitFor()
  const region = page.getByRole('region', { name: 'Argument' })
  await page.waitForTimeout(500)
  if (!(await region.isVisible())) await page.getByRole('tab', { name: 'Argument', exact: true }).click()
  await region.getByRole('heading', { name: 'Sections linked to research maps' }).waitFor()
  return region
}
// The Writing page for this map: name the project, choose the start and the box, create, and land in Writer.
async function create(page, name, { outline = true, kit = '' , stays} = {}) {
  await page.goto(`${fixture.origin}/writing.html?map=${mapId}`)
  await page.getByRole('heading', { name: 'Write from the research map “Argument fixture”' }).waitFor()
  const box = page.getByRole('checkbox', { name: "Start with this map's sections" })
  await box.waitFor()
  assert.equal(await box.isChecked(), true, 'ticked by default')
  if (kit) await page.locator('#writing-start').selectOption(await page.locator('#writing-start option', { hasText: kit }).getAttribute('value'))
  if (!outline) await box.uncheck()
  await page.getByLabel('Project name').fill(name)
  await page.getByRole('button', { name: 'Create for this map' }).click()
  // When something was left out, the page stays and says so; that is a failure here, with its reason.
  const stayed = page.locator('#writing-first:not([hidden])').filter({ hasText: 'Open the project' })
  const outcome = await Promise.race([page.waitForURL(url => Boolean(projectFrom(String(url))), { timeout: 150000 }).then(() => 'opened'), stayed.waitFor({ timeout: 150000 }).then(() => 'stayed', () => 'opened')])
  if (outcome === 'stayed') {
    const said = await page.locator('#writing-status').innerText()
    if (!stays) assert.fail('the page reported trouble: ' + said)
    assert.match(said, stays)
    await stayed.click(); await page.waitForURL(url => Boolean(projectFrom(String(url))), { timeout: 60000 })
  } else assert.equal(stays, undefined, 'the page was expected to stay and say: ' + stays)
  const projectId = projectFrom(page.url()); made.push(projectId)
  assert.equal(new URL(page.url()).searchParams.get('litralib-map'), mapId, 'opens with the map in the Maps panel')
  return projectId
}
const markers = text => text.match(/^% litralib:map [a-z2-7]{8}$/gm) ?? []
const section = (text, title) => { const at = text.indexOf(`\\section{${title}}`); assert.ok(at >= 0, 'no section ' + title + ':\n' + text); const next = text.indexOf('\\section', at + 9); return text.slice(at, next < 0 ? text.length : next) }

// Put the cursor at the end of the line holding `text` in the open editor.
async function cursorAt(page, text) {
  const line = page.locator('.cm-line', { hasText: text }).first()
  await line.scrollIntoViewIfNeeded(); await line.click(); await page.keyboard.press('End')
}

try {
  await mongo.connect()
  // The map's owner can use the Agent (Draft from these points); the collaborator is a plain Editor, who cannot.
  const editor = fixture.people.find(person => person.role === 'editor-pro'), pro = fixture.people.find(person => person.role === 'editor')
  owner = await writerLogin(editor)
  const page = owner.page, requests = [], errors = []
  page.on('request', request => requests.push(request.method() + ' ' + new URL(request.url()).pathname))
  page.on('pageerror', error => errors.push(error.message))
  const offered = (await (await owner.context.request.get(`${fixture.origin}/api/research/evidence?ids=${tone.id}`)).json()).data.papers[0]
  const field = Object.keys(offered.fields).find(key => offered.fields[key]?.length && offered.versions[key])
  assert.ok(field, 'the fixture offers a passage')
  const created = await owner.context.request.post(fixture.origin + '/api/research/workspaces', { headers: { Origin: fixture.origin }, data: {
    question: 'Argument fixture', paperIds: [tone.id, resnet.id], subquestions: [], answer: '', nextSteps: '',
    findings: [{ id: PASSAGE, subquestionId: '', position: 'supports', note: 'PRIVATE_NOTE_NOT_FOR_THE_DRAFT', evidence: { paperId: tone.id, field, index: 0, version: offered.versions[field], ...(offered.fieldSources?.[field]?.[0] ? { source: offered.fieldSources[field][0] } : {}) } }],
    canvas: { version: 1, includeLegacy: false, edges: [{ id: crypto.randomUUID(), source: PASSAGE, target: CHALLENGE, relation: 'shows' }], nodes: [
      { id: MOTIVATION, type: 'motivation', label: 'Night photos are everywhere', details: 'Phones shoot in the dark.', position: { x: 0, y: 0 } },
      { id: CHALLENGE, type: 'challenge', label: '<img src=x onerror=1> Tone is unknown', details: 'No metadata survives.', position: { x: 0, y: 200 } },
      { id: CLAIM, type: 'claim', label: 'Estimating tone first helps', details: 'accuracy +1.2 points.', position: { x: 0, y: 400 } },
    ] },
  } })
  assert.equal(created.status(), 201, await created.text())
  mapId = (await created.json()).data.id
  const editMap = async change => {
    const current = (await (await owner.context.request.get(`${fixture.origin}/api/research/workspaces/${mapId}`)).json()).data
    change(current)
    assert.equal((await owner.context.request.patch(`${fixture.origin}/api/research/workspaces/${mapId}`, { headers: { Origin: fixture.origin }, data: current })).status(), 200)
  }

  const projectId = await create(page, 'Argument fixture A')
  let region = await openPanel(page, projectId)
  const coverage = region.locator('.litralib-coverage'), here = region.getByRole('group', { name: 'This section' })
  await until(async () => (await coverage.innerText().catch(() => '')) === '4 of 4 points written', 'coverage says 4 of 4: ' + await coverage.innerText().catch(() => '(none)'))
  assert.equal(await region.getByRole('group', { name: 'Needs a look' }).count(), 0)
  step('a project started from the map: “4 of 4 points written”, nothing needs a look')

  await cursorAt(page, '\\section{Introduction}')
  await until(async () => (await here.locator('.litralib-points li').count()) === 3, 'three points under Introduction')
  assert.equal((await here.locator('.litralib-here-title').innerText()).trim(), 'Introduction')
  assert.deepEqual(await here.locator('.litralib-points li .litralib-point-type').allTextContents(), ['Motivation', 'Challenge', 'Claim'])
  assert.deepEqual(await here.locator('.litralib-points li > strong').allInnerTexts(), ['Night photos are everywhere', '<img src=x onerror=1> Tone is unknown', 'Estimating tone first helps'])
  assert.equal(await here.locator('.litralib-points li').filter({ hasText: 'Up to date' }).count(), 3)
  assert.match(await here.innerText(), /Phones shoot in the dark\.[\s\S]*No metadata survives\.[\s\S]*accuracy \+1\.2 points\./, 'each point shows what the map says')
  assert.equal(await region.locator('img').count(), 0, 'a label is text, never markup')
  step('cursor in Introduction: its three points with type, label, the map’s text and state; a hostile label stays text')

  await cursorAt(page, '\\section{Related work}')
  await until(async () => (await here.locator('.litralib-here-title').innerText()).trim() === 'Related work', 'the panel follows the cursor')
  await until(async () => (await here.locator('.litralib-points li').count()) === 1, 'one point under Related work')
  assert.match(await here.locator('.litralib-points li').innerText(), /From: Fixture Tone Mapping for Night Scenes/)
  assert.doesNotMatch((await files(projectId)).main, /PRIVATE_NOTE/, 'the owner sees their own note in the panel; it is never in the draft')
  await cursorAt(page, '\\section{Approach}')
  await here.getByText('No map point is linked under this heading yet.').waitFor()
  await cursorAt(page, '\\documentclass')
  await here.getByText('Put the cursor under a section heading in a .tex file to see what it argues.').waitFor()
  step('the panel follows the cursor: Related work shows its passage by paper; Approach has none; above the first heading it says what to do')

  const story = region.locator('details.litralib-storyline')
  await story.locator('summary').click()
  assert.deepEqual(await story.getByRole('group').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))), ['Introduction', 'Related work', 'Approach', 'Experiments', 'Conclusion'])
  assert.equal(await story.locator(`li[data-point="${CLAIM}"]`).getByRole('button', { name: 'Written in Introduction' }).count(), 1)
  await story.locator(`li[data-point="${PASSAGE}"]`).getByRole('button', { name: 'Written in Related work' }).click()
  await until(async () => (await here.locator('.litralib-here-title').innerText().catch(() => '')).trim() === 'Related work', '“Written in” moves the cursor to that section')
  step('Storyline: the five sections, each point with where it is written; “Written in Related work” goes there')

  await editMap(map => { map.canvas.nodes.push({ id: EXPERIMENT, type: 'experiment', label: 'Compare day and night', details: 'Two test sets.', position: { x: 300, y: 0 } }) })
  region = await openPanel(page, projectId)
  await until(async () => (await region.locator('.litralib-coverage').innerText().catch(() => '')) === '4 of 5 points written', 'a new map point is not written yet')
  await region.locator('details.litralib-storyline summary').click()
  const fresh = region.locator(`li[data-point="${EXPERIMENT}"]`)
  await fresh.getByText('Not written yet').waitFor()
  const before = await files(projectId)
  await cursorAt(page, '\\section{Experiments}')
  await until(async () => (await region.getByRole('group', { name: 'This section' }).locator('.litralib-here-title').innerText().catch(() => '')).trim() === 'Experiments', 'cursor in Experiments')
  await fresh.getByRole('button', { name: 'Link to this section' }).click()
  await until(async () => (await region.locator('.litralib-coverage').innerText()) === '5 of 5 points written', 'the point is written after linking')
  await fresh.getByRole('button', { name: 'Written in Experiments' }).waitFor()
  const after = await files(projectId)
  assert.equal(markers(after.main).length, 5, after.main)
  assert.match(after.main, /\\section\{Experiments\}\n% litralib:map [a-z2-7]{8}\n/, 'the marker goes on the line after the heading:\n' + after.main)
  assert.equal(after.main.replace(/\\section\{Experiments\}\n% litralib:map [a-z2-7]{8}\n(% [^\n]*\n)?/, '\\section{Experiments}\n'), before.main, 'nothing else in the draft changed')
  await until(async () => (await region.getByRole('group', { name: 'This section' }).locator('.litralib-points li').filter({ hasText: 'Compare day and night' }).count()) === 1, 'This section shows the new point')
  step('a point added to the map is “Not written yet”; “Link to this section” puts one marker under Experiments and coverage becomes 5 of 5')

  await editMap(map => { map.canvas.nodes.find(node => node.id === CLAIM).label = 'Estimating tone first helps a little' })
  region = await openPanel(page, projectId)
  await until(async () => (await region.locator('.litralib-coverage').innerText().catch(() => '')) === '5 of 5 points written; 1 needs a look', 'the edited claim needs a look')
  const look = region.getByRole('group', { name: 'Needs a look' })
  assert.match(await look.locator('li').innerText(), /Introduction[\s\S]*Map changed/)
  await cursorAt(page, '\\section{Approach}')
  await look.getByRole('button', { name: 'Show section' }).click()
  await until(async () => (await region.getByRole('group', { name: 'This section' }).locator('.litralib-here-title').innerText().catch(() => '')).trim() === 'Introduction', '“Show section” goes to the section')
  assert.equal((await files(projectId)).main, after.main, 'a map edit never rewrites the manuscript')
  step('editing the Claim in the map: “1 needs a look”, listed with its section; the draft is untouched')

  await page.route('**/litralib/maps/map', route => route.abort())
  region = await openPanel(page, projectId)
  await region.getByText('This research map could not be read. It may have been deleted, or the library is not reachable.').waitFor()
  assert.equal(await region.locator('.litralib-argument').count(), 0)
  assert.equal(await region.locator('.litralib-map-links li').count(), 5, 'the links stay listed')
  await page.unroute('**/litralib/maps/map')
  errors.length = 0
  step('when the map cannot be read, the panel says so and keeps the list of links')

  const outsider = await writerLogin(pro)
  const proUser = await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': pro.accountId }, { projection: { _id: 1 } })
  await mongo.db().collection('projects').updateOne({ _id: new ObjectId(projectId) }, { $addToSet: { collaberator_refs: proUser._id } })
  assert.equal((await outsider.context.request.post(base + 'project/' + projectId + '/litralib/maps/map', { headers: { 'X-CSRF-Token': outsider.csrf }, data: { mapId } })).status(), 404, "nobody reads another account's map")
  const theirs = await openPanel(outsider.page, projectId)
  await theirs.locator('.litralib-map-links li').first().getByText('Research link').waitFor()
  assert.equal(await theirs.locator('.litralib-argument').count(), 0, 'a collaborator gets no argument view of the owner’s map')
  assert.doesNotMatch(await theirs.innerText(), /Night photos|Tone is unknown|accuracy|Compare day and night|points written|PRIVATE_NOTE|Fixture Tone/)
  step('a collaborator sees research links only: no coverage, no storyline, none of the map’s text')

  const phone = await writerLogin(editor, { width: 360, height: 780 })
  await phone.page.goto(base + 'project/' + projectId)
  await phone.page.getByRole('navigation', { name: 'Writer view' }).getByRole('button', { name: 'Paper', exact: true }).click()
  await phone.page.getByRole('tab', { name: 'Argument', exact: true }).click()
  const phoneRegion = phone.page.getByRole('region', { name: 'Argument' })
  await phoneRegion.locator('.litralib-coverage').waitFor()
  await phoneRegion.locator('details.litralib-storyline summary').click()
  await phoneRegion.scrollIntoViewIfNeeded()
  const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 1, 'no horizontal page overflow on a phone: ' + overflow)
  const small = await phoneRegion.locator('.litralib-argument button:visible, .litralib-argument select:visible, .litralib-argument summary:visible').evaluateAll(nodes => nodes.filter(node => node.getBoundingClientRect().height < 44).map(node => node.textContent.slice(0, 30)))
  assert.deepEqual(small, [], 'touch targets are at least 44px on a phone')
  await phone.page.screenshot({ path: path.join(runtime, 'argument-phone.png') })
  await page.screenshot({ path: path.join(runtime, 'argument-desktop.png') })
  step('phone (360px) with the storyline open: no overflow, 44px targets (argument-phone.png)')

  assert.deepEqual(requests.filter(entry => /\/(pi|agent|analysis|runs|ask|chat|insights)\b/.test(entry) && !entry.startsWith('GET ')), [], 'the panel sends nothing to a model')

  // Draft from these points (the only step here that asks the Agent, and only after Send).
  // The map read failed above (that panel stays as it was); open the paper again so the map is read afresh.
  region = await openPanel(page, projectId)
  const here2 = region.getByRole('group', { name: 'This section' })
  await region.locator('.litralib-coverage').waitFor()
  await cursorAt(page, '\\section{Approach}')
  await here2.getByText('No map point is linked under this heading yet.').waitFor()
  assert.equal(await here2.getByRole('button', { name: 'Draft from these points' }).count(), 0, 'no button under a section without points')
  await cursorAt(page, '\\section{Introduction}')
  await until(async () => (await here2.locator('.litralib-here-title').innerText()).trim() === 'Introduction', 'back in Introduction')
  const sentBefore = requests.filter(entry => entry.startsWith('POST ') && entry.endsWith('/litralib/agent/start')).length
  await here2.getByRole('button', { name: 'Draft from these points' }).click()
  const composer = page.getByLabel('Ask the agent', { exact: true })
  await composer.waitFor()
  assert.equal(await composer.inputValue(), 'Draft this section from its points. Keep what is already written and cite only keys that exist.')
  assert.equal(await page.getByRole('tab', { name: 'Agent', exact: true }).getAttribute('aria-selected'), 'true', 'the Agent is shown')
  assert.match((await page.locator('.lt-agent-focus').first().innerText()).trim(), /^Selection · main\.tex, lines? \d+/, 'the section is the passage')
  await page.waitForTimeout(600)
  assert.equal(requests.filter(entry => entry.startsWith('POST ') && entry.endsWith('/litralib/agent/start')).length, sentBefore, 'nothing is sent until Send')
  await page.screenshot({ path: path.join(runtime, 'argument-draft.png') })
  step('“Draft from these points” shows only under a section with points; it fills the Agent and sends nothing (argument-draft.png)')

  const notesOf = async (where, request) => {
    const answer = where.locator('.lt-agent-turn', { hasText: request }).locator('.lt-agent-answer', { hasText: 'Notes:' })
    await answer.waitFor({ timeout: 60000 }).catch(async error => { console.log('Agent panel:\n' + await where.locator('.lt-agent').innerText().catch(() => '(none)')); throw error })
    return (await answer.innerText()).replace(/[ \t]+/g, ' ')
  }
  await composer.press('Enter')
  assert.match(await notesOf(page, 'Draft this section from its points.'), /Notes: [^\n]*\.litralib\/points\.md/, 'the owner’s request carries their points')
  step('after Send the request carries .litralib/points.md')

  await outsider.page.getByRole('tab', { name: 'Argument', exact: true }).click()
  await cursorAt(outsider.page, '\\section{Introduction}')
  await outsider.page.waitForTimeout(900)
  assert.equal(await outsider.page.getByRole('button', { name: 'Draft from these points' }).count(), 0, 'a collaborator gets no Draft button')
  step('a collaborator (who cannot use the Agent) has no Draft button')

  // Quote here: a passage the owner kept on the map from their own highlight goes in at the cursor with its citation.
  const own = (await (await owner.context.request.get(`${fixture.origin}/api/research/evidence?ids=${tone.id}`)).json()).data.papers[0]
  assert.ok(own.fields.highlights?.length && own.fieldSources?.highlights?.[0]?.annotationId, 'the owner has a highlight on the paper')
  await editMap(map => { map.findings.push({ id: crypto.randomUUID(), subquestionId: '', position: 'supports', note: '', evidence: { paperId: tone.id, field: 'highlights', index: 0, version: own.versions.highlights, source: own.fieldSources.highlights[0] } }) })
  const quoting = await create(page, 'Argument fixture Q')
  region = await openPanel(page, quoting)
  await cursorAt(page, '\\section{Related work}')
  const quoteHere = region.getByRole('button', { name: 'Quote here' }).first()
  await quoteHere.waitFor()
  await quoteHere.click()
  await until(async () => /^Quoted page 2 of .+ with \\cite\{[^}]+\}\./.test(await region.getByRole('status').first().textContent()), 'quoted here')
  const quoted = (await files(quoting)).main
  const at = quoted.search(/``OTHER\\_ACCOUNT\\_PASSAGE''~\\cite\{[^}]+\}\n% litralib:quote [a-z2-7]{8}/)
  assert.ok(at > quoted.indexOf('\\section{Related work}') && quoted.indexOf('\\section{Related work}') >= 0, 'the quote and its \\cite go under Related work:\n' + quoted)
  assert.doesNotMatch(quoted, /OTHER_ACCOUNT_NOTE/, 'no note unless asked')
  step('Quote here: the passage kept from the owner’s highlight is quoted under Related work with its \\cite and a quote marker')

  // Link the storyline in an existing paper with several headings in one file: each marker lands under its own heading
  // (later headings move down as markers go in above them) and the prose is untouched.
  const existing = await create(page, 'Argument fixture L', { outline: false })
  const meta = await mongo.db().collection('projects').findOne({ _id: new ObjectId(existing) }, { projection: { owner_ref: 1, rootDoc_id: 1 } })
  const prose = '\\documentclass{article}\n\\begin{document}\n\\section{Introduction}\nWhy it matters.\n\\section{Related Work}\\label{sec:related}\nOthers tried.\n\\section{Method}\nWhat we do.\n\\section{Experiments}\nWhat we saw.\n\\section{Conclusion}\nSo.\n\\end{document}\n'
  assert.ok([200, 204].includes((await fetch(`${updater}/project/${existing}/doc/${meta.rootDoc_id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines: prose.split('\n'), source: 'fixture', user_id: String(meta.owner_ref), undoing: false }) })).status))
  region = await openPanel(page, existing)
  await region.getByRole('button', { name: 'Link a section to a map' }).click()
  await region.getByLabel('Research map', { exact: true }).selectOption({ label: 'Argument fixture' })
  const whole = region.getByRole('group', { name: 'Link the whole storyline' })
  const offer = await whole.locator('p').first().innerText()
  const count = Number(/^Link (\d+) points? of the storyline/.exec(offer)?.[1])
  assert.ok(count >= 4 && /Introduction \(3\)/.test(offer) && /Related Work \(\d\)/.test(offer), 'offers the map across several headings: ' + offer)
  await whole.getByRole('button', { name: 'Link the storyline' }).click()
  await until(async () => new RegExp(`^Linked ${count} points of the storyline`).test(await region.getByRole('status').first().textContent()), 'storyline linked across headings', 30000)
  const linked = await readDoc(existing, String(meta.rootDoc_id))
  assert.equal(markers(linked).length, count)
  assert.equal(linked.replace(/^% litralib:map [a-z2-7]{8}\n/gm, ''), prose, 'only marker lines were added:\n' + linked)
  const lines = linked.split('\n')
  lines.forEach((line, index) => { if (/^% litralib:map /.test(line)) { let up = index - 1; while (/^% litralib:map /.test(lines[up])) up--; assert.match(lines[up], /^\\section\{/, 'each marker sits right under a heading:\n' + linked) } })
  assert.equal(markers(section(linked, 'Introduction')).length, 3)
  assert.ok(markers(section(linked, 'Related Work')).length >= 1)
  step(`Link the storyline in an existing paper: ${count} markers, each under its own heading in one file (Introduction 3, Related Work too); prose untouched`)

  assert.deepEqual(errors, [])
  console.log('\nARGUMENT NATIVE PASSED')
} finally {
  try { for (const projectId of made) if (owner) await owner.context.request.delete(base + 'project/' + projectId, { headers: { 'X-CSRF-Token': owner.csrf } }) }
  finally {
    for (const projectId of made) await mongo.db().collection('litralibMapLinks').deleteMany({ project: projectId }).catch(() => {})
    await mongo.close(); await browser.close()
  }
}
