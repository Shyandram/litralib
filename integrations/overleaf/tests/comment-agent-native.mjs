// "@Agent" in comments (Agent Release 3) on the actual native18320 fixture + disposable library18319 with its canned
// agent runner (no model; it fixes FIXTURE_AGENT_TYPO in every .tex file in every mode and echoes the mode). An Editor
// Pro comments on a marked line of main.tex in a project that also has notes.tex with the marker:
// - Ask: "@Agent …" shows the Ask / Suggest a fix choices, posts the person's message, and the Agent user answers in
//   the thread (plain text, with its "Agent" badge, also after a reload); no file changes.
// - Suggest a fix: the Agent's reply names the proposed change to main.tex and the left-out notes.tex; nothing changes
//   until Apply in the Agent tab, and Undo puts the marker back.
// - A plain Editor (edit link, no Pi) gets the stock reply box and no Agent; a read-only link user gets no reply box;
//   forged requests from both are refused.
// - The Agent user is no collaborator, owns no project, and is not offered in the share dialog.
// Synthetic project only.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const runtime = await fs.realpath(process.argv[2])
// Never a live Pi login or live library data.
// Live library data this check must never touch: <workspace>/paperlib/web/data (LITRALIB_WORKSPACE overrides the workspace).
for (const live of [path.join(os.homedir(), '.pi'), path.join(process.env.LITRALIB_WORKSPACE || path.resolve(import.meta.dirname, '../../../..'), 'paperlib/web/data')]) if (runtime === live || runtime.startsWith(live + '/')) throw Error('Refusing a live Pi login or live library data')
const { chromium } = await import('../../../web/node_modules/playwright/index.mjs')
const { auditMount } = await import('./fixture-browser.mjs')
const fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const AGENT_EMAIL = 'agent@writer.litralib.invalid', REPLY_PLACEHOLDER = 'Reply… (type @Agent to ask the Agent)', THREAD_NOTE = 'FIXTURE_AGENT_THREAD what is this marker'
const contexts = [], problems = [], audits = []

async function signIn(person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }); contexts.push(context)
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => problems.push(`${person.role} pageerror: ${error.message}`))
  audits.push(auditMount(page, base))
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
const sources = async (session, projectId) => {
  const response = await session.context.request.get(base + 'project/' + projectId + '/litralib/sources')
  assert.equal(response.status(), 200)
  return (await response.json()).documents
}
const fileText = async (session, projectId, name) => (await sources(session, projectId)).find(doc => doc.path === name)?.text ?? ''
const threads = async (session, projectId) => { const response = await session.context.request.get(base + `project/${projectId}/threads`); assert.equal(response.status(), 200); return response.json() }
const agentRead = async (session, projectId) => { const response = await session.context.request.get(base + `project/${projectId}/litralib/agent`); return { status: response.status(), body: await response.json().catch(() => ({})) } }
// The comment thread's entry in the review panel, its reply box (a CodeMirror view in a shadow root) and the Agent's
// messages in it.
const entry = page => page.locator('.review-panel-entry', { hasText: THREAD_NOTE })
const replyBox = page => entry(page).locator('.review-panel-comment-input .cm-content').last()
const agentMessages = page => entry(page).locator('.review-panel-comment', { has: page.locator('.lt-agent-badge') })
// The author's name as shown, without the badge.
const authorName = message => message.locator('.review-panel-entry-user').first().evaluate(node => [...node.childNodes].filter(child => child.nodeType === 3).map(child => child.textContent).join('').trim())
async function typeReply(page, text) {
  await replyBox(page).click(); await page.keyboard.type(text)
}
// Enter only once the autocomplete (mentions) is closed: an open completion takes Enter.
async function pressEnter(page) {
  await page.locator('.cm-tooltip-autocomplete').waitFor({ state: 'detached', timeout: 5000 }).catch(() => page.keyboard.press('Escape'))
  await page.keyboard.press('Enter')
}
async function clearReply(page) {
  await replyBox(page).click(); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace')
}

