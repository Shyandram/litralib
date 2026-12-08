// The Writer agent on the actual native18320 fixture + disposable library18319 with its canned agent runner (no model):
// an Editor Pro asks from the Agent tab, keeps typing while it works, and Writer's server applies the turn merged with
// that typing (no "updated externally" interruption for the asker); the reply is text, the files are listed with
// Undo, Undo restores only the agent's lines and removes its untouched new file, a failed turn changes nothing, turns
// survive a reload, and a plain Editor is told the agent is not available. Synthetic project only.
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
  return projectId
}
const sources = async (session, projectId) => {
  const response = await session.context.request.get(base + 'project/' + projectId + '/litralib/sources')
  assert.equal(response.status(), 200)
  return (await response.json()).documents
}
const mainText = async (session, projectId) => (await sources(session, projectId)).find(doc => doc.path === 'main.tex').text

const sessions = [], audits = []
try {
  const pro = fixture.people.find(person => person.role === 'editor-pro'), editor = fixture.people.find(person => person.role === 'editor')
  const session = await writerLogin(pro); sessions.push(session)
  const { page } = session, errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000)
  audits.push(auditMount(page, base))
  const projectId = await openProject(session, 'Agent fixture')

  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  await page.getByText('Ask the agent to edit with you', { exact: false }).waitFor()
  await page.getByText(/\d+ of 50 Pi requests left this week/).waitFor()
  step('Agent tab: empty state and the weekly Pi allowance')

  // A marker for the canned agent to fix, then the request.
  const sheet = page.locator('.cm-content[contenteditable="true"]').first()
  await sheet.click(); await page.keyboard.press('Control+Home'); await page.keyboard.insertText('% FIXTURE_AGENT_TYPO\n')
  const saved = async (pattern, label) => {
    for (let i = 0; i < 60; i++) { if (pattern.test(await mainText(session, projectId))) return; await page.waitForTimeout(500) }
    throw new Error(label + ' was not saved')
  }
  await saved(/FIXTURE_AGENT_TYPO/, 'the marker')
  const input = page.getByLabel('Ask the agent', { exact: true })
  await input.fill('Fix the marker and add notes')
  await input.press('Enter')
  await page.getByText('Working on it…').waitFor()
  // Keep typing while the agent works.
  await sheet.click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText('\n% typed while the agent worked')
  await page.getByText('Changed 2 files').waitFor({ timeout: 60000 }).catch(async error => { console.log('Agent panel:\n' + await page.locator('.lt-agent').innerText().catch(() => '(none)')); throw error })
  await page.waitForTimeout(1500)
  assert.equal(await page.getByRole('dialog').filter({ hasText: 'Document Updated Externally' }).count(), 0, 'the asker is not interrupted')
  const applied = await mainText(session, projectId)
  assert.match(applied, /FIXTURE_AGENT_FIXED/); assert.doesNotMatch(applied, /FIXTURE_AGENT_TYPO/)
  assert.match(applied, /typed while the agent worked/, 'merged with the concurrent typing')
  // The open editor received the change live (CodeMirror renders only visible lines, so look at the top).
  await sheet.click(); await page.keyboard.press('Control+Home')
  await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent?.includes('FIXTURE_AGENT_FIXED'))
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  await page.getByText('<b>not html</b>', { exact: false }).waitFor()
  assert.equal(await page.locator('.lt-agent-answer b').count(), 0, 'the reply is text, never HTML')
  const files = page.getByRole('list', { name: 'Files the agent changed' })
  assert.deepEqual((await files.locator('.lt-agent-file').allInnerTexts()).map(text => text.trim()).sort(), ['agent-notes.md', 'main.tex'])
  await page.getByRole('tab', { name: 'Files', exact: true }).click()
  await page.getByRole('treeitem', { name: 'agent-notes.md' }).waitFor()
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  await page.screenshot({ path: path.join(runtime, 'writing-agent-applied.png') })
  step('a turn is applied by the server, merged with typing done meanwhile, without the external-update notice; reply as text')

  // Undo: the agent's lines go back, the author's typing stays, the untouched new file is removed.
  await page.getByRole('button', { name: 'Undo the agent\'s changes', exact: true }).click()
  await page.getByText('Undone', { exact: true }).first().waitFor({ timeout: 30000 })
  const undone = await mainText(session, projectId)
  assert.match(undone, /FIXTURE_AGENT_TYPO/); assert.doesNotMatch(undone, /FIXTURE_AGENT_FIXED/); assert.match(undone, /typed while the agent worked/)
  assert.equal((await sources(session, projectId)).some(doc => doc.path === 'agent-notes.md'), false)
  await page.waitForTimeout(1000)
  assert.equal(await page.getByRole('dialog').filter({ hasText: 'Document Updated Externally' }).count(), 0)
  step('Undo restores only the agent\'s lines and removes its untouched new file')

  // A failed turn changes nothing; turns are kept across a reload.
  await input.fill('Please fail'); await input.press('Enter')
  await page.getByText('The agent could not finish this request. Nothing in your paper changed.').waitFor({ timeout: 60000 })
  assert.equal(await mainText(session, projectId), undone)
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  // The chat is titled with its first request, so the request is looked for among the turns.
  await page.locator('.lt-agent-request', { hasText: 'Fix the marker and add notes' }).waitFor()
  assert.equal(await page.locator('.lt-agent-turn').count(), 2)
  step('a failed turn changes nothing; turns survive a reload')

  // A plain Editor can use Writer but not the agent (it follows "ask Pi").
  const plain = await writerLogin(editor); sessions.push(plain)
  audits.push(auditMount(plain.page, base))
  await openProject(plain, 'Agent editor fixture')
  await plain.page.getByRole('tab', { name: 'Agent', exact: true }).click()
  await plain.page.getByText('The agent is available to LitraLib accounts that can ask Pi', { exact: false }).waitFor()
  assert.equal(await plain.page.getByLabel('Ask the agent', { exact: true }).count(), 0)
  step('a plain Editor is told the agent is not available')
  assert.deepEqual(errors, [])
  console.log('\nAGENT NATIVE PASSED')
} finally { for (const session of sessions) await session.context.close().catch(() => {}); await browser.close() }
for (const audit of audits) audit.assertScoped()
