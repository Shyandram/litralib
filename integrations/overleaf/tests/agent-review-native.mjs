// The Agent's changes marked in the editor (docs/superpowers/specs/2026-11-11-agent-inline-review-design.md) on the
// actual native18320 fixture + disposable library18319 with its canned agent runner (no model; it turns every
// FIXTURE_AGENT_TYPO into FIXTURE_AGENT_FIXED). An Editor Pro asks the Agent to fix three markers:
// - three places are marked: the old word struck through in a widget, the new one on green, a bar with the count;
//   none of the struck text is in the saved file;
// - Keep leaves the text and drops the marks; Revert restores the exact old text and Ctrl+Z brings the new one back;
// - after a reload the undecided place is still marked; a collaborator sees no marks;
// - Keep all and Revert all (Undo of the undecided places) from the bar;
// - a comment's Suggest a fix shows the marks once applied;
// - on a phone a suggestion applied from the Agent pane is marked with 44px Keep / Revert;
// - a line typed at the end of a green place stays when it is reverted; two identical blocks where the Agent changed
//   the second: after lines added above and a file switch, Revert changes the second (or the place is dropped);
// - (Addendum) a turn that changed files shows the Agent's explanation above its files, or "The Agent gave no
//   explanation."; "When the Agent edits": Ask before changing brings a desktop request back as a suggestion (Apply /
//   Discard, marks after Apply), Change without marks applies with no marks and Undo works, the choice survives a reload
//   and holds in another project, and the default brings the marks back. The choice is put back to the default after.
// Synthetic project only.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const runtime = await fs.realpath(process.argv[2])
// Live library data this check must never touch: <workspace>/paperlib/web/data (LITRALIB_WORKSPACE overrides the workspace).
for (const live of [path.join(os.homedir(), '.pi'), path.join(process.env.LITRALIB_WORKSPACE || path.resolve(import.meta.dirname, '../../../..'), 'paperlib/web/data')]) if (runtime === live || runtime.startsWith(live + '/')) throw Error('Refusing a live Pi login or live library data')
const { chromium } = await import('../../../web/node_modules/playwright/index.mjs')
const { auditMount } = await import('./fixture-browser.mjs')
const fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const contexts = [], problems = [], audits = []
const THREAD_NOTE = 'FIXTURE_AGENT_THREAD review this marker'

