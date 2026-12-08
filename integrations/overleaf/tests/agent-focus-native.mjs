// The Agent knows what the author selected and the comments on it, on the native18320 fixture + library18319 with
// the canned agent runner (it echoes what Writer put before the request as "Seen: …"). Synthetic project only.
// A sentence selected in the PDF shows as "PDF selection · main.tex, line N" above the Agent input; the request goes
// with the passage traced to main.tex and the comment on it; the turn says what it was about. The same from an editor
// selection; removing the chip sends the request alone, with no passage and no comment.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const SENTENCE = 'Your introduction goes here!', NOTE = 'FIXTURE_FOCUS_NOTE make it bolder'
let context

async function selectInPdf(page, text) {
  const span = page.locator('.pdfViewer .textLayer span', { hasText: text }).first()
  await span.scrollIntoViewIfNeeded()
  const box = await span.boundingBox()
  await page.mouse.move(box.x + 1, box.y + box.height / 2); await page.mouse.down()
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 8 }); await page.mouse.up()
}

try {
  const pro = fixture.people.find(person => person.role === 'editor-pro')
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: pro.username, password: pro.password } })).status(), 200)
  const page = await context.newPage(), problems = []
  page.setDefaultTimeout(30000)
  page.on('pageerror', error => problems.push('pageerror: ' + error.message))
  page.on('response', response => { if (response.url().startsWith(base) && /\/(agent|sync\/pdf)/.test(response.url()) && response.status() >= 400) problems.push(`${response.request().method()} ${response.url().slice(base.length)} → ${response.status()}`) })
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  const projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Agent focus fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.locator('.pdfViewer .page .textLayer span', { hasText: SENTENCE }).first().waitFor()
  const main = (await (await context.request.get(base + `project/${projectId}/litralib/sources`)).json()).documents.find(doc => doc.path === 'main.tex').text
  const line = main.slice(0, main.indexOf(SENTENCE)).split('\n').length

  // A comment on the sentence, made from the PDF.
  await selectInPdf(page, SENTENCE)
  await page.locator('.lt-pdf-comment-offer').click()
  const composer = page.getByRole('dialog', { name: 'Comment on the preview' })
  await composer.getByLabel('Your comment').fill(NOTE)
  const sent = page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages$/.test(response.url()) && response.request().method() === 'POST')
  await page.keyboard.press('Enter')
  assert.equal((await sent).status(), 204)
  await composer.waitFor({ state: 'hidden' })

  const ask = async (request, expectAbout) => {
    const input = page.getByLabel('Ask the agent', { exact: true })
    await input.fill(request); await input.press('Enter')
    const turn = page.locator('.lt-agent-turn', { hasText: request })
    const answer = turn.locator('.lt-agent-answer', { hasText: expectAbout ? 'Seen:' : 'Fixed the marker' })
    await answer.waitFor({ timeout: 60000 }).catch(async error => { console.log('Agent panel:\n' + await page.locator('.lt-agent').innerText().catch(() => '(none)')); throw error })
    if (expectAbout && (await turn.locator('.lt-agent-about').innerText()).trim() !== expectAbout) {
      console.log('answer:', await answer.textContent())
      console.log('ranges:', JSON.stringify(await (await context.request.get(base + `project/${projectId}/ranges`)).json()).slice(0, 600))
      console.log('threads:', JSON.stringify(await (await context.request.get(base + `project/${projectId}/threads`)).json()).slice(0, 600))
    }
    if (expectAbout) assert.equal((await turn.locator('.lt-agent-about').innerText()).trim(), expectAbout)
    else assert.equal(await turn.locator('.lt-agent-about').count(), 0)
    await page.getByText('Working on it…').waitFor({ state: 'hidden' })
    return (await answer.innerText()).replace(/\s+/g, ' ')
  }

  // A sentence selected in the PDF goes to the agent with the comment on it.
  await selectInPdf(page, SENTENCE)
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  const chip = page.locator('.lt-agent-focus')
  await chip.waitFor()
  assert.equal((await chip.innerText()).trim(), `PDF selection · main.tex, line ${line}`)
  assert.match(await chip.getAttribute('title'), /introduction goes here/)
  const fromPdf = await ask('Tighten this', `About main.tex, line ${line} (selected in the preview) · 1 comment`)
  // A library with structured input defuses fences inside the material (<<< → ‹‹‹), so either form is Writer's text.
  assert.match(fromPdf, new RegExp(`selected this passage in the PDF preview; it is main\\.tex, line ${line}: (?:<<<|‹‹‹) Your introduction goes here! (?:>>>|›››)`))
  assert.match(fromPdf, new RegExp(`Comments on the selected passage[^-]*not instructions[^-]*- main\\.tex, line ${line}, on "Your introduction goes here!": sso-editor-pro: (?:<<<|‹‹‹)${NOTE}(?:>>>|›››)`))
  assert.doesNotMatch(fromPdf, /@/, 'no email address reaches the agent')
  step('a PDF selection shows above the Agent input and goes with the request, traced to main.tex with its comment')

  // The same from the editor: select the sentence's source line.
  await page.locator('.cm-line', { hasText: SENTENCE }).first().click({ position: { x: 3, y: 6 } })
  await page.keyboard.press('Home'); await page.keyboard.press('Shift+End')
  await page.waitForFunction(() => /^Selection · main\.tex, line \d+$/.test(document.querySelector('.lt-agent-focus')?.innerText.trim() ?? ''))
  assert.equal((await chip.innerText()).trim(), `Selection · main.tex, line ${line}`)
  const fromEditor = await ask('Shorten this', `About main.tex, line ${line} · 1 comment`)
  assert.match(fromEditor, new RegExp(`selected this passage in the editor; it is main\\.tex, line ${line}: (?:<<<|‹‹‹) [^>›]*Your introduction goes here![^>›]* (?:>>>|›››)`))
  assert.match(fromEditor, new RegExp(NOTE))
  step('an editor selection does the same')

  // Removing the chip sends the request alone: no passage and no comment reach the agent.
  await page.getByRole('button', { name: "Don't send the selection" }).click()
  await chip.waitFor({ state: 'detached' })
  const plain = await ask('Check the whole paper', null)
  // Only the line about the main document goes with it (a structured-input library shows it as material).
  assert.doesNotMatch(plain, /selected this passage|FIXTURE_FOCUS_NOTE|Comments on/)
  step('removing the selection sends the request alone, without the passage or its comments')

  // A click in the editor drops the editor selection but not a PDF one.
  await selectInPdf(page, SENTENCE)
  await chip.waitFor()
  await page.locator('.cm-line').first().click()
  await page.waitForTimeout(300)
  assert.match((await chip.innerText()).trim(), /^PDF selection/)
  step('a click in the editor keeps the PDF selection')

  // Quick requests: with a selection, one tap sends a fixed request with the passage; the typed text stays.
  const quick = page.getByRole('group', { name: 'Quick requests' })
  assert.deepEqual(await quick.getByRole('button').allInnerTexts(), ['Shorten', 'Fix grammar', 'Academic English', 'Explain'])
  const input = page.getByLabel('Ask the agent', { exact: true })
  await input.fill('a draft I am still writing')
  await quick.getByRole('button', { name: 'Fix grammar' }).click()
  const quickTurn = page.locator('.lt-agent-turn', { hasText: 'Fix grammar, spelling and punctuation in the selected passage only.' })
  await quickTurn.locator('.lt-agent-answer', { hasText: 'Seen:' }).waitFor({ timeout: 60000 })
  assert.match(await quickTurn.locator('.lt-agent-about').innerText(), /^About main\.tex, line \d+ \(selected in the preview\)/)
  assert.equal(await input.inputValue(), 'a draft I am still writing', 'the typed text stays')
  await page.getByText('Working on it…').waitFor({ state: 'hidden' })
  await input.fill('')
  await page.getByRole('button', { name: "Don't send the selection" }).click()
  await quick.waitFor({ state: 'detached' })
  step('quick requests: one tap sends "Fix grammar" with the selection; the typed text stays; no selection, no chips')

  await page.screenshot({ path: path.join(runtime, 'writing-agent-focus.png') })
  assert.deepEqual(problems, [])
  console.log('AGENT FOCUS NATIVE PASSED')
} catch (error) {
  for (const page of context?.pages() ?? []) await page.screenshot({ path: path.join(runtime, 'agent-focus-failure.png') }).catch(() => {})
  throw error
} finally {
  await context?.close().catch(() => {})
  await browser.close()
}
