// The Agent queue on the actual native18320 fixture + disposable library18319 with its canned agent runner (no model):
// while a request runs, the Send button reads Queue and the input stays open; queued requests wait below the running
// one ("Waiting"), can be removed one by one or cleared, survive a reload, and start one after another, each on the
// project as the previous one left it. The model menu and the Effort group go with each request, and each turn shows
// the model and effort it ran with. Synthetic project only.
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
const mainText = async (session, projectId) => {
  const response = await session.context.request.get(base + 'project/' + projectId + '/litralib/sources')
  assert.equal(response.status(), 200)
  return (await response.json()).documents.find(doc => doc.path === 'main.tex').text
}

let session
try {
  const pro = fixture.people.find(person => person.role === 'editor-pro')
  session = await writerLogin(pro)
  const { page } = session, errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000)
  const audit = auditMount(page, base)
  const projectId = (await (await session.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': session.csrf }, data: { projectName: 'Agent queue fixture', template: 'example' } })).json()).project_id
  assert.match(projectId, /^[0-9a-f]{24}$/)
  await page.goto(base + 'project/' + projectId)
  const sheet = page.locator('.cm-content[contenteditable="true"]').first()
  await sheet.waitFor()
  await sheet.click(); await page.keyboard.press('Control+Home'); await page.keyboard.insertText('% FIXTURE_AGENT_TYPO\n')
  for (let i = 0; i < 60 && !/FIXTURE_AGENT_TYPO/.test(await mainText(session, projectId)); i++) await page.waitForTimeout(500)
  assert.match(await mainText(session, projectId), /FIXTURE_AGENT_TYPO/)

  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  const panel = page.locator('.lt-agent')
  const input = page.getByLabel('Ask the agent', { exact: true })
  const submit = panel.locator('.lt-agent-composer button[type="submit"]')
  const model = page.getByLabel('Model', { exact: true }), effort = page.getByRole('group', { name: 'Effort' })
  await model.waitFor()
  assert.ok((await model.locator('option').allInnerTexts()).includes('Admin default'))
  assert.equal(await effort.getByRole('button', { name: 'Medium', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal((await submit.innerText()).trim(), 'Send')
  step('the composer offers the model menu and Low / Medium / High effort')

  const turn = text => panel.locator('.lt-agent-turn', { hasText: text })
  await input.fill('slow first'); await input.press('Enter')
  await turn('slow first').getByText('Working on it…').waitFor()
  await page.waitForFunction(() => document.querySelector('.lt-agent-composer button[type="submit"]')?.innerText.trim() === 'Queue')
  assert.equal(await input.isDisabled(), false, 'the input stays open while the agent works')
  await effort.getByRole('button', { name: 'High', exact: true }).click()
  for (const request of ['second', 'third', 'fourth']) { await input.fill(request); await input.press('Enter'); await turn(request).getByText('Waiting', { exact: true }).waitFor() }
  await panel.getByText(/of 50 Pi requests left this week · 3 queued/).waitFor()
  await panel.getByRole('button', { name: 'Clear queue', exact: true }).waitFor()
  await turn('fourth').getByRole('button', { name: 'Remove from the queue' }).click()
  await turn('fourth').waitFor({ state: 'detached' })
  assert.equal(await panel.locator('.lt-agent-turn', { hasText: 'Waiting' }).count(), 2)
  assert.match(await turn('second').innerText(), /High/, 'a waiting request shows the effort it will run with')
  step('while one runs, Send reads Queue; requests wait below it and one is removed with its ✕')

  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  await turn('second').getByText('Waiting', { exact: true }).waitFor()
  await turn('third').getByText('Waiting', { exact: true }).waitFor()
  step('waiting requests survive a reload')

  await turn('third').getByRole('button', { name: 'Remove from the queue' }).click()
  await turn('third').waitFor({ state: 'detached' })
  await turn('slow first').getByText('Changed 1 file').waitFor({ timeout: 60000 })
  const second = turn('second').locator('.lt-agent-answer', { hasText: 'Marker:' })
  await second.waitFor({ timeout: 60000 }).catch(async error => { console.log('Agent panel:\n' + await panel.innerText().catch(() => '(none)')); throw error })
  const answer = (await second.innerText()).replace(/\s+/g, ' ')
  assert.match(answer, /Effort: high/); assert.match(answer, /Steps: 80/)
  assert.match(answer, /Marker: fixed/, 'the second request saw the change the first one made')
  assert.match(await turn('slow first').locator('.lt-agent-meta').innerText(), /· Medium$/)
  assert.match(await turn('second').locator('.lt-agent-meta').innerText(), /· High$/)
  assert.match(await mainText(session, projectId), /FIXTURE_AGENT_FIXED/)
  step('the next request starts when the previous one is applied, on the project as it left it; each turn shows model and effort')

  await page.waitForFunction(() => document.querySelector('.lt-agent-composer button[type="submit"]')?.innerText.trim() === 'Send', null, { timeout: 30000 })
  await input.fill('slow fifth'); await input.press('Enter')
  await turn('slow fifth').getByText('Working on it…').waitFor()
  for (const request of ['sixth', 'seventh']) { await input.fill(request); await input.press('Enter'); await turn(request).getByText('Waiting', { exact: true }).waitFor() }
  await panel.getByRole('button', { name: 'Clear queue', exact: true }).click()
  await turn('seventh').waitFor({ state: 'detached' }); await turn('sixth').waitFor({ state: 'detached' })
  await turn('slow fifth').getByRole('button', { name: 'Stop the agent' }).click()
  await turn('slow fifth').getByText('Stopped. Nothing in your paper changed.').waitFor({ timeout: 30000 })
  step('Clear queue removes the waiting requests and leaves the running one')
  await page.screenshot({ path: path.join(runtime, 'writing-agent-queue.png') })
  assert.deepEqual(errors, [])
  audit.assertScoped()
  console.log('\nAGENT QUEUE NATIVE PASSED')
} finally { await session?.context.close().catch(() => {}); await browser.close() }
