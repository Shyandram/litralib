// Move sections in the Outline (writer-feel Release 7), on the native18320 fixture. Synthetic project; no model.
// Drag a heading above another: the section moves with its subsections, as one Undo. Alt+ArrowDown / Alt+ArrowUp on a
// focused heading, or Move down / Move up from its right-click menu, move it past its neighbour. Another person sees the
// new order; a read-only person gets no drag and no Move. (Refusing a section that holds an open Agent review place is
// covered by tests/move-section.test.mjs.)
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
const editorText = page => page.evaluate(() => document.querySelector('.cm-content').cmView.view.state.doc.toString())
const headings = text => [...text.matchAll(/\\(section|subsection)\{([^}]*)\}/g)].map(match => match[2])
const until = async (check, message, timeout = 15000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 150)) } throw new Error(message) }
const SOURCE = ['\\documentclass{article}', '\\begin{document}', '\\section{Intro}', 'Intro text.', '\\section{Method}', 'Method text.', '\\subsection{Data}', 'Data text.', '\\section{Results}', 'Results text.', '\\end{document}', ''].join('\n')
const row = (page, title) => page.locator('.outline-item[data-line]').filter({ has: page.locator(':scope > .outline-item-row .outline-item-link', { hasText: new RegExp('^' + title + '$') }) }).first()
// The Outline follows the text after a short debounce: wait until every row's line matches the text before using it.
const settled = page => until(() => page.evaluate(() => {
  const lines = document.querySelector('.cm-content').cmView.view.state.doc.toString().split('\n')
  const rows = [...document.querySelectorAll('.outline-item[data-line]')]
  return rows.length > 0 && rows.every(row => (lines[Number(row.dataset.line) - 1] || '').includes('{' + row.getAttribute('aria-label') + '}'))
}), 'the Outline did not catch up with the text')
// A comment on a line (Overleaf's review panel): select the line's start, Comment in the Format bar, type, send.
async function addComment(page, lineText, content) {
  const line = page.locator('.cm-line', { hasText: lineText }).first()
  const box = await line.boundingBox()
  await page.mouse.move(box.x + 4, box.y + box.height / 2); await page.mouse.down()
  await page.mouse.move(box.x + Math.min(box.width - 4, 160), box.y + box.height / 2, { steps: 6 }); await page.mouse.up()
  const add = page.getByRole('toolbar', { name: 'Format' }).getByRole('button', { name: 'Comment', exact: true }); await add.waitFor(); await add.click()
  const input = page.getByLabel(/Add your comment here|Comment or mention/).first()
  await input.click(); await page.keyboard.type(content)
  const sent = page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages$/.test(response.url()) && response.request().method() === 'POST')
  await page.locator('.review-panel-entry').getByRole('button', { name: 'Comment', exact: true }).click()
  assert.equal((await sent).status(), 204, 'comment stored')
}
const link = (page, title) => row(page, title).locator(':scope > .outline-item-row .outline-item-link')

