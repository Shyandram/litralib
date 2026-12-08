// "Start with this map's sections" on the actual native18320 fixture + disposable library18319 (synthetic data only):
// a research map with a Motivation, a Challenge with a connected passage, a Claim and two papers becomes a new Writer
// project whose main document has the five storyline headings with one linked note per point, whose bibliography has
// the map's papers, and whose links are current in the Maps panel and listed by the library's "Used in Writer".
// Editing a point in the map turns its link outdated. Unticked, the start is as before. A venue kit keeps its text.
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
  await page.getByRole('heading', { name: 'Write from the research map “Storyline fixture”' }).waitFor()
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

try {
  await mongo.connect()
  const editor = fixture.people.find(person => person.role === 'editor')
  owner = await writerLogin(editor)
  const page = owner.page

  // A passage the account may keep from the Tone paper: whichever kind the fixture offers.
  const offered = (await (await owner.context.request.get(`${fixture.origin}/api/research/evidence?ids=${tone.id}`)).json()).data.papers[0]
  const field = Object.keys(offered.fields).find(key => offered.fields[key]?.length && offered.versions[key])
  assert.ok(field, 'the fixture offers a passage: ' + JSON.stringify(Object.keys(offered.fields)))
  const created = await owner.context.request.post(fixture.origin + '/api/research/workspaces', { headers: { Origin: fixture.origin }, data: {
    question: 'Storyline fixture', paperIds: [tone.id, resnet.id], subquestions: [], answer: '', nextSteps: '',
    findings: [{ id: PASSAGE, subquestionId: '', position: 'supports', note: 'PRIVATE_NOTE_NOT_FOR_THE_DRAFT', evidence: { paperId: tone.id, field, index: 0, version: offered.versions[field], ...(offered.fieldSources?.[field]?.[0] ? { source: offered.fieldSources[field][0] } : {}) } }],
    canvas: { version: 1, includeLegacy: false, edges: [{ id: crypto.randomUUID(), source: PASSAGE, target: CHALLENGE, relation: 'shows' }], nodes: [
      { id: MOTIVATION, type: 'motivation', label: 'Night photos are everywhere', details: 'Phones shoot in the dark.', position: { x: 0, y: 0 } },
      { id: CHALLENGE, type: 'challenge', label: 'Tone is unknown } \\input{/etc/passwd}', details: 'No metadata survives.', position: { x: 0, y: 200 } },
      { id: CLAIM, type: 'claim', label: 'Estimating tone first helps', details: 'accuracy +1.2 points.', position: { x: 0, y: 400 } },
    ] },
  } })
  assert.equal(created.status(), 201, await created.text())
  mapId = (await created.json()).data.id
  step(`synthetic map: Motivation, Challenge with a connected passage (${field}), Claim, two papers`)

  const projectId = await create(page, 'Storyline fixture A')
  await page.locator('.cm-content[contenteditable]').first().waitFor()
  const first = await files(projectId)
  const order = ['Introduction', 'Related work', 'Approach', 'Experiments', 'Conclusion'].map(title => first.main.indexOf(`\\section{${title}}`))
  assert.ok(order.every(at => at >= 0) && order.join() === [...order].sort((a, b) => a - b).join(), 'five sections in order:\n' + first.main)
  assert.equal(markers(first.main).length, 4, first.main)
  const intro = section(first.main, 'Introduction'), related = section(first.main, 'Related work')
  assert.deepEqual(intro.match(/^% (Motivation|Challenge|Claim): .*$/gm), ['% Motivation: Night photos are everywhere', '% Challenge: Tone is unknown } \\input{/etc/passwd}', '% Claim: Estimating tone first helps'], intro)
  assert.match(related, /^% litralib:map [a-z2-7]{8}\n% Passage: Fixture Tone Mapping for Night Scenes$/m, 'a passage is named by its paper, never quoted')
  assert.doesNotMatch(first.main, /PRIVATE_NOTE|^[^%\n]*passwd/m, 'no private note; a hostile label stays inside a comment')
  assert.match(first.main, /\\bibliography\{references\}[\s\S]*\\end\{document\}\s*$/)
  assert.ok(first.main.indexOf('\\section{Conclusion}') < first.main.indexOf('\\bibliography{references}'))
  const bib = await readDoc(projectId, first.docs['references.bib'])
  assert.ok(bib.includes(tone.title) && bib.includes(resnet.title), bib)
  step('ticked (the default): main.tex has the five headings, four linked notes (three under Introduction, the passage under Related work by paper title), and references.bib has both papers')

  let region = await openPanel(page, projectId)
  const links = region.locator('.litralib-map-links li')
  await until(async () => (await links.count()) === 4, 'four links listed')
  await until(async () => (await links.filter({ hasText: 'Up to date' }).count()) === 4, 'all current')
  const used = (await (await owner.context.request.get(`${fixture.origin}/api/research/workspaces/${mapId}/writer-sections`)).json()).data.sections
  assert.deepEqual(used.map(item => [item.projectName, item.heading, item.targetId]).sort(), [[MOTIVATION, 'Introduction'], [CHALLENGE, 'Introduction'], [CLAIM, 'Introduction'], [PASSAGE, 'Related work']].map(([id, heading]) => ['Storyline fixture A', heading, id]).sort())
  step('Maps panel: one link per point, all up to date; the map’s “Used in Writer” lists the four sections')

  const current = (await (await owner.context.request.get(`${fixture.origin}/api/research/workspaces/${mapId}`)).json()).data
  current.canvas.nodes.find(node => node.id === CLAIM).label = 'Estimating tone first helps a little'
  assert.equal((await owner.context.request.patch(`${fixture.origin}/api/research/workspaces/${mapId}`, { headers: { Origin: fixture.origin }, data: current })).status(), 200)
  region = await openPanel(page, projectId)
  await until(async () => (await region.locator('.litralib-map-links li').filter({ hasText: 'Map changed' }).count()) === 1, 'the edited claim is outdated')
  assert.equal(await region.locator('.litralib-map-links li').filter({ hasText: 'Up to date' }).count(), 3)
  assert.equal((await files(projectId)).main, first.main, 'a map edit never rewrites the manuscript')
  step('editing the Claim in the map turns only its link outdated; the draft is untouched')

  const plain = await files(await create(page, 'Storyline fixture B', { outline: false }))
  assert.equal(markers(plain.main).length, 0)
  assert.doesNotMatch(plain.main, /Related work|\\bibliography/)
  assert.equal('references.bib' in plain.docs, false, 'no papers are added without the choice')
  assert.equal(await mongo.db().collection('litralibMapLinks').countDocuments({ project: made.at(-1) }), 0)
  step('unticked: Writer’s usual starting document, no links, no bibliography')

  const kit = await files(await create(page, 'Storyline fixture C', { kit: 'IEEE conference paper (IEEEtran)', stays: /2 papers in references\.bib\. The main file does not load references\.bib yet; add \\bibliography\{references\}/ }))
  assert.match(kit.main, /\\documentclass\[[^\]]*\]\{IEEEtran\}/, 'the kit’s text is kept')
  assert.equal(markers(kit.main).length, 4, kit.main)
  assert.equal(markers(section(kit.main, 'Introduction')).length, 3, 'the points sit under the kit’s own Introduction:\n' + kit.main)
  assert.equal((kit.main.match(/\\section\{Introduction\}/g) ?? []).length, 1, 'no second Introduction')
  assert.ok(kit.main.indexOf('\\section{Related work}') > 0 && kit.main.indexOf('\\section{Related work}') < kit.main.indexOf('\\section{Conclusion}'), 'Related work is added before the kit\'s Conclusion')
  assert.equal((kit.main.match(/\\end\{document\}/g) ?? []).length, 1)
  assert.equal(await mongo.db().collection('litralibMapLinks').countDocuments({ project: made.at(-1) }), 4)
  const kitBib = await readDoc(made.at(-1), kit.docs['references.bib'])
  assert.equal((kitBib.match(/^@/gm) ?? []).length, 2, 'both papers go into the project\'s own references.bib:\n' + kitBib)
  assert.ok('bibtex/IEEEabrv.bib' in kit.docs, 'the kit\'s own bibliography files stay where they were')
  step('IEEE kit, ticked: the kit’s text stays, the points go under its Introduction, the passage under a Related work section, the papers in its own references.bib, and the page says the main file does not load it yet')

  const phone = await writerLogin(editor, { width: 390, height: 844 })
  await phone.page.goto(`${fixture.origin}/writing.html?map=${mapId}`)
  const box = phone.page.getByRole('checkbox', { name: "Start with this map's sections" })
  await box.waitFor(); await box.scrollIntoViewIfNeeded()
  await phone.page.locator('#writing-new-help', { hasText: 'Introduction, Related work, Approach, Experiments and Conclusion' }).waitFor()
  await box.uncheck()
  await phone.page.locator('#writing-new-help', { hasText: /with this map in the (Maps|Argument) panel/ }).waitFor()
  const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 1, 'no horizontal page overflow on a phone: ' + overflow)
  await phone.page.screenshot({ path: path.join(runtime, 'storyline-phone.png') })
  step('phone: the choice and its explanation fit (storyline-phone.png)')
  console.log('\nSTORYLINE NATIVE PASSED')
} finally {
  try { for (const projectId of made) if (owner) await owner.context.request.delete(base + 'project/' + projectId, { headers: { 'X-CSRF-Token': owner.csrf } }) }
  finally {
    for (const projectId of made) await mongo.db().collection('litralibMapLinks').deleteMany({ project: projectId }).catch(() => {})
    await mongo.close(); await browser.close()
  }
}