async function signIn(person, { phone = false } = {}) {
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } })
  contexts.push(context)
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  const who = person.role + (phone ? ' (phone)' : '')
  page.on('pageerror', error => problems.push(`${who} pageerror: ${error.message}`))
  page.on('response', response => {
    const url = response.url()
    if (url.startsWith(base) && /\/litralib\/agent\/(review|decide|revert-file|undo)/.test(url) && response.status() >= 400) problems.push(`${who} ${response.request().method()} ${url.slice(base.length, base.length + 90)} -> ${response.status()}`)
  })
  audits.push(auditMount(page, base))
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content'), person }
}
async function open(session, projectId) {
  await session.page.goto(base + 'project/' + projectId)
  await session.page.locator('.cm-content[contenteditable="true"]').first().waitFor()
}
// The sources route allows 30 reads a minute per project: poll gently and wait out a 429.
async function sources(session, projectId) {
  for (let i = 0; ; i++) {
    const response = await session.context.request.get(base + 'project/' + projectId + '/litralib/sources')
    if (response.status() !== 429 || i >= 6) { assert.equal(response.status(), 200, 'sources'); return (await response.json()).documents }
    await session.page.waitForTimeout(10000)
  }
}
const mainText = async (session, projectId) => (await sources(session, projectId)).find(doc => doc.path === 'main.tex')?.text ?? ''
async function saved(session, projectId, test, label) {
  let text = ''
  for (let i = 0; i < 24; i++) { text = await mainText(session, projectId); if (test(text)) return text; await session.page.waitForTimeout(2500) }
  throw new Error(label + ' was not saved; main.tex starts:\n' + text.slice(0, 400))
}
const places = page => page.locator('.cm-editor .lt-review-place')
const bar = page => page.locator('.cm-editor .lt-review-bar')
const count = async (page, n) => {
  for (let i = 0; i < 60; i++) { if (await places(page).count() === n) return; await page.waitForTimeout(500) }
  throw new Error(`expected ${n} marked places, found ${await places(page).count()}`)
}
const agentTab = page => page.getByRole('tab', { name: 'Agent', exact: true }).click()
async function ask(page, request) {
  await agentTab(page)
  const input = page.getByLabel('Ask the agent', { exact: true })
  await input.fill(request); await input.press('Enter')
}
const turn = (page, request) => page.locator('.lt-agent-turn', { has: page.locator('.lt-agent-request', { hasText: request }) })
async function addMarkers(session, projectId, words) {
  const { page } = session
  const sheet = page.locator('.cm-content[contenteditable="true"]').first()
  await sheet.click(); await page.keyboard.press('Control+Home')
  await page.keyboard.insertText(words.map(word => `% FIXTURE_AGENT_TYPO ${word}\n% keep ${word}\n`).join(''))
  return saved(session, projectId, text => words.every(word => text.includes(`% FIXTURE_AGENT_TYPO ${word}\n`)), 'the markers')
}
const typos = text => text.split('\n').filter(line => line.includes('FIXTURE_AGENT_TYPO')).length
const edits = page => page.getByLabel('When the Agent edits', { exact: true })
// "When the Agent edits" sits behind the gear in the Agent's bar (a setting for all projects, shown on request).
async function showSettings(page) {
  const gear = page.locator('.lt-agent-bar').getByRole('button', { name: 'Agent settings' })
  await gear.waitFor()
  if ((await gear.getAttribute('aria-expanded')) !== 'true') await gear.click()
  await edits(page).waitFor()
}
async function choose(page, value) {
  await agentTab(page)
  await showSettings(page)
  const saving = page.waitForResponse(response => /\/litralib\/agent\/settings$/.test(response.url()) && response.request().method() === 'POST')
  await edits(page).selectOption(value)
  assert.equal((await saving).status(), 200, 'the choice was saved')
  await page.waitForFunction(want => document.querySelector('.lt-agent-edits select')?.value === want && !document.querySelector('.lt-agent-edits select').disabled, value)
}
const decided = page => page.waitForResponse(response => /\/litralib\/agent\/decide$/.test(response.url()) && response.request().method() === 'POST', { timeout: 15000 })

