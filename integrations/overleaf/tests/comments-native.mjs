// Comments on the native18320 fixture (synthetic project only; module/comments, comments-patches.mjs). Two people in
// two browsers: the owner adds a comment from the "Add comment" control, the other person (joined by the edit link)
// sees it arrive live, replies, edits the reply; the owner resolves the thread, re-opens it, and both see it survive
// a reload; a comment in a second file shows in Overview; deleting the thread removes it for both. A read-only link
// user sees no comments and cannot post one. No track-changes switch or upgrade prompt shows anywhere.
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
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => problems.push(`${person.role} pageerror: ${error.message}`))
  page.on('response', response => {
    const url = response.url()
    if (url.startsWith(base) && /\/(threads|ranges|thread\/|changes\/users|track_changes)/.test(url) && response.status() >= 400 && !page.expectRefusal)
      problems.push(`${person.role} ${response.request().method()} ${url.slice(base.length)} → ${response.status()}`)
  })
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  return { context, page, csrf, person }
}
async function open(session, projectId, readOnly = false) {
  await session.page.goto(base + 'project/' + projectId)
  await session.page.locator(readOnly ? '.cm-content' : '.cm-content[contenteditable="true"]').first().waitFor()
}
async function join(session, link, read) {
  const response = await session.context.request.post(base + (read ? 'read/' : '') + link + '/grant', { headers: { 'X-CSRF-Token': session.csrf }, data: { confirmedByUser: true } })
  assert.equal(response.status(), 200, 'join by link')
}
const panel = page => page.locator('.review-panel-container, .review-panel').first()
async function showComments(page) {
  const button = page.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true })
  if (await button.count()) await button.click()
  await page.locator('.review-panel-entry, .review-panel-empty-state').first().waitFor()
}
async function selectWords(page, text) {
  const line = page.locator('.cm-line', { hasText: text }).first()
  await line.scrollIntoViewIfNeeded()
  const box = await line.boundingBox()
  await page.mouse.move(box.x + 4, box.y + box.height / 2); await page.mouse.down()
  await page.mouse.move(box.x + Math.min(box.width - 4, 160), box.y + box.height / 2, { steps: 6 }); await page.mouse.up()
}
async function addComment(page, lineText, content, shortcut = false) {
  await selectWords(page, lineText)
  if (shortcut) await page.keyboard.press('Control+Shift+C')
  else { const add = page.getByRole('toolbar', { name: 'Format' }).getByRole('button', { name: 'Comment', exact: true }); await add.waitFor(); await add.click() }
  // Overleaf's comment boxes are small CodeMirror editors labelled with their placeholder.
  const box = page.getByLabel(/Add your comment here|Comment or mention/).first()
  await box.click(); await page.keyboard.type(content)
  const sent = page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages$/.test(response.url()) && response.request().method() === 'POST')
  await page.locator('.review-panel-entry').getByRole('button', { name: 'Comment', exact: true }).click()
  assert.equal((await sent).status(), 204, 'comment stored')
}