let projectId
try {
  await mongo.connect()
  const pro = fixture.people.find(person => person.role === 'editor-pro'), editor = fixture.people.find(person => person.role === 'editor'), reader = fixture.people.find(person => person.role === 'admin')

  // 1. Setup: the project, notes.tex with the marker, the marker on main.tex's first line, and a comment on it.
  const owner = await signIn(pro)
  projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Comment agent fixture', template: 'example' } })).json()).project_id
  assert.match(projectId, /^[0-9a-f]{24}$/)
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) }, { projection: { rootFolder: 1 } })
  const uploaded = await owner.context.request.post(base + `project/${projectId}/upload?folder_id=${project.rootFolder[0]._id}`, { headers: { 'X-CSRF-Token': owner.csrf }, multipart: { name: 'notes.tex', qqfile: { name: 'notes.tex', mimeType: 'text/x-tex', buffer: Buffer.from('% Notes for the fixture\n% FIXTURE_AGENT_TYPO\n') } } })
  assert.equal(uploaded.status(), 200, 'notes.tex uploaded: ' + await uploaded.text())
  assert.equal((await owner.context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await owner.context.request.get(base + `project/${projectId}/tokens`)).json()
  // Writer makes its Agent user a few seconds after it starts; the page names that user once it exists.
  for (let tries = 0; tries < 30 && !(await agentRead(owner, projectId)).body.access?.comments; tries++) await new Promise(resolve => setTimeout(resolve, 1000))
  await open(owner, projectId)
  const { page } = owner
  const agentUserId = await page.locator('meta[name="ol-litralibAgentUser"]').getAttribute('content')
  assert.match(agentUserId ?? '', /^[0-9a-f]{24}$/, 'the page knows the Agent user')
  const sheet = page.locator('.cm-content[contenteditable="true"]').first()
  await sheet.click(); await page.keyboard.press('Control+Home'); await page.keyboard.insertText('% FIXTURE_AGENT_TYPO\n')
  for (let i = 0; i < 60 && !/FIXTURE_AGENT_TYPO/.test(await fileText(owner, projectId, 'main.tex')); i++) await page.waitForTimeout(500)
  assert.match(await fileText(owner, projectId, 'main.tex'), /^% FIXTURE_AGENT_TYPO\n/)
  assert.match(await fileText(owner, projectId, 'notes.tex'), /FIXTURE_AGENT_TYPO/)
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  await page.locator('.lt-agent').waitFor()
  await showComments(page)
  await selectWords(page, 'FIXTURE_AGENT_TYPO')
  const add = page.getByRole('toolbar', { name: 'Format' }).getByRole('button', { name: 'Comment', exact: true }); await add.waitFor(); await add.click()
  const box = page.getByLabel(/Add your comment here|Comment or mention/).first()
  await box.click(); await page.keyboard.type(THREAD_NOTE)
  const sent = page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages$/.test(response.url()) && response.request().method() === 'POST')
  await page.locator('.review-panel-entry').getByRole('button', { name: 'Comment', exact: true }).click()
  const created = await sent
  assert.equal(created.status(), 204, 'comment stored')
  const threadId = created.url().match(/\/thread\/([0-9a-f]{24})\/messages$/)[1]
  await entry(page).waitFor()
  step('setup: "Comment agent fixture" with notes.tex, the marker on main.tex line 1 and a comment on it')

  // 2. Ask.
  const radios = entry(page).getByRole('radiogroup', { name: 'Agent' })
  await typeReply(page, '@Agent what does this do?')
  await radios.waitFor()
  assert.equal(await radios.getByRole('radio', { name: 'Ask' }).isChecked(), true, 'Ask is the default')
  assert.equal(await radios.getByRole('radio', { name: 'Suggest a fix' }).isChecked(), false)
  // The placeholder, read once the choices proved that this person may ask the Agent here.
  await clearReply(page)
  await radios.waitFor({ state: 'detached' })
  const placeholder = (await entry(page).locator('.review-panel-comment-input .cm-placeholder').last().textContent().catch(() => '')).trim()
  const label = await replyBox(page).getAttribute('aria-label')
  console.log(`  reply box placeholder: ${JSON.stringify(placeholder)}, aria-label: ${JSON.stringify(label)}`)
  assert.equal(placeholder, REPLY_PLACEHOLDER, 'the reply box says @Agent can be asked')
  step('the reply box placeholder names @Agent')
  await typeReply(page, '@Agent what does this do?')
  await radios.waitFor()
  const asked = page.waitForResponse(response => response.url().endsWith(`/project/${projectId}/litralib/agent/comment`) && response.request().method() === 'POST')
  await pressEnter(page)
  assert.equal((await asked).status(), 200, 'the @Agent reply went to the Agent route')
  await entry(page).locator('.review-panel-comment', { hasText: '@Agent what does this do?' }).waitFor()
  await radios.waitFor({ state: 'detached' })
  step('"@Agent what does this do?" shows the Agent choices with Ask checked; Enter posts it as the person\'s message')

  const askReply = agentMessages(page).first()
  await askReply.waitFor({ timeout: 30000 })
  assert.equal(await authorName(askReply), 'Agent', 'the author is "Agent"')
  assert.equal(await askReply.locator('.lt-agent-badge').innerText(), 'Agent')
  const askerName = await authorName(entry(page).locator('.review-panel-comment', { hasText: '@Agent what does this do?', hasNot: page.locator('.lt-agent-badge') }))
  const more = askReply.getByRole('button', { name: /show more/i })
  if (await more.count()) await more.click()
  const askText = await askReply.locator('.review-panel-comment-body').innerText()
  assert.equal(askText.split('\n')[0], `asked by ${askerName}`, 'the first line names the asker')
  assert.match(askText, /Mode: ask/)
  assert.ok(askText.includes('<b>not html</b>'), 'the answer is plain text')
  assert.equal(await entry(page).locator('b').count(), 0, 'no HTML from the answer')
  const stored = (await threads(owner, projectId))[threadId].messages
  const agentStored = stored.filter(message => message.user?.id === agentUserId || message.user_id === agentUserId)
  assert.equal(agentStored.length, 1, 'one Agent message in the thread')
  assert.match(agentStored[0].content, new RegExp(`^asked by ${askerName}\\n`))
  assert.match(agentStored[0].content, /\nMode: ask\n/)
  assert.ok(stored.some(message => message.content === '@Agent what does this do?' && (message.user?.id ?? message.user_id) !== agentUserId), "the person's own message is theirs")
  assert.match(await fileText(owner, projectId, 'main.tex'), /FIXTURE_AGENT_TYPO/, 'Ask changes no file')
  assert.match(await fileText(owner, projectId, 'notes.tex'), /FIXTURE_AGENT_TYPO/, 'Ask changes no file')
  const panel = page.locator('.lt-agent'), turn = text => panel.locator('.lt-agent-turn', { hasText: text })
  await turn('what does this do?').locator('.lt-agent-origin').waitFor()
  assert.equal((await turn('what does this do?').locator('.lt-agent-origin').innerText()).trim(), 'From a comment on main.tex, line 1 · Ask')
  step(`within 30 s the Agent answers in the thread as "Agent" with its badge: "asked by ${askerName}", Mode: ask, <b>not html</b> as text; no file changed; the panel lists it`)

  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor(); await showComments(page)
  await agentMessages(page).first().waitFor()
  assert.equal(await authorName(agentMessages(page).first()), 'Agent', 'still "Agent" after a reload')
  assert.equal(await agentMessages(page).first().locator('.lt-agent-badge').innerText(), 'Agent')
  assert.equal(await entry(page).getByText('Deleted user').count(), 0)
  step('after a reload the reply is still by "Agent" with the badge, not "Deleted user"')

  // 3. Suggest a fix, Apply, Undo.
  await typeReply(page, '@agent fix the marker')
  await radios.waitFor()
  await radios.getByRole('radio', { name: 'Suggest a fix' }).check()
  await entry(page).getByText('The Agent proposes a change to this file. You apply or discard it in the Agent tab.').waitFor()
  await replyBox(page).click(); await page.keyboard.press('End')
  const fixAsked = page.waitForResponse(response => response.url().endsWith(`/project/${projectId}/litralib/agent/comment`) && response.request().method() === 'POST')
  await pressEnter(page)
  assert.equal((await fixAsked).status(), 200)
  const fixReply = agentMessages(page).filter({ hasText: 'Agent suggests a change' })
  await fixReply.waitFor({ timeout: 30000 })
  const fixMore = fixReply.getByRole('button', { name: /show more/i })
  if (await fixMore.count()) await fixMore.click()
  const fixText = await fixReply.locator('.review-panel-comment-body').innerText()
  assert.ok(fixText.includes('Agent suggests a change to main.tex (+1 −1)'), fixText)
  assert.ok(fixText.includes('Changes to other files were left out: notes.tex.'), fixText)
  assert.match(await fileText(owner, projectId, 'main.tex'), /FIXTURE_AGENT_TYPO/, 'a suggestion changes nothing yet')
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  const fixTurn = turn('fix the marker')
  await fixTurn.getByText('Suggested change, not applied yet').waitFor({ timeout: 30000 })
  assert.equal((await fixTurn.locator('.lt-agent-origin').innerText()).trim(), 'From a comment on main.tex, line 1 · Suggest a fix')
  const diff = fixTurn.getByRole('group', { name: 'Suggested change to main.tex' })
  assert.equal(await diff.locator('.lt-agent-diff-del', { hasText: '- % FIXTURE_AGENT_TYPO' }).count(), 1)
  assert.equal(await diff.locator('.lt-agent-diff-add', { hasText: '+ % FIXTURE_AGENT_FIXED' }).count(), 1)
  assert.equal(await fixTurn.getByRole('group', { name: 'Suggested change to notes.tex' }).count(), 0)
  assert.match(await fixTurn.locator('.lt-agent-answer').innerText(), /Mode: fix/, 'the library ran it as a fix')
  assert.match(await fixTurn.locator('.lt-agent-note').innerText(), /notes\.tex/, 'the panel names the left-out file')
  step('"@agent fix the marker" with Suggest a fix: the thread names the change to main.tex (+1 −1) and the left-out notes.tex; main.tex is unchanged; the panel shows the − / + lines')

  await fixTurn.getByRole('button', { name: 'Apply the suggested change' }).click()
  await fixTurn.getByText('Changed 1 file').waitFor({ timeout: 30000 })
  assert.match(await fileText(owner, projectId, 'main.tex'), /FIXTURE_AGENT_FIXED/)
  assert.doesNotMatch(await fileText(owner, projectId, 'main.tex'), /FIXTURE_AGENT_TYPO/)
  assert.match(await fileText(owner, projectId, 'notes.tex'), /FIXTURE_AGENT_TYPO/, 'notes.tex is left alone')
  step('Apply writes main.tex only')
  await fixTurn.getByRole('button', { name: "Undo the agent's changes" }).click()
  await fixTurn.getByText('Undone', { exact: true }).first().waitFor({ timeout: 30000 })
  for (let i = 0; i < 20 && !/FIXTURE_AGENT_TYPO/.test(await fileText(owner, projectId, 'main.tex')); i++) await page.waitForTimeout(500)
  assert.match(await fileText(owner, projectId, 'main.tex'), /FIXTURE_AGENT_TYPO/)
  assert.doesNotMatch(await fileText(owner, projectId, 'main.tex'), /FIXTURE_AGENT_FIXED/)
  step('Undo puts the marker back')

  // 4. No access, no choices.
  const ownerTurns = (await agentRead(owner, projectId)).body.turns.length
  const other = await signIn(editor); await join(other, tokens.readAndWrite, false)
  await open(other, projectId); await showComments(other.page)
  await entry(other.page).waitFor()
  await typeReply(other.page, '@Agent hello')
  await other.page.waitForTimeout(1500)
  assert.equal(await entry(other.page).getByRole('radiogroup', { name: 'Agent' }).count(), 0, 'no Agent choices without the Agent')
  assert.equal(await replyBox(other.page).getAttribute('aria-label'), 'Reply', 'the stock reply box')
  const before = (await threads(owner, projectId))[threadId].messages.length
  const ordinary = other.page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages$/.test(response.url()) && response.request().method() === 'POST')
  await pressEnter(other.page)
  assert.equal((await ordinary).status(), 204, 'an ordinary reply')
  await page.locator('.review-panel-comment', { hasText: '@Agent hello' }).waitFor()
  await page.waitForTimeout(8000)
  const after = (await threads(owner, projectId))[threadId].messages
  assert.equal(after.length, before + 1, 'only the person\'s message was added; no Agent reply')
  assert.equal(after.filter(message => (message.user?.id ?? message.user_id) === agentUserId).length, 2, 'still the two Agent replies')
  assert.equal(await agentMessages(page).count(), 2)
  assert.equal((await agentRead(owner, projectId)).body.turns.length, ownerTurns, "the owner's panel gains no turn")
  const forged = await other.context.request.post(base + `project/${projectId}/litralib/agent/comment`, { headers: { 'X-CSRF-Token': other.csrf }, data: { threadId, content: '@Agent hello again', mode: 'ask' } })
  const forgedBody = await forged.json().catch(() => ({}))
  assert.equal(forged.status(), 403, 'a person without the Agent cannot ask it: ' + JSON.stringify(forgedBody))
  assert.match(String(forgedBody.error), /agent/i, 'refused by the Agent route, not CSRF')
  assert.equal((await threads(owner, projectId))[threadId].messages.length, before + 1, 'the refused request posted nothing')
  step(`a plain Editor typing "@Agent hello" gets the stock "Reply" box and no choices; it posts an ordinary message, no Agent reply in 8 s; a forged request is refused (403: ${forgedBody.error})`)

  const viewer = await signIn(reader); await join(viewer, tokens.readOnly, true)
  await open(viewer, projectId, true)
  await viewer.page.waitForTimeout(1500)
  assert.equal(await viewer.page.locator('.review-panel-comment-input').count(), 0, 'no reply box for a read-only link user')
  const viewerForged = await viewer.context.request.post(base + `project/${projectId}/litralib/agent/comment`, { headers: { 'X-CSRF-Token': viewer.csrf }, data: { threadId, content: '@Agent hello', mode: 'ask' } })
  const viewerBody = await viewerForged.text()
  assert.equal(viewerForged.status(), 403, 'a read-only link user cannot ask the Agent: ' + viewerBody.slice(0, 200))
  // Writer's write-access check answers with Overleaf's "Restricted" page (a CSRF refusal would say so instead).
  assert.match(viewerBody, /Restricted, sorry you don.t have permission/, 'refused for access, not CSRF')
  assert.equal((await threads(owner, projectId))[threadId].messages.length, before + 1)
  step('a read-only link user (admin) sees no reply box; a forged request is refused (403)')

  // 5. The Agent user is hidden.
  await page.getByRole('button', { name: 'Share', exact: true }).first().click()
  const dialog = page.getByRole('dialog').first()
  await dialog.waitFor()
  // The member list has loaded once the owner shows in it.
  await dialog.getByText('Owner', { exact: true }).first().waitFor()
  const shared = await dialog.innerText()
  assert.doesNotMatch(shared, /\bAgent\b/, 'the share dialog lists no Agent')
  assert.ok(!shared.includes(AGENT_EMAIL))
  await page.keyboard.press('Escape')
  const contacts = await owner.context.request.get(base + 'user/contacts')
  if (contacts.ok()) assert.ok(!(await contacts.text()).includes(AGENT_EMAIL), 'the Agent is not a contact')
  const members = await owner.context.request.get(base + `project/${projectId}/members`)
  if (members.ok()) assert.ok(!(await members.text()).includes(agentUserId), 'the Agent is not a member')
  step(`the share dialog (and contacts ${contacts.status()}, members ${members.status()}) list no Agent`)
  const list = await owner.context.request.post(base + 'api/project', { headers: { 'X-CSRF-Token': owner.csrf }, data: { filters: {}, page: { size: 200 }, sort: { by: 'lastUpdated', order: 'desc' } } })
  if (list.ok()) {
    const listed = (await list.json()).projects ?? []
    assert.ok(listed.some(item => item.id === projectId), 'the project list answers with this paper')
    assert.deepEqual(listed.filter(item => item.owner?.id === agentUserId || item.owner?.email === AGENT_EMAIL || item.owner_ref === agentUserId).map(item => item.name), [], 'no project owned by the Agent')
  } else {
    // Writer's own project list page.
    await page.goto(base + 'project'); await page.waitForLoadState('networkidle')
    const blob = await page.locator('meta[name="ol-prefetchedProjectsBlob"]').getAttribute('content').catch(() => null)
    assert.ok(blob, 'the project list is readable (api/project answered ' + list.status() + ')')
    const listed = JSON.parse(blob).projects ?? []
    assert.deepEqual(listed.filter(item => item.owner?.id === agentUserId).map(item => item.name), [], 'no project owned by the Agent')
  }
  assert.equal(await mongo.db().collection('projects').countDocuments({ owner_ref: new ObjectId(agentUserId) }), 0, 'the Agent user owns no project')
  step(`the owner's project list (api/project ${list.status()}) shows no project owned by the Agent`)
  const adminUsers = await viewer.context.request.get(base + 'admin/user', { maxRedirects: 0 })
  if (adminUsers.status() === 200) {
    assert.ok(!(await adminUsers.text()).includes(AGENT_EMAIL), 'the admin user list hides the Agent')
    step('the admin user list does not show the Agent')
  } else step(`no admin user list in this Writer (admin/user answers ${adminUsers.status()}); not checked`)

  // 6. Clean run.
  await page.screenshot({ path: path.join(runtime, 'writing-comment-agent.png') })
  assert.deepEqual(problems, [])
  for (const audit of audits) audit.assertScoped()
  step('no page errors; every browser request stayed under Writer')
  console.log('\nCOMMENT AGENT NATIVE PASSED')
} catch (error) {
  for (const [index, context] of contexts.entries()) for (const page of context.pages()) await page.screenshot({ path: path.join(runtime, `comment-agent-failure-${index}.png`) }).catch(() => {})
  if (problems.length) console.log('problems:', problems)
  throw error
} finally {
  for (const context of contexts) await context.close().catch(() => {})
  await browser.close()
  await mongo.close().catch(() => {})
}
