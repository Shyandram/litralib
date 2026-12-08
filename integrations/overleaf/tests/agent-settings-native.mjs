// Writer Agent settings on the actual native18320 fixture + disposable library18319 (canned agent runner, no model):
// the Admin sets the Agent's default model and effort in LitraLib (Settings → AI connection → Writer Agent); Editor
// Pro gets the model menu and Effort group while choosing is allowed, and the Admin's defaults as a plain line once it
// is not; a forced (or stale) choice runs on the Admin defaults instead; the Admin can always choose; the default
// effort reaches the agent. The settings are put back afterwards. Synthetic project only.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)

async function writerLogin(person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
async function openProject(session, name) {
  const projectId = (await (await session.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': session.csrf }, data: { projectName: name, template: 'example' } })).json()).project_id
  assert.match(projectId, /^[0-9a-f]{24}$/)
  await session.page.goto(base + 'project/' + projectId)
  await session.page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await session.page.getByRole('tab', { name: 'Agent', exact: true }).click()
  return projectId
}

const sessions = []
const admin = fixture.people.find(person => person.role === 'admin'), pro = fixture.people.find(person => person.role === 'editor-pro')
const library = await browser.newContext()
assert.equal((await library.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: admin.username, password: admin.password } })).status(), 200)
const settings = async change => {
  const response = await library.request.patch(fixture.origin + '/api/admin/writer-agent', { headers: { Origin: fixture.origin }, data: change })
  assert.equal(response.status(), 200, await response.text())
  return (await response.json()).data.settings
}
try {
  assert.deepEqual(await settings({ model: 'luna', effort: 'high' }), { model: 'luna', effort: 'high', choose: true, steps: 80, lane: 1, editBib: true, readPapers: true })
  const session = await writerLogin(pro); sessions.push(session)
  const { page } = session, errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000)
  const audit = auditMount(page, base)
  const projectId = await openProject(session, 'Agent settings fixture')
  const model = page.getByLabel('Model', { exact: true }), effort = page.getByRole('group', { name: 'Effort' })
  await model.waitFor()
  assert.equal(await effort.getByRole('button', { name: 'High', exact: true }).getAttribute('aria-pressed'), 'true', 'the Admin default effort is preselected')
  step('Editor Pro gets the model menu and Effort group, starting from the Admin defaults')

  await settings({ choose: false })
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  await page.getByText('Model: Luna · High', { exact: true }).waitFor()
  assert.equal(await model.count(), 0); assert.equal(await effort.count(), 0)
  step('once choosing is off, Editor Pro sees "Model: Luna · High" and no menu')

  const allowance = async () => Number((await page.locator('.lt-agent-allowance').innerText()).match(/^(\d+) of/)?.[1])
  const before = await allowance()
  const forced = await session.context.request.post(base + 'project/' + projectId + '/litralib/agent/start', { headers: { 'X-CSRF-Token': session.csrf }, data: { prompt: 'Forced choice', modelChoice: 'sonnet', effort: 'low' } })
  assert.equal(forced.status(), 200)
  const ran = (await forced.json()).turn
  assert.equal(ran.status, 'running'); assert.equal(ran.modelChoice, null); assert.equal(ran.effort, 'high')
  // Sent from outside the page (like another tab): reload so the panel follows it.
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  const forcedAnswer = page.locator('.lt-agent-turn', { hasText: 'Forced choice' }).locator('.lt-agent-answer', { hasText: 'Effort:' })
  await forcedAnswer.waitFor({ timeout: 60000 })
  assert.match(await forcedAnswer.innerText(), /Effort: high/); assert.doesNotMatch(await forcedAnswer.innerText(), /sonnet/i)
  step('a forced (or stale) model choice runs on the Admin defaults instead of failing')

  const input = page.getByLabel('Ask the agent', { exact: true })
  await input.fill('Use the defaults'); await input.press('Enter')
  const answer = page.locator('.lt-agent-turn', { hasText: 'Use the defaults' }).locator('.lt-agent-answer', { hasText: 'Effort:' })
  await answer.waitFor({ timeout: 60000 })
  assert.match(await answer.innerText(), /Effort: high/)
  assert.match(await page.locator('.lt-agent-turn', { hasText: 'Use the defaults' }).locator('.lt-agent-meta').innerText(), /· High$/)
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  assert.equal(await allowance(), before - 2, 'each request used one Pi request (the refused choice was not charged twice)')
  step('the Admin default effort reaches the agent')

  const own = await writerLogin(admin); sessions.push(own)
  await openProject(own, 'Agent settings admin fixture')
  await own.page.getByLabel('Model', { exact: true }).waitFor()
  await own.page.getByRole('group', { name: 'Effort' }).waitFor()
  step('the Admin can always choose')
  assert.deepEqual(errors, [])
  audit.assertScoped()
  console.log('\nAGENT SETTINGS NATIVE PASSED')
} finally {
  await settings({ model: 'default', effort: 'medium', choose: true, steps: 80, lane: 1 }).catch(error => console.log('could not restore the Writer Agent settings: ' + error.message))
  for (const session of sessions) await session.context.close().catch(() => {})
  await library.close().catch(() => {}); await browser.close()
}
