// Hand tagged comments to the Agent in one go, on the native18320 fixture + library18319 with the canned agent
// runner (no model). An Editor Pro leaves three "@Agent" comments on marker lines; "Hand to the Agent (3)" opens the
// dialog; one is unticked; Ask first posts a reply in each of the two threads and changes no file; after an answer in
// a thread, Continue in the Agent panel fixes the marker with Keep / Revert marks and replies in each thread; the
// third comment is still counted. A plain Editor sees no control and a forged request from them is refused. On a
// phone the control is in the Comments sheet with 44px targets. Synthetic project only.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const runtime = await fs.realpath(process.argv[2])
// Live library data this check must never touch: <workspace>/paperlib/web/data (LITRALIB_WORKSPACE overrides the workspace).
for (const live of [path.join(os.homedir(), '.pi'), path.join(process.env.LITRALIB_WORKSPACE || path.resolve(import.meta.dirname, '../../../..'), 'paperlib/web/data')]) if (runtime === live || runtime.startsWith(live + '/')) throw Error('Refusing a live Pi login or live library data')
const { chromium } = await import('../../../web/node_modules/playwright/index.mjs')
const fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const contexts = [], problems = []
const NOTES = ['@Agent fix spelling one', '@Agent fix spelling two', '@Agent fix spelling three']

async function signIn(person, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport }); contexts.push(context)
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  page.on('pageerror', error => problems.push(`${person.role} pageerror: ${error.message}`))
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
async function showComments(page) {
  const button = page.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true })
  if (await button.count() && !(await page.locator('.review-panel-entry, .review-panel-empty-state').count())) await button.click()
  await page.locator('.review-panel-entry, .review-panel-empty-state').first().waitFor()
}
async function selectWords(page, text) {
  const line = page.locator('.cm-line', { hasText: text }).first()
  await line.scrollIntoViewIfNeeded()
  const box = await line.boundingBox()
  await page.mouse.move(box.x + 4, box.y + box.height / 2); await page.mouse.down()
  await page.mouse.move(box.x + Math.min(box.width - 4, 160), box.y + box.height / 2, { steps: 6 }); await page.mouse.up()
}
async function comment(page, lineText, content) {
  await selectWords(page, lineText)
  const add = page.getByRole('toolbar', { name: 'Format' }).getByRole('button', { name: 'Comment', exact: true }); await add.waitFor(); await add.click()
  const box = page.getByLabel(/Add your comment here|Comment or mention/).first()
  await box.click(); await page.keyboard.type(content)
  await page.locator('.cm-tooltip-autocomplete').waitFor({ state: 'detached', timeout: 3000 }).catch(() => page.keyboard.press('Escape'))
  const sent = page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages$/.test(response.url()) && response.request().method() === 'POST')
  await page.locator('.review-panel-entry').getByRole('button', { name: 'Comment', exact: true }).click()
  assert.equal((await sent).status(), 204, 'comment stored')
  await page.locator('.review-panel-entry', { hasText: content }).first().waitFor()
}
const fileText = async (session, projectId) => (await (await session.context.request.get(base + `project/${projectId}/litralib/sources`)).json()).documents.find(doc => doc.path === 'main.tex').text
const threadsOf = async (session, projectId) => (await session.context.request.get(base + `project/${projectId}/threads`)).json()
const entry = (page, note) => page.locator('.review-panel-entry', { hasText: note })