try {
  const pro = fixture.people.find(person => person.role === 'editor-pro'), reader = fixture.people.find(person => person.role === 'admin')
  const owner = await signIn(pro), page = owner.page
  const projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Move sections fixture', template: 'none' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.evaluate(text => { const view = document.querySelector('.cm-content').cmView.view; view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }) }, SOURCE)
  await page.getByRole('tab', { name: 'Outline', exact: true }).click()
  await row(page, 'Results').waitFor()
  step('the Outline lists Intro, Method (Data), Results')

  // Drag Method above Intro: Data travels with it; one Undo puts it back.
  assert.equal(await row(page, 'Method').locator(':scope > .outline-item-row').getAttribute('draggable'), 'true')
  await row(page, 'Method').locator(':scope > .outline-item-row').dragTo(row(page, 'Intro').locator(':scope > .outline-item-row'))
  await until(async () => headings(await editorText(page)).join() === 'Method,Data,Intro,Results', 'Method did not move above Intro')
  step('dragging Method above Intro moves it with its subsection')
  await page.locator('.cm-content').first().click()
  await page.keyboard.press('Control+z')
  await until(async () => (await editorText(page)) === SOURCE, 'one Undo did not restore the order')
  step('one Undo restores the order')

  // Keyboard: Alt+ArrowDown on Intro moves it below Method.
  await settled(page)
  await link(page, 'Intro').focus()
  await page.keyboard.press('Alt+ArrowDown')
  await until(async () => headings(await editorText(page)).join() === 'Method,Data,Intro,Results', 'Alt+ArrowDown did not move Intro')
  step('Alt+ArrowDown moves a section past its next neighbour')
  // Right-click menu: Move up on Intro puts it back first.
  await settled(page)
  await link(page, 'Intro').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move up', exact: true }).click()
  await until(async () => headings(await editorText(page)).join() === 'Intro,Method,Data,Results', 'Move up did not move Intro')
  // Moving the last section down says so and changes nothing.
  await settled(page)
  await link(page, 'Results').focus()
  await page.keyboard.press('Alt+ArrowDown')
  await page.locator('.lt-outline-status').filter({ hasText: 'already' }).waitFor()
  assert.equal(await editorText(page), SOURCE)
  step('Move up from the row menu; the last section cannot go further down and says so')

  // A comment on Method's text travels with Method (and is still there after a reload).
  const highlighted = () => page.locator('.cm-line', { hasText: 'Method text.' }).locator('.ol-cm-change-c, .ol-cm-comment, [class*="comment-highlight"]')
  await addComment(page, 'Method text.', 'Check this method.')
  await until(async () => (await highlighted().count()) > 0, 'the comment is not shown')
  await settled(page)
  await link(page, 'Method').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await until(async () => headings(await editorText(page)).join() === 'Method,Data,Intro,Results', 'Alt+ArrowUp did not move Method')
  await until(async () => (await highlighted().count()) > 0, 'the comment did not travel with Method')
  await page.waitForTimeout(1500)
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await until(async () => (await highlighted().count()) > 0, 'the comment is not on Method after a reload')
  await page.getByRole('tab', { name: 'Outline', exact: true }).click()
  await row(page, 'Intro').waitFor(); await settled(page)
  await link(page, 'Intro').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await until(async () => headings(await editorText(page)).join() === 'Intro,Method,Data,Results', 'Alt+ArrowUp did not move Intro back')
  step('a comment thread on a section travels with it, and stays after a reload')

  // Focus follows the moved heading, so pressing again moves the same section further (and back).
  await settled(page)
  await link(page, 'Intro').focus()
  const focusedOn = line => page.evaluate(line => document.activeElement?.closest('.outline-item')?.getAttribute('aria-label') === 'Intro' && document.activeElement.closest('.outline-item').dataset.line === line, line)
  await page.keyboard.press('Alt+ArrowDown')
  await until(async () => headings(await editorText(page)).join() === 'Method,Data,Intro,Results', 'Alt+ArrowDown did not move Intro')
  await until(() => focusedOn('7'), 'focus did not follow Intro to its new row')
  await page.keyboard.press('Alt+ArrowDown')
  await until(async () => headings(await editorText(page)).join() === 'Method,Data,Results,Intro', 'a second Alt+ArrowDown did not move Intro again')
  await until(() => focusedOn('9'), 'focus did not follow Intro again')
  await page.keyboard.press('Alt+ArrowUp')
  await until(async () => headings(await editorText(page)).join() === 'Method,Data,Intro,Results', 'Alt+ArrowUp did not bring Intro back')
  await until(() => focusedOn('7'), 'focus did not follow Intro back')
  await page.keyboard.press('Alt+ArrowUp')
  await until(async () => headings(await editorText(page)).join() === 'Intro,Method,Data,Results', 'a second Alt+ArrowUp did not bring Intro first')
  step('focus follows the moved heading: Alt+ArrowDown twice moves it two places, Alt+ArrowUp twice brings it back')

  // Another person (read-only) sees the new order and gets no drag and no Move.
  await settled(page)
  await link(page, 'Results').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await until(async () => headings(await editorText(page)).join() === 'Intro,Results,Method,Data', 'Alt+ArrowUp did not move Results')
  assert.equal((await owner.context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await owner.context.request.get(base + `project/${projectId}/tokens`)).json()
  const viewer = await signIn(reader)
  assert.equal((await viewer.context.request.post(base + 'read/' + tokens.readOnly + '/grant', { headers: { 'X-CSRF-Token': viewer.csrf }, data: { confirmedByUser: true } })).status(), 200)
  await viewer.page.goto(base + 'project/' + projectId)
  await viewer.page.locator('.cm-content').first().waitFor()
  await until(async () => headings(await editorText(viewer.page)).join() === 'Intro,Results,Method,Data', 'the other person does not see the new order')
  await viewer.page.getByRole('tab', { name: 'Outline', exact: true }).click()
  await row(viewer.page, 'Method').waitFor()
  await settled(viewer.page)
  assert.notEqual(await row(viewer.page, 'Method').locator(':scope > .outline-item-row').getAttribute('draggable'), 'true')
  await link(viewer.page, 'Method').click({ button: 'right' })
  await viewer.page.waitForTimeout(300)
  assert.equal(await viewer.page.getByRole('menuitem', { name: 'Move up', exact: true }).count(), 0)
  await link(viewer.page, 'Method').focus()
  await viewer.page.keyboard.press('Alt+ArrowUp')
  await viewer.page.waitForTimeout(500)
  assert.equal(headings(await editorText(viewer.page)).join(), 'Intro,Results,Method,Data')
  step('a read-only person sees the new order, with no drag and no Move')

  await page.screenshot({ path: path.join(runtime, 'writing-move-sections.png') })
  assert.deepEqual(problems, [])
  console.log('MOVE SECTIONS NATIVE PASSED')
} catch (error) {
  for (const context of contexts) for (const p of context.pages()) await p.screenshot({ path: path.join(runtime, 'move-sections-failure.png') }).catch(() => {})
  throw error
} finally {
  for (const context of contexts) await context.close().catch(() => {})
  await browser.close()
}
