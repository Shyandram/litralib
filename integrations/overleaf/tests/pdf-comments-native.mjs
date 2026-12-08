// Comments on the PDF on the native18320 fixture (synthetic project only; shell/pdf-comments.jsx,
// pdf-comment-bridge.jsx). The owner selects a sentence in the PDF preview, writes a comment on the PDF, and it becomes
// a comment on that sentence in main.tex (SyncTeX finds the line, the words are matched in it); the other person sees
// it live in the Comments panel. A pin marks it in the PDF margin beside the sentence; it opens the thread, which shows
// a reply and leads to the editor; resolving removes the pin. A read-only link user gets no Comment offer.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const contexts = [], problems = [], seen = []
const SENTENCE = 'Your introduction goes here!'

async function signIn(person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }); contexts.push(context)
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  page.on('pageerror', error => problems.push(`${person.role} pageerror: ${error.message}`))
  page.on('response', response => {
    const url = response.url()
    if (/\/(ranges|sync\/code|litralib\/sources)/.test(url)) seen.push(`${person.role} ${url.slice(base.length, base.length + 110)} ${response.status()}`)
    if (url.startsWith(base) && /\/(threads|ranges|thread\/|sync\/(pdf|code)|litralib\/sources)/.test(url) && response.status() >= 400)
      problems.push(`${person.role} ${response.request().method()} ${url.slice(base.length, base.length + 90)} → ${response.status()}`)
  })
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content'), person }
}
async function open(session, projectId, readOnly = false) {
  await session.page.goto(base + 'project/' + projectId)
  await session.page.locator(readOnly ? '.cm-content' : '.cm-content[contenteditable="true"]').first().waitFor()
  await session.page.locator('.pdfViewer .page .textLayer span', { hasText: SENTENCE }).first().waitFor()
}
async function selectInPdf(page, text) {
  const span = page.locator('.pdfViewer .textLayer span', { hasText: text }).first()
  await span.scrollIntoViewIfNeeded()
  const box = await span.boundingBox()
  await page.mouse.move(box.x + 1, box.y + box.height / 2); await page.mouse.down()
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 8 }); await page.mouse.up()
  return box
}

