// One real Writer agent turn end to end with Pi luna (owner-approved acceptance; run the fixture with
// LITRALIB_FIXTURE_AGENT=luna so the fixture library uses the separate test login). An Editor Pro asks the Agent tab to
// fix one spelling mistake in a synthetic project; Writer applies the model's change, and only that line changes.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
let context, audit
try {
  const pro = fixture.people.find(person => person.role === 'editor-pro')
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: pro.username, password: pro.password } })).status(), 200)
  const page = await context.newPage(); page.setDefaultTimeout(20000); audit = auditMount(page, base)
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  const projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Luna agent fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  const sheet = page.locator('.cm-content[contenteditable="true"]').first(); await sheet.waitFor()
  const read = async () => Object.fromEntries((await (await context.request.get(base + 'project/' + projectId + '/litralib/sources')).json()).documents.map(doc => [doc.path, doc.text]))
  await sheet.click(); await page.keyboard.press('Control+Home'); await page.keyboard.insertText('% Our method enhances teh image before denoising.\n')
  let before
  for (let i = 0; i < 60 && !(before = await read())['main.tex']?.includes('teh image'); i++) await page.waitForTimeout(500)
  assert.match(before['main.tex'], /teh image/)
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  const input = page.getByLabel('Ask the agent', { exact: true })
  await input.fill('Fix the spelling mistake "teh" in main.tex. Change nothing else.'); await input.press('Enter')
  const started = Date.now()
  await page.getByText(/Changed \d+ files?|No files changed|could not finish|Stopped/).first().waitFor({ timeout: 300000 })
  console.log('Agent panel:\n' + await page.locator('.lt-agent-turn').last().innerText())
  const after = await read()
  const changed = Object.keys(after).filter(name => after[name] !== before[name])
  assert.deepEqual(changed, ['main.tex'], 'only main.tex changed')
  assert.equal(after['main.tex'], before['main.tex'].replace('teh image', 'the image'), 'only the misspelling changed')
  assert.equal(await page.getByRole('dialog').filter({ hasText: 'Document Updated Externally' }).count(), 0)
  await page.screenshot({ path: path.join(runtime, 'writing-agent-luna.png') })
  console.log(`\nLUNA WRITER AGENT PASSED in ${Math.round((Date.now() - started) / 1000)} s`)
} finally { await context?.close().catch(() => {}); await browser.close() }
audit?.assertScoped()
