// The comments switch on the actual native18320 fixture: start Writer with LITRALIB_WRITING_COMMENTS=off (the runner
// passes it through native.mjs) and comments are gone: no Comments button, no Add comment control, no review panel,
// Writer's comment routes are not registered, and "@Agent" in comments is refused (409) and reported off in the Agent
// read. Synthetic project only.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
let context
try {
  const pro = fixture.people.find(person => person.role === 'editor-pro')
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: pro.username, password: pro.password } })).status(), 200)
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000)
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  const projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Comments off fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.locator('.lt-titlebar').getByRole('button', { name: 'More', exact: true }).waitFor()
  assert.equal(await page.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true }).count(), 0, 'no Comments button')
  assert.equal(await page.getByRole('button', { name: 'Add comment', exact: true }).count(), 0, 'no Add comment control')
  assert.equal(await page.locator('.review-panel-container, .review-panel-header').count(), 0, 'no review panel')
  await page.locator('.cm-line', { hasText: 'introduction' }).first().dblclick()
  await page.getByRole('toolbar', { name: 'Format' }).waitFor()
  assert.equal(await page.getByRole('toolbar', { name: 'Format' }).getByRole('button', { name: 'Comment', exact: true }).count(), 0, 'no Comment in the selection bar')
  assert.equal((await context.request.get(base + `project/${projectId}/threads`)).status(), 404, 'threads route not registered')
  assert.equal((await context.request.get(base + `project/${projectId}/ranges`)).status(), 404, 'ranges route not registered')
  // "@Agent" in comments needs comments: the Agent route refuses, and the Agent read says comments are off.
  const asked = await context.request.post(base + `project/${projectId}/litralib/agent/comment`, { headers: { 'X-CSRF-Token': csrf }, data: { threadId: 'a'.repeat(24), content: '@Agent hello', mode: 'ask' } })
  assert.equal(asked.status(), 409, 'the Agent cannot answer in comments: ' + (await asked.text()).slice(0, 200))
  const agent = await context.request.get(base + `project/${projectId}/litralib/agent`)
  assert.equal(agent.status(), 200)
  const access = (await agent.json()).access
  assert.equal(access?.allowed, true, 'this Editor Pro may use the Agent')
  assert.equal(access?.comments, false, 'the Agent read says comments are off')
  assert.deepEqual(errors, [])
  console.log('COMMENTS OFF NATIVE PASSED')
} finally {
  await context?.close()
  await browser.close()
}