try {
  const pro = fixture.people.find(person => person.role === 'editor-pro'), editor = fixture.people.find(person => person.role === 'editor')
  const owner = await signIn(pro), { page } = owner
  const projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Comment batch fixture', template: 'example' } })).json()).project_id
  assert.equal((await owner.context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await owner.context.request.get(base + `project/${projectId}/tokens`)).json()
  for (let tries = 0; tries < 30; tries++) {
    const read = await (await owner.context.request.get(base + `project/${projectId}/litralib/agent`)).json().catch(() => ({}))
    if (read.access?.batch) break
    if (tries === 29) throw Error('the Agent never offered a batch: ' + JSON.stringify(read.access))
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.insertText('% FIXTURE_AGENT_TYPO one\n% FIXTURE_AGENT_TYPO two\n% FIXTURE_AGENT_TYPO three\n')
  for (let i = 0; i < 60 && !/three/.test(await fileText(owner, projectId)); i++) await page.waitForTimeout(500)
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  await showComments(page)
  for (const [index, note] of NOTES.entries()) await comment(page, 'FIXTURE_AGENT_TYPO ' + ['one', 'two', 'three'][index], note)
  step('setup: three marker lines, each with a comment tagged @Agent')

  // The control and the dialog.
  const hand = page.getByRole('button', { name: 'Hand to the Agent (3)' })
  await hand.waitFor()
  await hand.click()
  const dialog = page.getByRole('dialog', { name: 'Hand to the Agent' })
  await dialog.waitFor()
  assert.equal(await dialog.getByRole('checkbox').count(), 3)
  await dialog.getByRole('checkbox').nth(2).uncheck()
  await dialog.getByRole('radio', { name: /Ask first/ }).check()
  await dialog.getByRole('button', { name: 'Send 2' }).click()
  await dialog.waitFor({ state: 'hidden' })
  step('"Hand to the Agent (3)" lists the three; one is unticked and Ask first sends two')

  await entry(page, NOTES[0]).getByText('Which spelling do you want here?').waitFor({ timeout: 60000 })
  await entry(page, NOTES[1]).getByText('Clear, nothing to ask.').waitFor()
  assert.match(await fileText(owner, projectId), /FIXTURE_AGENT_TYPO one/, 'Ask first changes no file')
  assert.equal(await entry(page, NOTES[2]).locator('.lt-agent-badge').count(), 0, 'the unticked comment got no reply')
  step('Ask first: a question in the first thread, "Clear, nothing to ask." in the second, no file changed')

  // The person answers in the first thread, then presses Continue on that turn in the Agent panel.
  // The answer is posted as the person (the three entries stack close together in the panel).
  const all = await threadsOf(owner, projectId)
  const first = Object.keys(all).find(id => all[id].messages?.[0]?.content === NOTES[0])
  const answered = await owner.context.request.post(base + `project/${projectId}/thread/${first}/messages`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { content: 'the first word' } })
  assert.equal(answered.status(), 204)
  const turn = page.locator('.lt-agent-turn', { hasText: 'From 2 comments · Ask first' })
  await turn.getByRole('button', { name: 'Continue' }).click()
  await entry(page, NOTES[0]).getByText(/Fixed the marker for comment 1\. \(with your answer\)/).waitFor({ timeout: 60000 })
  await entry(page, NOTES[1]).getByText(/Fixed the marker for comment 2/).waitFor()
  for (let i = 0; i < 40 && /FIXTURE_AGENT_TYPO one/.test(await fileText(owner, projectId)); i++) await page.waitForTimeout(500)
  assert.match(await fileText(owner, projectId), /FIXTURE_AGENT_FIXED one/)
  await page.locator('.cm-editor .lt-review-add-word').first().waitFor()
  await turn.getByRole('button', { name: 'Continue' }).waitFor({ state: 'detached' })
  step('Continue: the answer goes along, the marker is fixed with Keep / Revert marks, each thread gets its reply')

  await page.getByRole('button', { name: 'Hand to the Agent (1)' }).waitFor()
  step('the unticked comment is still counted: "Hand to the Agent (1)"')

  // A plain Editor (no Agent): no control, and a forged request is refused.
  const other = await signIn(editor)
  assert.equal((await other.context.request.post(base + tokens.readAndWrite + '/grant', { headers: { 'X-CSRF-Token': other.csrf }, data: { confirmedByUser: true } })).status(), 200)
  await other.page.goto(base + 'project/' + projectId)
  await other.page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await showComments(other.page)
  await other.page.waitForTimeout(1500)
  assert.equal(await other.page.getByRole('button', { name: /Hand to the Agent/ }).count(), 0)
  const ids = Object.keys(await threadsOf(owner, projectId))
  const forged = await other.context.request.post(base + `project/${projectId}/litralib/agent/batch`, { headers: { 'X-CSRF-Token': other.csrf }, data: { threadIds: ids.slice(0, 1), mode: 'batch' } })
  assert.ok([403, 409].includes(forged.status()), 'a forged batch is refused: ' + forged.status())
  step(`a plain Editor sees no control; their forged request is refused (${forged.status()})`)

  // Phone: the control in the Comments sheet, 44px.
  const phone = await signIn(pro, { width: 390, height: 844 })
  await phone.page.goto(base + 'project/' + projectId)
  await phone.page.locator('.cm-content').first().waitFor()
  await phone.page.locator('.lt-titlebar').getByRole('button', { name: /Comments/ }).first().click()
  const sheetHand = phone.page.locator('.lt-sheet').getByRole('button', { name: 'Hand to the Agent (1)' })
  await sheetHand.waitFor()
  assert.ok((await sheetHand.boundingBox()).height >= 44, 'a 44px target on a phone')
  await sheetHand.click()
  await phone.page.getByRole('dialog', { name: 'Hand to the Agent' }).waitFor()
  await phone.page.keyboard.press('Escape')
  await phone.page.getByRole('dialog', { name: 'Hand to the Agent' }).waitFor({ state: 'hidden' })
  assert.equal(await phone.page.locator('.lt-sheet').count(), 1, 'Escape in the dialog keeps the Comments sheet open')
  step('on a phone the control is in the Comments sheet, 44px tall')

  await page.screenshot({ path: path.join(runtime, 'writing-comment-batch.png') })
  assert.deepEqual(problems, [])
  console.log('COMMENT BATCH NATIVE PASSED')
} catch (error) {
  for (const [index, context] of contexts.entries()) for (const p of context.pages()) await p.screenshot({ path: path.join(runtime, `comment-batch-failure-${index}.png`) }).catch(() => {})
  if (problems.length) console.log('problems:', problems)
  throw error
} finally {
  for (const context of contexts) await context.close().catch(() => {})
  await browser.close()
}
