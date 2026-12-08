// The slash menu (Release 5), on the native18320 fixture. Synthetic project only; nothing here asks a model.
// "/" at a line start opens a listbox; typing narrows it; Enter inserts the command's text in place of "/query"; one
// Undo puts "/query" back; Escape closes and leaves the text; "a/b" and "/" in a comment open nothing; a read-only
// person gets no menu.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const contexts = [], problems = []

async function signIn(person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }); contexts.push(context)
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  page.on('pageerror', error => problems.push(`${person.role} pageerror: ${error.message}`))
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
const menu = page => page.getByRole('listbox', { name: 'Insert' })
const editorText = page => page.evaluate(() => document.querySelector('.cm-content').cmView.view.state.doc.toString())
// Puts the cursor on a fresh empty line just above \end{document} (short lines only after this, so End is the line end).
async function freshLine(page) {
  await page.locator('.cm-content').first().click()
  await page.keyboard.press('Control+End'); await page.keyboard.press('Home')
  await page.keyboard.press('Enter'); await page.keyboard.press('ArrowUp')
}

try {
  const pro = fixture.people.find(person => person.role === 'editor-pro'), reader = fixture.people.find(person => person.role === 'admin')
  const owner = await signIn(pro), page = owner.page
  const projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Slash fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()

  await freshLine(page)
  await page.keyboard.type('/')
  await menu(page).waitFor()
  assert.ok(await menu(page).getByRole('option', { name: 'Section', exact: true }).count(), 'Section is offered')
  step('"/" at a line start opens the Insert list')

  await page.keyboard.type('tab')
  assert.equal(await menu(page).getByRole('option').first().textContent(), 'Table')
  await page.keyboard.press('Enter')
  await menu(page).waitFor({ state: 'hidden' })
  let text = await editorText(page)
  assert.match(text, /\\begin\{table\}\[htbp\]/)
  assert.doesNotMatch(text, /\/tab/)
  step('"/tab" then Enter inserts a table and leaves no "/tab"')

  await page.keyboard.press('Control+z')
  text = await editorText(page)
  assert.doesNotMatch(text, /\\begin\{table\}\[htbp\]/)
  assert.match(text, /\n\/tab\n/)
  step('one Undo puts "/tab" back')

  await page.keyboard.press('End'); await page.keyboard.press('Enter')
  await page.keyboard.type('/sec')
  await menu(page).waitFor()
  await page.keyboard.press('Escape')
  await menu(page).waitFor({ state: 'hidden' })
  assert.match(await editorText(page), /\n\/sec\n/)
  await page.keyboard.type('t')
  await page.waitForTimeout(200)
  assert.equal(await menu(page).count(), 0, 'Escape keeps the menu closed for that slash')
  step('Escape closes the list and leaves "/sec" as typed')

  await page.keyboard.press('End'); await page.keyboard.press('Enter')
  await page.keyboard.type('a/b')
  await page.waitForTimeout(200)
  assert.equal(await menu(page).count(), 0)
  await page.keyboard.press('Enter'); await page.keyboard.type('% note /sec')
  await page.waitForTimeout(200)
  assert.equal(await menu(page).count(), 0)
  step('"a/b" and a slash in a comment open nothing')

  // Mid-sentence, Enter is still a new line ("and /n" then Enter); Tab would run the command. In $...$ nothing opens.
  const lists = async () => (await editorText(page)).split('\\begin{enumerate}').length
  const before = await lists()
  await page.keyboard.press('Enter'); await page.keyboard.type('and /n')
  await menu(page).waitFor()
  await page.keyboard.press('Enter')
  assert.match(await editorText(page), /\nand \/n\n/)
  assert.equal(await lists(), before, 'Enter mid-sentence inserts no list')
  await page.keyboard.type('$a /b')
  await page.waitForTimeout(200)
  assert.equal(await menu(page).count(), 0, 'no menu inside inline math')
  await page.keyboard.type('$')
  step('Enter after "and /n" is a new line; a slash inside $...$ opens nothing')

  await page.keyboard.press('Enter'); await page.keyboard.type('/cite')
  await menu(page).waitFor()
  await page.keyboard.press('Enter')
  assert.match(await editorText(page), /\n\\cite\{\}/)
  await page.waitForTimeout(300)
  assert.equal(await menu(page).count(), 0, 'the slash list is closed while the citation list is up')
  step('"Cite a source" types \\cite{} and the slash list stays closed')

  // The selection bar: a selected word shows Format buttons; Bold wraps it; it goes when the selection collapses.
  const bar = page.getByRole('toolbar', { name: 'Format' })
  await freshLine(page)
  await page.keyboard.type('calm word')
  await page.keyboard.press('Shift+Control+ArrowLeft')
  await bar.waitFor()
  assert.deepEqual(await bar.getByRole('button').allInnerTexts(), ['Bold', 'Italic', 'Math', 'Link', 'Comment', 'Ask the Agent'])
  await page.waitForTimeout(150)
  await bar.getByRole('button', { name: 'Bold', exact: true }).click()
  assert.match(await editorText(page), /\ncalm \\textbf\{word\}\n/)
  await page.keyboard.press('End')
  await bar.waitFor({ state: 'hidden' })
  step('selecting a word shows Bold, Italic, Math, Link, Comment, Ask the Agent; Bold wraps it; collapsing hides the bar')

  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  await page.keyboard.press('Shift+Control+ArrowLeft')
  await page.waitForTimeout(400)
  assert.equal(await bar.count(), 0, 'no selection bar at phone width')
  await page.setViewportSize({ width: 1440, height: 900 })
  step('no selection bar at 390px')

  // The short toolbar: the row keeps headings, Bold and Italic; links, citations, figures, tables, math and lists move
  // to "More" (the slash menu and the selection bar serve them), still one click away there.
  const tools = page.getByRole('toolbar', { name: 'Editor tools' })
  const row = async name => tools.locator('.ol-toolbar-layout-left').getByRole('button', { name, exact: true }).filter({ visible: true }).count()
  assert.ok(await row('Bold'), 'Bold stays in the row')
  for (const name of ['Insert link', 'Insert citation', 'Insert figure', 'Insert math']) assert.equal(await row(name), 0, name + ' leaves the row')
  await tools.getByRole('button', { name: 'More editor toolbar items' }).click()
  const more = page.locator('#popover-toolbar-overflow')
  for (const name of ['Insert link', 'Insert citation', 'Insert figure', 'Insert math']) assert.ok(await more.getByRole('button', { name, exact: true }).count() + await more.getByLabel(name, { exact: true }).count(), name + ' is in More')
  await page.keyboard.press('Escape')
  step('the editor toolbar is short: headings, Bold, Italic in the row; links, citations, figures, math and lists under More')

  // A read-only person gets no menu (the editor does not accept typing at all).
  assert.equal((await owner.context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await owner.context.request.get(base + `project/${projectId}/tokens`)).json()
  const viewer = await signIn(reader)
  assert.equal((await viewer.context.request.post(base + 'read/' + tokens.readOnly + '/grant', { headers: { 'X-CSRF-Token': viewer.csrf }, data: { confirmedByUser: true } })).status(), 200)
  await viewer.page.goto(base + 'project/' + projectId)
  await viewer.page.locator('.cm-content').first().waitFor()
  await viewer.page.locator('.cm-line').first().click()
  await viewer.page.keyboard.type('/')
  await viewer.page.waitForTimeout(300)
  assert.equal(await menu(viewer.page).count(), 0)
  await viewer.page.locator('.cm-line', { hasText: 'introduction' }).first().dblclick()
  await viewer.page.waitForTimeout(400)
  assert.equal(await viewer.page.getByRole('toolbar', { name: 'Format' }).getByRole('button', { name: 'Bold', exact: true }).count(), 0, 'no formatting for a read-only person')
  step('a read-only person gets no menu')

  await page.screenshot({ path: path.join(runtime, 'writing-slash.png') })
  assert.deepEqual(problems, [])
  console.log('SLASH NATIVE PASSED')
} catch (error) {
  for (const context of contexts) for (const p of context.pages()) await p.screenshot({ path: path.join(runtime, 'slash-failure.png') }).catch(() => {})
  throw error
} finally {
  for (const context of contexts) await context.close().catch(() => {})
  await browser.close()
}
