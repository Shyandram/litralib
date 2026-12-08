// Rearranging the left column on the native18320 fixture (synthetic project only): two cards by default (Project |
// Outline | Search, Sources | Argument | Review | Agent | Chat); a tab dragged onto another card's tab strip joins it, dropped on the
// "new panel" box (shown while dragging) becomes its own card again, dragged onto a card's upper part makes a new
// card above; a moved panel keeps its state (same element, not remounted); the arrangement survives a reload;
// Alt+Down moves a tab from the keyboard; "Reset panel layout" restores the default.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
let context, audit
try {
  const pro = fixture.people.find(person => person.role === 'editor-pro')
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: pro.username, password: pro.password } })).status(), 200)
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000); audit = auditMount(page, base)
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  const projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Dock fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  const cards = () => page.locator('.lt-column > [data-panel] .lt-dock-card').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label') + ':' + [...node.querySelectorAll('[role="tab"]')].map(tab => tab.id.replace('lt-tab-', '') + (tab.getAttribute('aria-selected') === 'true' ? '*' : '')).join(',')))
  const tab = name => page.getByRole('tab', { name, exact: true })
  const region = name => page.getByRole('region', { name, exact: true })

  // Default: two cards, Project with Outline and Search beside it, and the three places with Agent and Chat.
  assert.deepEqual(await cards(), ['Files:files*,outline,search', 'Sources:sources*,argument,review,agent,chat'])
  await region('Files').getByRole('treeitem', { name: 'main.tex' }).waitFor()
  await tab('Outline').click()
  await region('Files').getByText('Introduction', { exact: true }).first().waitFor()
  assert.equal(await page.locator('.lt-dock-card .outline-header').first().isVisible(), false, 'the tab names the outline; its own header is hidden')
  await tab('Files').click()
  await tab('Chat').click()
  await region('Sources').locator('aside.chat').waitFor()
  await tab('Sources').click()
  step('default: Project | Outline | Search and Sources | Argument | Review | Agent | Chat; the outline and chat work in their tabs')

  // Sources joins the Project card as a tab; its panel is the same element (not remounted).
  await page.locator('.lt-dock-panel[data-dock-panel="sources"]').evaluate(element => { element.dataset.marker = 'kept' })
  await tab('Sources').dragTo(region('Files').locator('.lt-card-strip'), { targetPosition: { x: 260, y: 20 } })
  assert.deepEqual(await cards(), ['Files:files,outline,search,sources*', 'Argument:argument*,review,agent,chat'])
  assert.equal(await page.locator('.lt-dock-panel[data-dock-panel="sources"]').getAttribute('data-marker'), 'kept')
  await region('Files').locator('.litralib-panel').waitFor()
  step('a tab dropped on another card\'s tab strip joins it, and the panel keeps its state')

  // And back out: while dragging, a "new panel" box shows at the bottom of the column; dropping there makes a card.
  assert.equal(await page.locator('.lt-dock-new').count(), 0)
  const from = await tab('Sources').boundingBox()
  await page.mouse.move(from.x + 10, from.y + from.height / 2); await page.mouse.down()
  await page.mouse.move(from.x + 30, from.y + 40, { steps: 5 })
  const box = page.locator('.lt-dock-new')
  await box.waitFor()
  assert.match(await box.innerText(), /Drop here for a new panel/)
  const target = await box.boundingBox()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 })
  await page.mouse.up()
  assert.deepEqual(await cards(), ['Files:files*,outline,search', 'Argument:argument*,review,agent,chat', 'Sources:sources*'])
  assert.equal(await page.locator('.lt-dock-new').count(), 0)
  assert.equal(await page.locator('.lt-dock-panel[data-dock-panel="sources"]').getAttribute('data-marker'), 'kept')
  step('dragged back out onto the "new panel" box, it becomes its own card again')

  // Outline to the top: drop on the Project card's upper part, over the file tree (whose own drag-and-drop used to refuse it).
  const project = await region('Files').boundingBox()
  await tab('Outline').dragTo(region('Files'), { targetPosition: { x: project.width / 2, y: 40 + (project.height - 40) * 0.15 } })
  assert.deepEqual(await cards(), ['Outline:outline*', 'Files:files*,search', 'Argument:argument*,review,agent,chat', 'Sources:sources*'])
  await page.screenshot({ path: path.join(runtime, 'writing-dock-moved.png') })
  step('a tab dropped on a card\'s upper part becomes its own card above')

  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  assert.deepEqual(await cards(), ['Outline:outline*', 'Files:files*,search', 'Argument:argument*,review,agent,chat', 'Sources:sources*'])
  step('the arrangement survives a reload')

  await tab('Chat').focus(); await page.keyboard.press('Alt+ArrowDown')
  assert.deepEqual(await cards(), ['Outline:outline*', 'Files:files*,search', 'Argument:argument*,review,agent', 'Sources:sources,chat*'])
  await page.waitForFunction(() => document.activeElement?.id === 'lt-tab-chat', null, { timeout: 3000 })
  step('Alt+Down moves a focused tab into the card below')

  await page.getByRole('button', { name: 'Reset panel layout', exact: true }).click()
  assert.deepEqual(await cards(), ['Files:files*,outline,search', 'Sources:sources*,argument,review,agent,chat'])
  assert.equal(await page.getByRole('button', { name: 'Reset panel layout', exact: true }).count(), 0)
  step('"Reset panel layout" restores the default and then hides')

  // An arrangement saved before Papers became three places: the places take Papers' card, in order, Sources shown.
  await page.evaluate(() => localStorage.setItem('litralib-shell-dock-v2', JSON.stringify([{ id: 'project', tabs: ['files', 'outline', 'search', 'agent', 'chat'], active: 'agent' }, { id: 'card-0', tabs: ['papers'], active: 'papers' }])))
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  assert.deepEqual(await cards(), ['Files:files,outline,search,agent*,chat', 'Sources:sources*,argument,review'])
  assert.equal(await page.evaluate(() => localStorage.getItem('litralib-shell-dock-v2')), null, 'the old arrangement is carried over once')
  await tab('Argument').click()
  await region('Sources').getByRole('heading', { name: 'Sections linked to research maps' }).waitFor()
  await page.screenshot({ path: path.join(runtime, 'writing-dock-places.png') })
  await page.getByRole('button', { name: 'Reset panel layout', exact: true }).click()
  assert.deepEqual(await cards(), ['Files:files*,outline,search', 'Sources:sources*,argument,review,agent,chat'])
  step('an arrangement saved with Papers reopens with Sources, Argument and Review in that card')
  assert.deepEqual(errors, [])
  console.log('\nDOCK NATIVE PASSED')
} finally { await context?.close().catch(() => {}); await browser.close() }
audit?.assertScoped()