let resetEdits = async () => {}
try {
  const pro = fixture.people.find(person => person.role === 'editor-pro'), editor = fixture.people.find(person => person.role === 'editor')
  const owner = await signIn(pro), { page } = owner
  const projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Agent review fixture', template: 'example' } })).json()).project_id
  assert.match(projectId, /^[0-9a-f]{24}$/)
  // "When the Agent edits" is this person's for all projects: whatever happens here, the next suites get the default.
  resetEdits = async () => { await owner.context.request.post(base + `project/${projectId}/litralib/agent/settings`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { edits: 'mark' } }) }
  await resetEdits()
  assert.equal((await owner.context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await owner.context.request.get(base + `project/${projectId}/tokens`)).json()
  await open(owner, projectId)
  const before = await addMarkers(owner, projectId, ['one', 'two', 'three'])

  // 0. The empty Agent tab: "When the Agent edits" waits behind the gear; the intro never overflows, also in a short
  // window (its words go first, the title stays).
  await agentTab(page)
  await page.locator('.lt-agent > .lt-empty').waitFor()
  assert.equal(await edits(page).count(), 0, 'the setting is behind the gear')
  const fits = () => page.evaluate(() => {
    const empty = document.querySelector('.lt-agent > .lt-empty'), title = empty?.querySelector('.lt-empty-title')
    const box = empty?.getBoundingClientRect(), head = title?.getBoundingClientRect()
    // In a sliver even the title goes; whatever shows lies inside the box, which never scrolls.
    const shown = head && head.height > 0
    return Boolean(empty && empty.scrollHeight <= empty.clientHeight + 1 && empty.scrollWidth <= empty.clientWidth + 1 && (!shown || (head.top >= box.top - 1 && head.bottom <= box.bottom + 1)))
  })
  assert.ok(await fits(), 'the intro fits the tab')
  assert.ok(await page.locator('.lt-agent > .lt-empty .lt-empty-title').isVisible(), 'the title shows at full height')
  for (const height of [620, 520]) {
    await page.setViewportSize({ width: 1440, height }); await page.waitForTimeout(400)
    assert.ok(await fits(), `the intro fits at ${height}px: nothing cut off or scrolling`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  step('the empty Agent tab: the setting behind the gear; the intro fits, also in a short window')

  // 1. The turn applies at once; its three places are marked in the text.
  await ask(page, 'Fix the markers')
  await turn(page, 'Fix the markers').getByText('Changed 1 file').waitFor({ timeout: 60000 }).catch(async error => { console.log('Agent panel:\n' + await page.locator('.lt-agent').innerText().catch(() => '(none)')); throw error })
  const applied = before.replaceAll('FIXTURE_AGENT_TYPO', 'FIXTURE_AGENT_FIXED')
  assert.equal(await mainText(owner, projectId), applied, 'the change went in at once')
  // The Agent's explanation (its reply, as text) is above the files it changed, labelled as its own account.
  const why = turn(page, 'Fix the markers').getByRole('group', { name: 'What the Agent changed and why' })
  await why.locator('.lt-agent-answer', { hasText: 'Fixed the marker' }).waitFor()
  assert.match(await why.innerText(), /^What changed and why · the Agent's own account, not independently verified\n+Fixed the marker\./)
  assert.equal(await why.locator('.lt-agent-answer b').count(), 0, 'the explanation is text, never HTML')
  const files = turn(page, 'Fix the markers').getByRole('list', { name: 'Files the agent changed' })
  assert.ok((await why.boundingBox()).y + (await why.boundingBox()).height <= (await files.boundingBox()).y, 'the explanation is above the files')
  await showSettings(page)
  assert.equal(await edits(page).inputValue(), 'mark', 'marks are the default')
  await count(page, 3)
  assert.equal((await bar(page).locator('.lt-review-count').innerText()).trim(), 'Agent changed 3 places in this file')
  assert.equal(await bar(page).locator('.lt-review-count').getAttribute('role'), 'status')
  const first = places(page).first()
  assert.equal(await first.getAttribute('aria-label'), 'Agent removed “% FIXTURE_AGENT_TYPO one”, added “% FIXTURE_AGENT_FIXED one”')
  assert.equal(await first.getAttribute('role'), 'group')
  const struck = first.locator('.lt-review-del-word')
  assert.equal(await struck.innerText(), 'TYPO', 'only the word that differs is struck')
  assert.match(await struck.evaluate(node => getComputedStyle(node).textDecorationLine), /line-through/)
  assert.equal(await first.evaluate(node => getComputedStyle(node).userSelect), 'none', 'the removed text cannot be selected')
  assert.deepEqual(await page.locator('.cm-editor .lt-review-add-word').allInnerTexts(), ['FIXED', 'FIXED', 'FIXED'], 'only the new word is strong green')
  assert.equal(await page.locator('.cm-line.lt-review-add-soft').count(), 3)
  await turn(page, 'Fix the markers').getByText('3 places to review', { exact: false }).waitFor()
  // Struck text is never part of the file: the server has the new text only, and the widgets' words are not in it.
  const server = await mainText(owner, projectId)
  assert.doesNotMatch(server, /FIXTURE_AGENT_TYPO|Agent change|Keep|Revert/)
  await page.screenshot({ path: path.join(runtime, 'writing-agent-review.png') })
  { // No formatting bar over an Agent review place: Keep / Revert stay uncovered.
    const word = page.locator('.cm-editor .lt-review-add-word').first(), box = await word.boundingBox()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: 2 })
    await page.waitForTimeout(300)
    assert.equal(await page.getByRole('toolbar', { name: 'Format' }).count(), 0, 'no selection bar over a review place')
  }
  step('a turn applies at once and its three places are marked: the old word struck in a widget, the new one green, a bar counting them; the saved file has no struck text')

  // 2. Keep: the text stays, the marks go.
  let saving = decided(page)
  await first.getByRole('button', { name: 'Keep', exact: true }).click()
  await count(page, 2)
  assert.equal((await saving).status(), 200)
  assert.equal((await bar(page).locator('.lt-review-count').innerText()).trim(), 'Agent changed 2 places in this file')
  assert.equal(await mainText(owner, projectId), applied)
  step('Keep leaves the text and removes the marks; the decision is saved')

  // 3. Revert: exactly the old text back, as an edit; Ctrl+Z brings the Agent's text back.
  saving = decided(page)
  await places(page).first().getByRole('button', { name: 'Revert', exact: true }).click()
  await count(page, 1)
  assert.equal((await saving).status(), 200)
  const reverted = applied.replace('% FIXTURE_AGENT_FIXED two\n', '% FIXTURE_AGENT_TYPO two\n')
  await saved(owner, projectId, text => text === reverted, 'the reverted place')
  await page.keyboard.press('Control+z')
  await saved(owner, projectId, text => text === applied, 'Ctrl+Z of the revert')
  await page.waitForTimeout(800)
  assert.equal(await places(page).count(), 1, 'the reverted place is decided; its marks do not come back')
  step('Revert restores exactly the old text (saved), and Ctrl+Z brings the Agent\'s text back')

  // 4. A reload keeps the undecided place.
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await count(page, 1)
  assert.match(await places(page).first().getAttribute('aria-label'), /TYPO three/)
  step('after a reload the undecided place is still marked; decided ones are not')

  // Switching files keeps it; the panel's file row opens the file at its first undecided place; F7 reaches Keep.
  const tree = name => page.getByRole('treeitem', { name, exact: true })
  await tree('sample.bib').click(); await page.locator('.cm-line', { hasText: '@' }).first().waitFor()
  assert.equal(await places(page).count(), 0, 'no marks in a file the Agent did not change')
  await tree('main.tex').click()
  await count(page, 1)
  await tree('sample.bib').click(); await page.locator('.cm-line', { hasText: '@' }).first().waitFor()
  await agentTab(page)
  await turn(page, 'Fix the markers').locator('.lt-agent-file', { hasText: 'main.tex' }).click()
  await count(page, 1)
  await page.getByText(/^Ln 5, Col 1$/).waitFor({ timeout: 10000 })
  await page.locator('.cm-content[contenteditable="true"]').first().click(); await page.keyboard.press('Control+End')
  assert.equal(await bar(page).getByRole('button', { name: 'Next', exact: true }).getAttribute('aria-keyshortcuts'), 'F7')
  assert.equal(await bar(page).getByRole('button', { name: 'Previous', exact: true }).getAttribute('title'), 'Previous change (Shift+F7)')
  await page.keyboard.press('F7')
  await page.waitForFunction(() => document.activeElement?.classList.contains('lt-review-keep') && Boolean(document.activeElement.closest('.lt-review-place')))
  await page.keyboard.press('Escape')
  step('switching files keeps the marks; the panel\'s file row opens main.tex at its undecided place (line 5); F7 puts the keyboard on its Keep')

  // 5. A collaborator sees plain text.
  const other = await signIn(editor)
  assert.equal((await other.context.request.post(base + tokens.readAndWrite + '/grant', { headers: { 'X-CSRF-Token': other.csrf }, data: { confirmedByUser: true } })).status(), 200)
  await open(other, projectId)
  await other.page.locator('.cm-line', { hasText: 'FIXTURE_AGENT_FIXED three' }).first().waitFor()
  await other.page.waitForTimeout(3000)
  assert.equal(await places(other.page).count(), 0, 'no marks for a collaborator')
  assert.equal(await bar(other.page).count(), 0, 'no bar for a collaborator')
  const mainId = (await sources(owner, projectId)).find(doc => doc.path === 'main.tex').id
  const theirs = await other.context.request.get(base + `project/${projectId}/litralib/agent/review?doc=${mainId}`)
  assert.ok(theirs.status() === 403 || (theirs.status() === 200 && (await theirs.json()).places.length === 0), 'the collaborator gets no places: ' + theirs.status())
  step(`a collaborator's editor shows no marks and no bar (their review answer: ${theirs.status()})`)

  // 6. Keep all from the bar.
  saving = page.waitForResponse(response => /\/litralib\/agent\/decide$/.test(response.url()) && JSON.parse(response.request().postData() || '{}').all === 'kept')
  await bar(page).getByRole('button', { name: 'Keep all', exact: true }).click()
  assert.equal((await saving).status(), 200)
  await count(page, 0)
  assert.equal(await bar(page).count(), 0)
  assert.equal(await mainText(owner, projectId), applied)
  await agentTab(page)
  await turn(page, 'Fix the markers').locator('.lt-agent-places').waitFor({ state: 'detached' })
  assert.equal(await turn(page, 'Fix the markers').getByRole('button', { name: "Undo the agent's changes" }).count(), 0, 'nothing is left to undo')
  step('Keep all from the bar keeps the rest; the turn has nothing left to review or undo')

  // 7. Revert all from the bar (the panel's Undo of the undecided places).
  const second = await addMarkers(owner, projectId, ['four', 'five'])
  await ask(page, 'Fix the new markers')
  await turn(page, 'Fix the new markers').getByText('Changed 1 file').waitFor({ timeout: 60000 })
  await count(page, 2)
  await bar(page).getByRole('button', { name: 'Revert all', exact: true }).click()
  await count(page, 0)
  await saved(owner, projectId, text => text === second, 'Revert all')
  await turn(page, 'Fix the new markers').locator('.lt-agent-status', { hasText: 'Undone' }).waitFor()
  assert.equal(await page.getByRole('dialog').filter({ hasText: 'Document Updated Externally' }).count(), 0, 'the asker is not interrupted')
  step('Revert all from the bar puts back every undecided place; the turn is undone')

  // 8. A comment's Suggest a fix: marked once applied.
  await page.keyboard.press('Escape')
  const commented = await addMarkers(owner, projectId, ['six'])
  void commented
  for (let tries = 0; tries < 30; tries++) {
    const read = await owner.context.request.get(base + `project/${projectId}/litralib/agent`)
    if ((await read.json().catch(() => ({}))).access?.comments) break
    await page.waitForTimeout(1000)
  }
  const comments = page.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true })
  if (await comments.count() && !(await page.locator('.review-panel-entry, .review-panel-empty-state').count())) await comments.click()
  await page.locator('.review-panel-entry, .review-panel-empty-state').first().waitFor()
  const line = page.locator('.cm-line', { hasText: 'FIXTURE_AGENT_TYPO six' }).first()
  await line.scrollIntoViewIfNeeded()
  const box = await line.boundingBox()
  await page.mouse.move(box.x + 4, box.y + box.height / 2); await page.mouse.down()
  await page.mouse.move(box.x + Math.min(box.width - 4, 160), box.y + box.height / 2, { steps: 6 }); await page.mouse.up()
  await page.getByRole('toolbar', { name: 'Format' }).getByRole('button', { name: 'Comment', exact: true }).click()
  await page.getByLabel(/Add your comment here|Comment or mention/).first().click(); await page.keyboard.type(THREAD_NOTE)
  await page.locator('.review-panel-entry').getByRole('button', { name: 'Comment', exact: true }).click()
  const thread = page.locator('.review-panel-entry', { hasText: THREAD_NOTE })
  await thread.waitFor()
  const reply = thread.locator('.review-panel-comment-input .cm-content').last()
  await reply.click(); await page.keyboard.type('@agent fix the marker')
  await thread.getByRole('radiogroup', { name: 'Agent' }).getByRole('radio', { name: 'Suggest a fix' }).check()
  await thread.getByText('The Agent proposes a change to this file.', { exact: false }).waitFor()
  await reply.click(); await page.keyboard.press('End')
  const asked = page.waitForResponse(response => /\/litralib\/agent\/comment$/.test(response.url()) && response.request().method() === 'POST')
  await page.locator('.cm-tooltip-autocomplete').waitFor({ state: 'detached', timeout: 5000 }).catch(() => page.keyboard.press('Escape'))
  await page.keyboard.press('Enter')
  assert.equal((await asked).status(), 200, 'the Fix went to the Agent route')
  await agentTab(page)
  const fix = turn(page, 'fix the marker')
  await fix.getByText('Suggested change, not applied yet').waitFor({ timeout: 60000 })
  assert.equal(await places(page).count(), 0, 'a suggestion is not marked before Apply')
  await fix.getByRole('button', { name: 'Apply the suggested change' }).click()
  await fix.getByText('Changed 1 file').waitFor({ timeout: 30000 })
  // The fix also fixed the markers Revert all had put back (four, five): one place each.
  await count(page, 3)
  assert.deepEqual((await places(page).evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label').match(/TYPO (\w+)/)[1]))).sort(), ['five', 'four', 'six'])
  saving = decided(page)
  await bar(page).getByRole('button', { name: 'Keep all', exact: true }).click()
  assert.equal((await saving).status(), 200)
  await count(page, 0)
  step('a comment\'s Suggest a fix shows the marks once applied')

  // 9. A phone: the suggestion applied from the Agent pane is marked with 44px Keep / Revert.
  await addMarkers(owner, projectId, ['seven'])
  // A second place far below the first, so deciding the first must bring it on screen.
  await page.evaluate(() => { const cm = document.querySelector('.cm-content').cmView.view, at = cm.state.doc.toString().lastIndexOf('\\end{document}'); cm.dispatch({ changes: { from: at, insert: '% FIXTURE_AGENT_TYPO nine\n' } }) })
  await saved(owner, projectId, text => text.includes('% FIXTURE_AGENT_TYPO nine\n'), 'the far marker')
  const phone = await signIn(pro, { phone: true }), view = phone.page
  await open(phone, projectId)
  const nav = view.getByRole('navigation', { name: 'Writer view' })
  await nav.getByRole('button', { name: 'Agent', exact: true }).tap()
  const input = view.getByLabel('Ask the agent', { exact: true })
  await input.fill('Fix the phone marker')
  await view.locator('.lt-agent-composer').getByRole('button', { name: /Send|Queue/ }).tap()
  await view.getByRole('button', { name: 'Apply the suggested change' }).waitFor({ timeout: 90000 })
  await view.getByRole('button', { name: 'Apply the suggested change' }).tap()
  await turn(view, 'Fix the phone marker').getByText('Changed 1 file').waitFor({ timeout: 30000 })
  await nav.getByRole('button', { name: 'Write', exact: true }).tap()
  await bar(view).getByText('Agent changed 2 places in this file').waitFor()
  const target = places(view).filter({ hasText: 'seven' }).first()
  await target.scrollIntoViewIfNeeded()
  for (const name of ['Keep', 'Revert']) {
    const size = await target.getByRole('button', { name, exact: true }).boundingBox()
    assert.ok(size.width >= 44 && size.height >= 44, `${name} is ${size.width}x${size.height}`)
  }
  for (const name of ['Keep all', 'Revert all']) {
    const size = await bar(view).getByRole('button', { name, exact: true }).boundingBox()
    assert.ok(size.width >= 44 && size.height >= 44, `${name} is ${size.width}x${size.height}`)
  }
  await view.screenshot({ path: path.join(runtime, 'writing-agent-review-phone.png') })
  await target.getByRole('button', { name: 'Revert', exact: true }).tap()
  // The next place comes on screen by itself, and the keyboard stays down.
  const far = places(view).filter({ hasText: 'nine' }).first()
  await view.waitForFunction(() => {
    const node = [...document.querySelectorAll('.lt-review-place')].find(item => item.textContent.includes('nine'))
    const box = node?.getBoundingClientRect(), scroller = document.querySelector('.cm-scroller')?.getBoundingClientRect()
    return Boolean(box && scroller && box.top >= scroller.top - 1 && box.top < scroller.bottom)
  }, null, { timeout: 10000 })
  assert.equal(await view.evaluate(() => Boolean(document.activeElement?.closest('.cm-content'))), false, 'Keep / Revert on a phone does not bring the keyboard up')
  await far.getByRole('button', { name: 'Keep', exact: true }).tap()
  await bar(view).getByText('All changes in this file reviewed.').waitFor()
  await count(view, 0)
  await saved(owner, projectId, text => text.includes('% FIXTURE_AGENT_TYPO seven\n') && text.includes('% FIXTURE_AGENT_FIXED nine\n'), 'the phone revert and keep')
  await bar(view).waitFor({ state: 'detached', timeout: 8000 })
  step('on a phone: 44px Keep / Revert; after a decision the next place comes on screen, no keyboard; the last says all reviewed')

  // 10. A line typed at the end of a green place stays when the place is reverted; with two identical blocks where the
  // Agent changed the second, lines added above and a file switch never make Revert change the first.
  await page.keyboard.press('Escape')
  const twin = ['% twin above one', '% twin above two', '% FIXTURE_AGENT_FIXED twin', '% twin below one', '% twin below two']
  const blocks = ['% FIXTURE_AGENT_TYPO eight', '% keep eight', '', ...twin, '% twin gap', ...twin.map(line => line.replace('FIXED', 'TYPO'))].join('\n') + '\n'
  const sheet = page.locator('.cm-content[contenteditable="true"]').first()
  await sheet.click(); await page.keyboard.press('Control+Home'); await page.keyboard.insertText(blocks)
  await saved(owner, projectId, text => text.startsWith(blocks), 'the twin blocks')
  await ask(page, 'Fix the twin marker')
  await turn(page, 'Fix the twin marker').getByText('Changed 1 file').waitFor({ timeout: 60000 })
  const placeOf = word => page.locator(`.cm-editor .lt-review-place[aria-label*="TYPO ${word}"]`)
  // eight, the second twin and the phone's seven (reverted there, so fixed again).
  await count(page, 3)
  await placeOf('seven').getByRole('button', { name: 'Keep', exact: true }).click()
  await count(page, 2)
  await page.locator('.cm-line', { hasText: 'FIXTURE_AGENT_FIXED eight' }).click()
  await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.insertText('% typed after eight')
  await placeOf('eight').getByRole('button', { name: 'Revert', exact: true }).click()
  await count(page, 1)
  await saved(owner, projectId, text => /^% FIXTURE_AGENT_TYPO eight\n[^\n]*% typed after eight\n% keep eight\n/.test(text), 'the revert of eight with the typed line kept')
  step('a line typed at the end of a green place (Enter, then text) stays when that place is reverted')

  const added = Array.from({ length: 6 }, (_, i) => `% added above ${i + 1}`).join('\n') + '\n'
  await sheet.click(); await page.keyboard.press('Control+Home'); await page.keyboard.insertText(added)
  await saved(owner, projectId, text => text.startsWith(added), 'the lines added above')
  await tree('sample.bib').click(); await page.locator('.cm-line', { hasText: '@' }).first().waitFor()
  const reloaded = page.waitForResponse(response => /\/litralib\/agent\/review\?/.test(response.url()))
  await tree('main.tex').click()
  await reloaded; await page.waitForTimeout(1500)
  const twins = text => { const at = (from = 0) => text.indexOf('% twin above two\n', from); const first = at(), second = at(first + 1); return [text.slice(first + 17).split('\n')[0], text.slice(second + 17).split('\n')[0]] }
  assert.deepEqual(twins(await mainText(owner, projectId)), ['% FIXTURE_AGENT_FIXED twin', '% FIXTURE_AGENT_FIXED twin'])
  const marked = await places(page).count()
  assert.ok(marked <= 1, `${marked} places marked`)
  if (marked) {
    assert.match(await places(page).first().getAttribute('aria-label'), /TYPO twin/)
    await places(page).first().getByRole('button', { name: 'Revert', exact: true }).click()
    await count(page, 0)
    const text = await saved(owner, projectId, text => twins(text)[1] === '% FIXTURE_AGENT_TYPO twin', 'the revert of the second twin')
    assert.deepEqual(twins(text), ['% FIXTURE_AGENT_FIXED twin', '% FIXTURE_AGENT_TYPO twin'], 'the first block is untouched')
  } else assert.deepEqual(twins(await mainText(owner, projectId)), ['% FIXTURE_AGENT_FIXED twin', '% FIXTURE_AGENT_FIXED twin'])
  step(`two identical blocks, lines added above and a file switch: ${marked ? 'Revert changes the second block, never the first' : 'the place is dropped, nothing changed'}`)

  // 11. A turn whose Agent explained nothing says so.
  await page.keyboard.press('Escape')
  let text = await addMarkers(owner, projectId, ['nine'])
  let expected = typos(text)
  await ask(page, 'Fix the markers quietly')
  const quiet = turn(page, 'Fix the markers quietly')
  await quiet.getByText('Changed 1 file').waitFor({ timeout: 60000 })
  await quiet.getByText('The Agent gave no explanation.', { exact: true }).waitFor()
  assert.equal(await quiet.locator('.lt-agent-answer').count(), 0, 'LitraLib\'s "Done." for an empty reply is not shown as one')
  await count(page, expected)
  await bar(page).getByRole('button', { name: 'Keep all', exact: true }).click()
  await count(page, 0)
  step('a turn whose Agent gave no reply says "The Agent gave no explanation." above its files')

  // 12. Ask before changing: a desktop request comes back as a suggestion; marks appear after Apply.
  await choose(page, 'ask')
  await page.keyboard.press('Escape')
  text = await addMarkers(owner, projectId, ['ten'])
  expected = typos(text)
  const started = page.waitForResponse(response => /\/litralib\/agent\/start$/.test(response.url()))
  await ask(page, 'Fix the asked marker')
  assert.equal(JSON.parse((await started).request().postData()).review, undefined, 'the desktop does not ask for a review; the server follows the setting')
  const suggestion = turn(page, 'Fix the asked marker')
  await suggestion.getByText('Suggested change, not applied yet').waitFor({ timeout: 60000 })
  assert.equal(await suggestion.locator('.lt-agent-diff-del', { hasText: '- % FIXTURE_AGENT_TYPO ten' }).count(), 1, 'the line comparison shows the removed line')
  assert.equal(await suggestion.locator('.lt-agent-diff-add', { hasText: '+ % FIXTURE_AGENT_FIXED ten' }).count(), 1, 'and the added one')
  await suggestion.getByRole('group', { name: 'What the Agent changed and why' }).locator('.lt-agent-answer', { hasText: 'Fixed the marker' }).waitFor()
  assert.equal(await suggestion.getByRole('button', { name: 'Discard the suggestion' }).count(), 1)
  assert.equal(await mainText(owner, projectId), text, 'nothing was written before Apply')
  await page.waitForTimeout(1500)
  assert.equal(await places(page).count(), 0, 'a suggestion is not marked')
  await suggestion.getByRole('button', { name: 'Apply the suggested change' }).click()
  await suggestion.getByText('Changed 1 file').waitFor({ timeout: 30000 })
  await count(page, expected)
  await saved(owner, projectId, value => typos(value) === 0, 'the applied suggestion')
  await bar(page).getByRole('button', { name: 'Keep all', exact: true }).click()
  await count(page, 0)
  step('"Ask before changing": a desktop request comes back as a suggestion with its line comparison and Apply / Discard; after Apply its places are marked')

  // 13. The choice survives a reload and holds in another project.
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await agentTab(page)
  await showSettings(page)
  await page.waitForFunction(() => document.querySelector('.lt-agent-edits select')?.value === 'ask')
  const elsewhere = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Agent review fixture, another project', template: 'example' } })).json()).project_id
  assert.match(elsewhere, /^[0-9a-f]{24}$/)
  await open(owner, elsewhere); await agentTab(page)
  await showSettings(page)
  await page.waitForFunction(() => document.querySelector('.lt-agent-edits select')?.value === 'ask')
  step('the choice is still "Ask before changing" after a reload and in another project')

  // 14. Change without marks: the change goes in, nothing is marked, Undo puts it back.
  await open(owner, projectId)
  await choose(page, 'plain')
  await page.keyboard.press('Escape')
  const unmarked = await addMarkers(owner, projectId, ['eleven'])
  await ask(page, 'Fix the plain marker')
  const plain = turn(page, 'Fix the plain marker')
  await plain.getByText('Changed 1 file').waitFor({ timeout: 60000 })
  await saved(owner, projectId, value => value === unmarked.replaceAll('FIXTURE_AGENT_TYPO', 'FIXTURE_AGENT_FIXED'), 'the unmarked change')
  await page.waitForTimeout(2500)
  assert.equal(await places(page).count(), 0, 'no marks'); assert.equal(await bar(page).count(), 0, 'no bar')
  assert.equal(await plain.locator('.lt-agent-places').count(), 0, 'nothing to review')
  await plain.getByRole('group', { name: 'What the Agent changed and why' }).waitFor()
  await plain.getByRole('button', { name: "Undo the agent's changes" }).click()
  await plain.locator('.lt-agent-status', { hasText: 'Undone' }).waitFor()
  await saved(owner, projectId, value => value === unmarked, 'the Undo')
  step('"Change without marks": the change goes in with no marks and no bar; Undo puts it all back')

  // 15. The default brings the marks back.
  await choose(page, 'mark')
  expected = typos(unmarked)
  await ask(page, 'Fix the marked marker')
  await turn(page, 'Fix the marked marker').getByText('Changed 1 file').waitFor({ timeout: 60000 })
  await count(page, expected)
  await bar(page).getByRole('button', { name: 'Keep all', exact: true }).click()
  await count(page, 0)
  step('back on "Mark changes for me to review", the next change is marked again')

  if (problems.length) console.log('problems:', problems)
  assert.deepEqual(problems, [])
  console.log('\nAGENT REVIEW NATIVE PASSED')
} catch (error) {
  for (const [index, context] of contexts.entries()) for (const [at, page] of context.pages().entries()) await page.screenshot({ path: path.join(runtime, `agent-review-failure-${index}-${at}.png`) }).catch(() => {})
  if (problems.length) console.log('problems:', problems)
  throw error
} finally {
  await resetEdits().catch(error => console.log('could not put "When the Agent edits" back: ' + error.message))
  for (const context of contexts) await context.close().catch(() => {})
  await browser.close()
}
for (const audit of audits) audit.assertScoped()
