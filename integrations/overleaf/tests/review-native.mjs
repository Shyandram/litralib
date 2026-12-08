// The Review place on the native18320 fixture (synthetic project only): one row per check, each opening the tool it
// names; a state is shown only once this browser knows it; the editor toolbar keeps Highlights and Source reference;
// on a phone the rows are in the Paper card with 44px buttons.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const contexts = []
let audit
async function login(viewport) {
  const pro = fixture.people.find(person => person.role === 'editor-pro')
  const context = await browser.newContext({ viewport }); contexts.push(context)
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: pro.username, password: pro.password } })).status(), 200)
  const page = await context.newPage(); page.setDefaultTimeout(20000)
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  return { context, page }
}
try {
  const { context, page } = await login({ width: 1440, height: 900 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message)); audit = auditMount(page, base)
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  const projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Review fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  const tab = name => page.getByRole('tab', { name, exact: true })
  const review = page.getByRole('region', { name: 'Review checks' })
  const row = key => review.locator(`[data-review="${key}"]`)
  const state = key => row(key).locator('.litralib-review-state').innerText()

  // The welcome: once, at the top of Sources, never over the editor.
  const welcome = page.getByRole('region', { name: 'How Writer works' })
  await welcome.waitFor()
  assert.deepEqual(await welcome.locator('li strong').allInnerTexts(), ['Sources:', 'Argument:', 'Review:', 'Agent:'])
  assert.equal(await page.getByRole('dialog').count(), 0, 'the welcome is part of the panel, not a dialog')
  await page.locator('.cm-content[contenteditable="true"]').first().click()
  await page.keyboard.type('% typed with the welcome showing')
  await welcome.getByRole('button', { name: 'Got it', exact: true }).click()
  await welcome.waitFor({ state: 'hidden' })
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.getByRole('region', { name: 'Library references' }).waitFor()
  assert.equal(await welcome.count(), 0, '"Got it" is remembered across a reload')
  step('the welcome card shows once in Sources, never blocks typing, and stays away after "Got it"')

  await tab('Review').click()
  await review.waitFor()
  assert.deepEqual(await review.locator('[data-review]').evaluateAll(nodes => nodes.map(node => node.dataset.review)), ['checklist', 'bibliography', 'comments', 'warnings', 'outline'])
  assert.deepEqual(await review.locator('[data-review] strong').allInnerTexts(), ['Submission checklist', 'Bibliography check', 'Comments', 'Preview warnings', 'Whole-paper outline'])
  assert.equal(await state('checklist'), 'Not checked yet')
  assert.equal(await state('bibliography'), 'Not checked yet')
  assert.equal(await row('outline').locator('.litralib-review-state').count(), 0)
  step('Review lists the five checks; nothing claims a result before it was run')

  // The toolbar keeps what acts on the cursor; the three moved tools are not there.
  const toolbar = page.locator('.ol-cm-toolbar').first()
  for (const name of ['Highlights', 'Source reference']) await toolbar.getByRole('button', { name, exact: true }).waitFor({ state: 'attached' })
  for (const name of ['Submission checklist', 'Check bibliography', 'Whole-paper outline', 'Whole-paper outline']) assert.equal(await toolbar.getByRole('button', { name, exact: true }).count(), 0, name + ' left the toolbar')
  step('the editor toolbar has Highlights and Source reference, and not the three tools that moved')

  await row('checklist').getByRole('button', { name: 'Open checklist', exact: true }).click()
  const checklist = page.getByRole('dialog', { name: 'Submission checklist', exact: true })
  await checklist.getByText(/of \d+ materials confirmed/).waitFor()
  await page.waitForTimeout(500); await page.screenshot({ path: path.join(runtime, 'writing-dialog-checklist.png') })
  await checklist.getByRole('button', { name: 'Close checklist', exact: true }).click()
  await checklist.waitFor({ state: 'hidden' })
  assert.match(await state('checklist'), /^\d+ of \d+ materials confirmed$/)

  await row('bibliography').getByRole('button', { name: 'Check bibliography', exact: true }).click()
  const bibliography = page.getByRole('dialog', { name: 'Check bibliography', exact: true })
  await bibliography.getByText(/\d+ entries · \d+ with local findings/).waitFor()
  await page.waitForTimeout(500); await page.screenshot({ path: path.join(runtime, 'writing-dialog-bibliography.png') })
  await bibliography.getByRole('button', { name: 'Close bibliography check', exact: true }).click()
  await bibliography.waitFor({ state: 'hidden' })
  const found = await state('bibliography')
  assert.match(found, /^\d+ (entry|entries) checked locally, \d+ with findings$/)
  await tab('Sources').click(); await tab('Review').click()
  assert.equal(await state('bibliography'), found, 'the result stays for the session')

  await row('outline').getByRole('button', { name: 'Open outline', exact: true }).click()
  const outline = page.getByRole('dialog', { name: /outline$/ })
  await outline.waitFor()
  await page.waitForTimeout(500); await page.screenshot({ path: path.join(runtime, 'writing-dialog-outline.png') })
  await outline.getByRole('button', { name: /^Close/ }).last().click()
  await outline.waitFor({ state: 'hidden' })
  step('each check opens its dialog; the checklist and the bibliography check leave their result in the row, which survives a tab switch')

  assert.match(await state('comments'), /^(None open|\d+ open)$/)
  await row('comments').getByRole('button', { name: 'Show comments', exact: true }).click()
  await page.getByRole('button', { name: 'Hide comments', exact: true }).waitFor()
  await row('comments').getByRole('button', { name: 'Show comments', exact: true }).click()
  await page.getByRole('button', { name: 'Hide comments', exact: true }).waitFor()
  step('Comments shows the open count and opens the comments margin (and keeps it open)')

  await page.waitForFunction(() => /warning|No warnings|preview failed/.test(document.querySelector('[data-review="warnings"] .litralib-review-state')?.textContent || ''), null, { timeout: 120000 })
  await row('warnings').getByRole('button', { name: 'Show the log', exact: true }).click()
  await page.locator('.new-logs-pane').waitFor()
  await page.screenshot({ path: path.join(runtime, 'writing-review.png') })
  step('Preview warnings shows the count once there is a preview and opens the log')
  await review.getByRole('button', { name: 'How Writer works', exact: true }).click()
  await welcome.waitFor()
  assert.equal(await tab('Sources').getAttribute('aria-selected'), 'true', 'bringing the welcome back shows Sources')
  await welcome.getByRole('button', { name: 'Got it', exact: true }).click()
  step('"How Writer works" in Review brings the card back and shows Sources')
  assert.deepEqual(errors, [])

  const phone = await login({ width: 390, height: 780 })
  await phone.page.goto(base + 'project/' + projectId)
  await phone.page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await phone.page.getByRole('navigation', { name: 'Writer view' }).getByRole('button', { name: /^(Library|Paper)$/ }).click()
  for (const name of ['Sources', 'Argument', 'Review']) await phone.page.getByRole('tab', { name, exact: true }).waitFor()
  await phone.page.getByRole('tab', { name: 'Review', exact: true }).click()
  const buttons = phone.page.getByRole('region', { name: 'Review checks' }).locator('[data-review] button')
  await buttons.first().waitFor()
  for (const name of ['Sources', 'Argument', 'Review']) { const box = await phone.page.getByRole('tab', { name, exact: true }).boundingBox(); assert.ok(box.height >= 44 && box.width >= 44, name + ' tab is a 44px target: ' + JSON.stringify(box)) }
  assert.equal(await phone.page.getByRole('tab', { name: 'Review', exact: true }).getAttribute('aria-selected'), 'true')
  assert.equal(await phone.page.getByRole('tab', { name: 'Sources', exact: true }).getAttribute('aria-selected'), 'false')
  await phone.page.waitForFunction(() => !document.querySelector('[data-review="checklist"] button')?.disabled, null, { timeout: 10000 })
  for (const box of await buttons.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))) assert.ok(box >= 44, 'a Review button is at least 44px high on a phone: ' + box)
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 1, 'no sideways page overflow')
  await phone.page.screenshot({ path: path.join(runtime, 'writing-review-phone.png') })
  step('phone: the Paper card has Sources, Argument and Review; Review buttons are 44px high')
  console.log('\nREVIEW NATIVE PASSED')
} finally { for (const context of contexts) await context.close().catch(() => {}); await browser.close() }
audit?.assertScoped()