try {
  const pro = fixture.people.find(person => person.role === 'editor-pro'), editor = fixture.people.find(person => person.role === 'editor'), admin = fixture.people.find(person => person.role === 'admin')
  const owner = await signIn(pro)
  const projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'PDF comments fixture', template: 'example' } })).json()).project_id
  assert.equal((await owner.context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await owner.context.request.get(base + `project/${projectId}/tokens`)).json()
  const other = await signIn(editor)
  assert.equal((await other.context.request.post(base + tokens.readAndWrite + '/grant', { headers: { 'X-CSRF-Token': other.csrf }, data: { confirmedByUser: true } })).status(), 200)
  await open(owner, projectId); await open(other, projectId)

  // Escape drops a started comment without adding anything.
  await selectInPdf(owner.page, SENTENCE)
  await owner.page.locator('.lt-pdf-comment-offer').click()
  await owner.page.getByRole('dialog', { name: 'Comment on the preview' }).waitFor()
  await owner.page.keyboard.press('Escape')
  await owner.page.getByRole('dialog', { name: 'Comment on the preview' }).waitFor({ state: 'hidden' })
  step('a selection in the PDF offers Comment; Escape cancels')

  // Comment on the preview: it lands on the sentence in main.tex and reaches the other person live.
  const textBox = await selectInPdf(owner.page, SENTENCE)
  await owner.page.locator('.lt-pdf-comment-offer').click()
  const composer = owner.page.getByRole('dialog', { name: 'Comment on the preview' })
  assert.match(await composer.locator('blockquote').textContent(), /introduction goes here/)
  await composer.getByLabel('Your comment').fill('FIXTURE_PDF_COMMENT tighten this')
  const sent = owner.page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages$/.test(response.url()) && response.request().method() === 'POST')
  await owner.page.keyboard.press('Enter')
  assert.equal((await sent).status(), 204)
  await composer.waitFor({ state: 'hidden' })
  await other.page.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true }).click()
  await other.page.getByText('FIXTURE_PDF_COMMENT tighten this').waitFor()
  await owner.page.getByText('FIXTURE_PDF_COMMENT tighten this').waitFor()
  const ranges = await (await owner.context.request.get(base + `project/${projectId}/ranges`)).json()
  const quoted = ranges.flatMap(doc => doc.ranges?.comments || []).map(comment => comment.op.c)
  assert.deepEqual(quoted, ['Your introduction goes here!'], 'the comment covers the selected sentence in the source')
  step('the PDF comment becomes a comment on that sentence in main.tex and appears live for the other person')

  // A pin in the margin beside the sentence, for both.
  for (const { page } of [owner, other]) {
    const pin = page.locator('.pdfViewer .page .lt-pdf-pin').first()
    await pin.waitFor()
    const pinBox = await pin.boundingBox(), sentenceBox = await page.locator('.pdfViewer .textLayer span', { hasText: SENTENCE }).first().boundingBox()
    assert.ok(Math.abs(pinBox.y + pinBox.height / 2 - (sentenceBox.y + sentenceBox.height / 2)) < 24, `pin beside the sentence (${pinBox.y} vs ${sentenceBox.y})`)
    assert.ok(pinBox.x > sentenceBox.x + sentenceBox.width, 'pin in the right margin')
  }
  assert.ok(textBox)
  await owner.page.screenshot({ path: path.join(runtime, 'writing-pdf-comment-pin.png') })
  step('a pin marks the comment in the PDF margin beside the sentence, for both people')

  // The other person replies in the panel; the pin's card shows the thread and leads to the editor.
  const reply = other.page.locator('.review-panel-entry', { hasText: 'FIXTURE_PDF_COMMENT' }).getByLabel('Reply', { exact: true })
  await reply.click(); await other.page.keyboard.type('FIXTURE_PDF_REPLY'); await other.page.keyboard.press('Enter')
  await owner.page.getByText('FIXTURE_PDF_REPLY').first().waitFor()
  await owner.page.locator('.lt-titlebar').getByRole('button', { name: 'Hide comments', exact: true }).click()
  await owner.page.locator('.pdfViewer .lt-pdf-pin').first().click()
  const card = owner.page.getByRole('dialog', { name: 'Comments here' })
  await card.getByText('FIXTURE_PDF_COMMENT tighten this').waitFor()
  await card.getByText('FIXTURE_PDF_REPLY').waitFor()
  await card.getByRole('button', { name: 'Show in editor' }).click()
  await card.waitFor({ state: 'hidden' })
  await owner.page.locator('.lt-titlebar').getByRole('button', { name: 'Hide comments', exact: true }).waitFor()
  await owner.page.locator('.review-panel-entry', { hasText: 'FIXTURE_PDF_COMMENT' }).waitFor()
  step('the pin opens the thread with its reply; "Show in editor" opens it in the Comments panel')

  // Resolving removes the pin.
  await owner.page.locator('.review-panel-entry', { hasText: 'FIXTURE_PDF_COMMENT' }).getByRole('button', { name: 'Resolve comment' }).click()
  await owner.page.locator('.pdfViewer .lt-pdf-pin').waitFor({ state: 'detached' })
  await other.page.locator('.pdfViewer .lt-pdf-pin').waitFor({ state: 'detached' })
  step('resolving the comment removes its pin for both')

  // A read-only link user is offered no comment on the PDF.
  const reader = await signIn(admin)
  assert.equal((await reader.context.request.post(base + 'read/' + tokens.readOnly + '/grant', { headers: { 'X-CSRF-Token': reader.csrf }, data: { confirmedByUser: true } })).status(), 200)
  await open(reader, projectId, true)
  await selectInPdf(reader.page, SENTENCE)
  await reader.page.waitForTimeout(500)
  assert.equal(await reader.page.locator('.lt-pdf-comment-offer').count(), 0)
  assert.equal(await reader.page.locator('.lt-pdf-pin').count(), 0)
  step('a read-only link user gets no Comment offer and no pins')

  await owner.page.screenshot({ path: path.join(runtime, 'writing-pdf-comments.png') })
  assert.deepEqual(problems, [])
  console.log('PDF COMMENTS NATIVE PASSED')
} catch (error) {
  for (const [index, context] of contexts.entries()) for (const page of context.pages()) await page.screenshot({ path: path.join(runtime, `pdf-comments-failure-${index}.png`) }).catch(() => {})
  if (problems.length) console.log('problems:', problems)
  console.log('requests:', seen)
  throw error
} finally {
  for (const context of contexts) await context.close().catch(() => {})
  await browser.close()
}