try {
  const pro = fixture.people.find(person => person.role === 'editor-pro'), editor = fixture.people.find(person => person.role === 'editor'), reader = fixture.people.find(person => person.role === 'admin')
  const owner = await signIn(pro)
  const projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Comments fixture', template: 'example' } })).json()).project_id
  assert.equal((await owner.context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await owner.context.request.get(base + `project/${projectId}/tokens`)).json()
  const other = await signIn(editor); await join(other, tokens.readAndWrite, false)
  await open(owner, projectId); await open(other, projectId)

  // The titlebar has Comments; nothing about tracked changes or upgrades shows.
  for (const { page } of [owner, other]) {
    assert.equal(await page.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true }).count(), 1)
    const offers = await page.evaluate(() => [...document.querySelectorAll('body *')].filter(element => {
      const own = [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join('') + (element.getAttribute('aria-label') || '')
      const box = element.getBoundingClientRect()
      // The example project's own text (an outline heading mentions track changes) is not a control.
      if (element.closest('.cm-editor, .outline-container, .outline-pane, [role="tree"]')) return false
      return /Reviewing|Suggest edits|Upgrade|track changes/i.test(own) && box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden'
    }).map(element => element.outerHTML.slice(0, 160)))
    assert.deepEqual(offers, [], 'no track-changes controls')
  }
  await showComments(owner.page); await showComments(other.page)
  // The empty panel says how to add a comment.
  await owner.page.getByText('Select text in the editor, then choose Add comment or press Ctrl+Shift+C.').waitFor()
  assert.equal(await owner.page.locator('.review-panel-header').getByText('Comments', { exact: true }).count(), 1)
  step('Comments button in the titlebar; no track-changes switch or upgrade prompt')

  // Add from the selection; the other person sees it arrive.
  await addComment(owner.page, 'documentclass', 'FIXTURE_COMMENT one')
  await other.page.getByText('FIXTURE_COMMENT one').waitFor()
  assert.ok(await owner.page.locator('.ol-cm-change-c, .ol-cm-comment, [class*="comment-highlight"]').count() > 0, 'the commented text is highlighted')
  step('a comment added from the selection appears live for the other person')

  // Reply, then edit the reply (author only).
  const reply = other.page.locator('.review-panel-entry', { hasText: 'FIXTURE_COMMENT one' }).getByLabel('Reply', { exact: true })
  await reply.click(); await other.page.keyboard.type('FIXTURE_REPLY'); await other.page.keyboard.press('Enter')
  await owner.page.getByText('FIXTURE_REPLY').waitFor()
  const entry = other.page.locator('.review-panel-entry', { hasText: 'FIXTURE_REPLY' })
  await entry.locator('.review-panel-comment-wrapper, .review-panel-message', { hasText: 'FIXTURE_REPLY' }).last().hover()
  await entry.getByRole('button', { name: 'More options' }).last().click()
  await other.page.getByRole('menuitem', { name: 'Edit' }).click()
  const editing = entry.locator('.review-panel-comment-edit .cm-content').first()
  await editing.click(); await other.page.keyboard.press('End'); await other.page.keyboard.type(' edited'); await other.page.keyboard.press('Enter')
  await owner.page.getByText('FIXTURE_REPLY edited').waitFor()
  step('a reply and its edit reach the owner live')

  // Its author deletes the reply alone; the thread stays. (Editors use the delete-any-message route; own-messages is
  // the Reviewer role's, which Writer does not offer.)
  const ownDeleted = other.page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages\/[0-9a-f]{24}$/.test(response.url()) && response.request().method() === 'DELETE')
  await entry.locator('.review-panel-comment-wrapper, .review-panel-message', { hasText: 'FIXTURE_REPLY edited' }).last().hover()
  await entry.getByRole('button', { name: 'More options' }).last().click()
  await other.page.getByRole('menuitem', { name: 'Delete' }).click()
  await other.page.locator('.modal').getByRole('button', { name: 'Delete' }).click()
  assert.equal((await ownDeleted).status(), 204)
  await owner.page.getByText('FIXTURE_REPLY edited').waitFor({ state: 'hidden' })
  await owner.page.getByText('FIXTURE_COMMENT one').waitFor()
  step('the author deletes their reply; it goes for both and the thread stays')

  // Resolve (owner), see it in Resolved comments, re-open; both survive a reload.
  const resolved = owner.page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/resolve$/.test(response.url()))
  await owner.page.locator('.review-panel-entry', { hasText: 'FIXTURE_COMMENT one' }).getByRole('button', { name: 'Resolve comment' }).click()
  assert.equal((await resolved).status(), 204)
  await other.page.getByText('FIXTURE_COMMENT one').waitFor({ state: 'hidden' })
  await owner.page.reload(); await owner.page.locator('.cm-content[contenteditable="true"]').first().waitFor(); await showComments(owner.page)
  assert.equal(await owner.page.locator('.review-panel-entry', { hasText: 'FIXTURE_COMMENT one' }).count(), 0, 'stays resolved after reload')
  await owner.page.getByRole('button', { name: 'Resolved comments' }).click()
  const thread = owner.page.locator('.resolved-comment, .review-panel-resolved-thread, [class*="resolved-comment"]', { hasText: 'FIXTURE_COMMENT one' }).first()
  await thread.waitFor()
  await thread.getByRole('button', { name: 'Re-open' }).click()
  await other.page.getByText('FIXTURE_COMMENT one').waitFor()
  await owner.page.keyboard.press('Escape')
  step('resolve hides the thread for both and survives a reload; Re-open brings it back')

  // A second file: its comment shows in Overview from either file.
  await owner.page.getByRole('treeitem', { name: 'sample.bib' }).click()
  // A BibTeX entry line, not the reply box whose placeholder also names @Agent.
  await owner.page.locator('.cm-line', { hasText: /^@\w+\{/ }).first().waitFor()
  await addComment(owner.page, /^@\w+\{/, 'FIXTURE_COMMENT bib', true)
  await owner.page.getByRole('treeitem', { name: 'main.tex' }).click()
  await other.page.getByRole('tab', { name: 'Overview' }).click()
  await other.page.getByText('FIXTURE_COMMENT bib').waitFor()
  await other.page.getByText('FIXTURE_COMMENT one').waitFor()
  await other.page.getByRole('tab', { name: 'Current file' }).click()
  step('a comment added with Ctrl+Shift+C in sample.bib shows in Overview with the main.tex one')

  // Delete the first thread (owner): gone for both, also after a reload.
  const first = owner.page.locator('.review-panel-entry', { hasText: 'FIXTURE_COMMENT one' })
  await first.locator('.review-panel-message, .review-panel-comment-wrapper').first().hover()
  await first.getByRole('button', { name: 'More options' }).first().click()
  await owner.page.getByRole('menuitem', { name: 'Delete' }).click()
  const deleted = owner.page.waitForResponse(response => /\/doc\/[0-9a-f]{24}\/thread\/[0-9a-f]{24}$/.test(response.url()) && response.request().method() === 'DELETE')
  await owner.page.locator('.modal').getByRole('button', { name: 'Delete' }).click()
  assert.equal((await deleted).status(), 204)
  await other.page.getByText('FIXTURE_COMMENT one').waitFor({ state: 'hidden' })
  await other.page.reload(); await other.page.locator('.cm-content[contenteditable="true"]').first().waitFor(); await showComments(other.page)
  await other.page.getByRole('tab', { name: 'Overview' }).click()
  await other.page.getByText('FIXTURE_COMMENT bib').waitFor()
  assert.equal(await other.page.getByText('FIXTURE_COMMENT one').count(), 0)
  step('deleting a thread removes it for both, also after a reload')

  // Project history took every comment change: History lists the paper's versions without an error.
  const updates = await owner.context.request.get(base + `project/${projectId}/updates?min_count=10`)
  assert.equal(updates.status(), 200, 'project history answers')
  { await owner.page.locator('.lt-titlebar').getByRole('button', { name: 'More', exact: true }).click(); await owner.page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'History', exact: true }).click() }
  await owner.page.locator('.history-react .change-list .history-version-details').first().waitFor()
  assert.equal(await owner.page.locator('.history-react').getByText(/something went wrong|error/i).count(), 0)
  await owner.page.getByRole('button', { name: 'Back to editor' }).click()
  await owner.page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  step('History opens on the commented project with its versions and no error')

  // Read-only link: no comments, no posting.
  const viewer = await signIn(reader); await join(viewer, tokens.readOnly, true)
  viewer.page.expectRefusal = true
  await open(viewer, projectId, true)
  assert.deepEqual(await (await viewer.context.request.get(base + `project/${projectId}/threads`)).json(), {})
  assert.deepEqual(await (await viewer.context.request.get(base + `project/${projectId}/ranges`)).json(), [])
  const refused = await viewer.context.request.post(base + `project/${projectId}/thread/${'a'.repeat(24)}/messages`, { headers: { 'X-CSRF-Token': viewer.csrf }, data: { content: 'nope' } })
  assert.ok([403, 404].includes(refused.status()), 'a read-only link user cannot comment: ' + refused.status())
  assert.equal(await viewer.page.getByText('FIXTURE_COMMENT bib').count(), 0)
  assert.equal(await viewer.page.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true }).count(), 0)
  step('a read-only link user sees no comments, no Comments button, and cannot post one')

  await owner.page.screenshot({ path: path.join(runtime, 'writing-comments.png') })
  assert.deepEqual(problems, [])
  console.log('comments-native PASSED')
} catch (error) {
  for (const [index, context] of contexts.entries()) for (const page of context.pages()) await page.screenshot({ path: path.join(runtime, `comments-failure-${index}.png`) }).catch(() => {})
  if (problems.length) console.log('problems:', problems)
  throw error
} finally {
  for (const context of contexts) await context.close().catch(() => {})
  await browser.close()
}
