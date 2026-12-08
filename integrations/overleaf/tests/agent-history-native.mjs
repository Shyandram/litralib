// Agent history (docs/superpowers/specs/2026-11-11-agent-history-design.md, with its chats addendum) on the native18320
// fixture + disposable library18319 with its canned agent runner (no model). Part a (R4a, Writer only):
// - an Agent change reaches History as the asker's version with origin litralib-agent and reads "(via Agent)"; its
//   Undo is a version of its own, "(Agent change undone)"; the asker's tab is not interrupted by either;
// - New chat, the chats list (title, last request, count), the current chat after a reload, open and continue,
//   rename, search (titles and requests), delete with a confirmation (the project keeps the change), "Show older"
//   (21 chats), "Delete all my Agent history here";
// - a collaborator sees none of the asker's chats; at phone width the list is one column with 44px targets.
// Part b (R4b, a library that lists conversation and history-notes): a follow-up in the same chat remembers the
// earlier requests ("Remembered N earlier request(s)"), a new chat remembers none, reopening a chat remembers all of it;
// a panel request gets .litralib/history.md with the Agent's version "(via Agent)"; a comment Ask gets neither; a
// collaborator's own request remembers none of the asker's. The canned runner echoes "Remembered: N" and
// "History: yes|no". The part comes from `--part a|b|ab` or AGENT_HISTORY_PART (the
// fixture runner passes no arguments); by default ab with a library that lists conversation and history-notes, else a.
// Synthetic projects only; never a live login or live library data.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const runtime = await fs.realpath(process.argv[2])
// Live library data this check must never touch: <workspace>/paperlib/web/data (LITRALIB_WORKSPACE overrides the workspace).
for (const live of [path.join(os.homedir(), '.pi'), path.join(process.env.LITRALIB_WORKSPACE || path.resolve(import.meta.dirname, '../../../..'), 'paperlib/web/data')]) if (runtime === live || runtime.startsWith(live + '/')) throw Error('Refusing a live Pi login or live library data')
const fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const remembers = ['conversation', 'history-notes'].every(feature => (fixture.agentFeatures ?? []).includes(feature))
const part = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : process.env.AGENT_HISTORY_PART || (remembers ? 'ab' : 'a')
if (!['a', 'b', 'ab'].includes(part)) throw Error('Use --part a, b or ab')
const { chromium } = await import('../../../web/node_modules/playwright/index.mjs')
const { auditMount } = await import('./fixture-browser.mjs')
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const contexts = [], problems = [], audits = []
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }

async function signIn(person, { phone = false } = {}) {
  const context = await browser.newContext(phone ? PHONE : { viewport: { width: 1440, height: 900 } })
  contexts.push(context)
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  const who = person.role + (phone ? ' (phone)' : '')
  page.on('pageerror', error => problems.push(`${who} pageerror: ${error.message}`))
  audits.push(auditMount(page, base))
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content'), person }
}
async function newProject(session, name) {
  const projectId = (await (await session.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': session.csrf }, data: { projectName: name, template: 'example' } })).json()).project_id
  assert.match(projectId, /^[0-9a-f]{24}$/)
  return projectId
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
const fileText = async (session, projectId, file) => (await sources(session, projectId)).find(doc => doc.path === file)?.text ?? null
async function saved(session, projectId, test, label) {
  let text = ''
  for (let i = 0; i < 24; i++) { text = await fileText(session, projectId, 'main.tex') ?? ''; if (test(text)) return text; await session.page.waitForTimeout(2500) }
  throw new Error(label + ' was not saved; main.tex starts:\n' + text.slice(0, 400))
}
const agent = (session, projectId, route = '', query = '') => session.context.request.get(base + `project/${projectId}/litralib/agent${route}${query}`)
const post = (session, projectId, route, data) => session.context.request.post(base + `project/${projectId}/litralib/agent/${route}`, { headers: { 'X-CSRF-Token': session.csrf }, data })
const agentTab = page => page.getByRole('tab', { name: 'Agent', exact: true }).click()
const panel = page => page.locator('.lt-agent')
const bar = page => page.locator('.lt-agent-bar')
// A turn by its exact request ("Fix the marker" is not "Fix the marker again").
const exactly = text => new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$')
const turn = (page, request) => panel(page).locator('.lt-agent-turn', { has: page.locator('.lt-agent-request', { hasText: exactly(request) }) })
async function ask(page, request) {
  const input = page.getByLabel('Ask the agent', { exact: true })
  await input.fill(request); await input.press('Enter')
}
async function settled(page, request) {
  const row = turn(page, request)
  await row.waitFor({ timeout: 30000 })
  // A request that changes nothing has an empty status line: wait until it is no longer under way.
  for (let i = 0; i < 120; i++) {
    const status = (await row.locator('.lt-agent-status').innerText().catch(() => '')).trim()
    if (!/Waiting|Starting|Working|Saving|Undoing/.test(status) && (await row.locator('.lt-agent-answer, .lt-agent-explanation').count())) return row
    await page.waitForTimeout(500)
  }
  throw new Error(`"${request}" did not settle:\n` + await panel(page).innerText().catch(() => '(no panel)'))
}
const listRows = page => panel(page).getByRole('list', { name: 'Your chats' }).locator(':scope > .lt-chat-row')
const rowTitles = async page => (await listRows(page).locator('.lt-chat-title').allInnerTexts()).map(text => text.trim())
async function openList(page) {
  if (!(await panel(page).locator('.lt-chats').count())) await bar(page).getByRole('button', { name: 'Your chats in this paper' }).click()
  await panel(page).locator('.lt-chats').waitFor()
}
const updatedExternally = page => page.getByRole('dialog').filter({ hasText: 'Document Updated Externally' })
// Project History's versions (the route History itself uses), polled until `want` finds one.
async function version(session, projectId, want, label) {
  for (let i = 0; i < 30; i++) {
    const response = await session.context.request.get(base + `project/${projectId}/updates?min_count=20`)
    if (response.ok()) { const found = (await response.json()).updates?.find(want); if (found) return found }
    await session.page.waitForTimeout(1000)
  }
  throw new Error(label + ' is not in History')
}
async function historyRows(page) {
  // History is in the titlebar's More menu.
  { await page.locator('.lt-titlebar').getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'History', exact: true }).click() }
  await page.locator('.history-react .change-list .history-version-details').first().waitFor()
  const texts = (await page.locator('.history-react .change-list .history-version-details').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim())
  await page.getByRole('button', { name: 'Back to editor' }).click()
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  return texts
}
async function addMarker(session, projectId) {
  const sheet = session.page.locator('.cm-content[contenteditable="true"]').first()
  await sheet.click(); await session.page.keyboard.press('Control+Home'); await session.page.keyboard.insertText('% FIXTURE_AGENT_TYPO\n')
  await saved(session, projectId, text => text.includes('FIXTURE_AGENT_TYPO'), 'the marker')
}

try {
  const pro = fixture.people.find(person => person.role === 'editor-pro'), editor = fixture.people.find(person => person.role === 'editor'), admin = fixture.people.find(person => person.role === 'admin')
  const owner = await signIn(pro), { page } = owner
  const projectId = await newProject(owner, 'Agent history fixture ' + part)
  assert.equal((await owner.context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await owner.context.request.get(base + `project/${projectId}/tokens`)).json()
  await open(owner, projectId)
  const proId = await page.locator('meta[name="ol-user_id"]').getAttribute('content')
  let interrupted = 0
  const watchNotice = setInterval(() => { void updatedExternally(page).count().then(count => { if (count) interrupted++ }).catch(() => {}) }, 400)

  if (part.includes('a')) {
    // 1. Probe: the Agent's change is the asker's version with origin litralib-agent.
    await addMarker(owner, projectId)
    await agentTab(page)
    await bar(page).getByText('New chat', { exact: true }).first().waitFor()
    await ask(page, 'Fix the marker')
    await turn(page, 'Fix the marker').getByText('Changed 1 file').waitFor({ timeout: 60000 })
    await saved(owner, projectId, text => text.includes('FIXTURE_AGENT_FIXED'), 'the Agent change')
    const applied = await version(owner, projectId, update => update.meta?.origin?.kind === 'litralib-agent', 'the Agent version')
    assert.ok(applied.meta.users.some(user => user?.id === proId), 'the asker is the author: ' + JSON.stringify(applied.meta.users.map(user => user?.id)))
    step('probe: the Agent change is a History version with origin litralib-agent, by the asker')
    assert.equal(await bar(page).locator('.lt-agent-bar-title').innerText(), 'Fix the marker', 'the first request names the chat')

    // 5. History's row reads "(via Agent)"; Undo is its own version, "(Agent change undone)".
    const rows = await historyRows(page)
    assert.match(rows[0], /\(via Agent\)/, rows[0])
    await agentTab(page)
    await turn(page, 'Fix the marker').getByRole('button', { name: "Undo the agent's changes" }).click()
    await turn(page, 'Fix the marker').locator('.lt-agent-status', { hasText: 'Undone' }).waitFor({ timeout: 30000 })
    await saved(owner, projectId, text => text.includes('FIXTURE_AGENT_TYPO') && !text.includes('FIXTURE_AGENT_FIXED'), 'the Undo')
    const undone = await version(owner, projectId, update => update.meta?.origin?.kind === 'litralib-agent-undo', 'the Undo version')
    assert.ok(undone.meta.users.some(user => user?.id === proId))
    await version(owner, projectId, update => update.meta?.origin?.kind === 'litralib-agent', 'the Agent version after the Undo')
    const after = await historyRows(page)
    assert.match(after[0], /\(Agent change undone\)/, after[0])
    assert.ok(after.some(text => /\(via Agent\)/.test(text)), 'the Agent version is still its own row')
    step('History: the Agent change reads "(via Agent)", its Undo is a newer row "(Agent change undone)"')
    await page.waitForTimeout(1500)
    assert.equal(interrupted, 0, 'the asker saw no "updated externally" notice')
    step('the asker\'s tab is not interrupted by either')

    // 2. A second request in the chat, then New chat and "add notes"; a reload keeps the current chat.
    await agentTab(page)
    await ask(page, 'Fix the marker again')
    await turn(page, 'Fix the marker again').getByText('Changed 1 file').waitFor({ timeout: 60000 })
    await bar(page).getByRole('button', { name: 'Start a new chat' }).click()
    await bar(page).locator('.lt-agent-bar-title', { hasText: 'New chat' }).waitFor()
    assert.equal(await turn(page, 'Fix the marker').count(), 0, 'the undone first request is not in the new chat')
    // The second one still has a place to keep or revert: it stays in view, labelled with its chat.
    await turn(page, 'Fix the marker again').locator('.lt-agent-where', { hasText: 'In another chat: Fix the marker' }).waitFor()
    await ask(page, 'add notes')
    const notes = await settled(page, 'add notes')
    await notes.getByText('<b>not html</b>', { exact: false }).waitFor()
    assert.equal(await notes.locator('b').count(), 0, 'the answer is text')
    await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
    await agentTab(page)
    await bar(page).locator('.lt-agent-bar-title', { hasText: 'add notes' }).waitFor()
    await turn(page, 'add notes').waitFor()
    step('New chat starts an empty chat; the next request names it; after a reload it is still the current chat')

    await openList(page)
    await panel(page).getByText('Rename', { exact: true }).first().waitFor()
    assert.deepEqual(await rowTitles(page), ['add notes', 'Fix the marker'])
    const metas = (await listRows(page).locator('.lt-chat-meta').allInnerTexts()).map(text => text.trim())
    assert.match(metas[0], /^Today \d\d:\d\d · 1 request$/); assert.match(metas[1], /^Today \d\d:\d\d · 2 requests$/)
    step(`Chats lists both, newest first: ${metas.join(' | ')}`)

    // 3. Open the first chat and continue it.
    await listRows(page).filter({ hasText: 'Fix the marker' }).locator('.lt-chat-open').click()
    await bar(page).locator('.lt-agent-bar-title', { hasText: 'Fix the marker' }).waitFor()
    await turn(page, 'Fix the marker again').waitFor()
    assert.equal(await turn(page, 'Fix the marker again').locator('.lt-agent-where').count(), 0, 'in its own chat it needs no label')
    await ask(page, 'third request')
    await settled(page, 'third request')
    await openList(page)
    await listRows(page).first().locator('.lt-chat-meta', { hasText: '3 requests' }).waitFor()
    assert.deepEqual(await rowTitles(page), ['Fix the marker', 'add notes'])
    step('opening a chat continues it: the third request joins it and it moves to the top with 3 requests')

    // 4. Rename it; search by its new name and for a request.
    await listRows(page).first().getByRole('button', { name: 'Rename Fix the marker' }).click()
    const name = panel(page).getByLabel('Chat name')
    await name.fill('Marker work'); await name.press('Enter')
    await listRows(page).locator('.lt-chat-title', { hasText: 'Marker work' }).waitFor()
    const search = panel(page).getByLabel('Search your chats')
    await search.fill('marker work')
    const matching = panel(page).getByRole('list', { name: 'Chats that match' })
    await matching.locator('.lt-chat-title', { hasText: 'Marker work' }).waitFor()
    await search.fill('add notes')
    await matching.getByRole('list', { name: 'Requests in add notes' }).getByText('add notes', { exact: true }).waitFor()
    assert.equal(await matching.locator('.lt-chat-title', { hasText: 'Marker work' }).count(), 0)
    await search.press('Escape')
    await panel(page).getByRole('list', { name: 'Your chats' }).waitFor()
    step('rename, then search finds the chat by its new name and "add notes" under its chat')

    // 11. Phone width: one column, 44px targets, no sideways scroll; a chat opens.
    const phone = await signIn(pro, { phone: true })
    await phone.page.goto(base + 'project/' + projectId)
    await phone.page.locator('.cm-content[contenteditable="true"]').first().waitFor()
    await phone.page.getByRole('navigation', { name: 'Writer view' }).getByRole('button', { name: 'Agent', exact: true }).tap()
    await bar(phone.page).getByRole('button', { name: 'Your chats in this paper' }).tap()
    await listRows(phone.page).first().waitFor()
    for (const target of await panel(phone.page).locator('.lt-agent-bar-button, .lt-chat-open, .lt-chat-actions .btn').all()) {
      const box = await target.boundingBox()
      if (box) assert.ok(box.height >= 44 && box.width >= 44, 'a 44px target: ' + JSON.stringify(box) + ' ' + await target.innerText())
    }
    const [first, second] = await Promise.all([listRows(phone.page).nth(0).boundingBox(), listRows(phone.page).nth(1).boundingBox()])
    assert.ok(second.y >= first.y + first.height - 1 && Math.abs(first.x - second.x) < 2, 'one column')
    assert.ok(await phone.page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1), 'no sideways scroll')
    await phone.page.screenshot({ path: path.join(runtime, 'agent-history-phone.png') })
    await listRows(phone.page).filter({ hasText: 'add notes' }).locator('.lt-chat-open').tap()
    await turn(phone.page, 'add notes').waitFor()
    // The desktop tab keeps the chat it shows although the phone made another one current: each panel read (here two
    // setting changes) asks for the tab's own chat.
    await bar(page).getByRole('button', { name: 'Back to the chat' }).click()
    await bar(page).locator('.lt-agent-bar-title', { hasText: 'Marker work' }).waitFor()
    // "When the Agent edits" sits behind the gear in the Agent's bar.
    const gear = bar(page).getByRole('button', { name: 'Agent settings' })
    if ((await gear.getAttribute('aria-expanded')) !== 'true') await gear.click()
    const editsSelect = page.getByLabel('When the Agent edits')
    for (const mode of ['plain', 'mark']) {
      await editsSelect.selectOption(mode)
      await page.waitForFunction(() => !document.getElementById('lt-agent-edits')?.disabled)
      await page.waitForTimeout(500)
    }
    assert.equal((await bar(page).locator('.lt-agent-bar-title').innerText()).trim(), 'Marker work', 'the desktop tab still shows its chat')
    await turn(page, 'third request').waitFor()
    // Opening it there made it current: back to the one the desktop was in.
    await post(owner, projectId, 'open-chat', { chat: (await (await agent(owner, projectId, '/chats')).json()).chats.find(chat => chat.title === 'Marker work').id })
    step('phone: the chats list is one column with 44px targets and no sideways scroll; a chat opens; the desktop tab keeps its own chat')

    // 7. Delete a chat behind its confirmation: the project keeps its change.
    await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor(); await agentTab(page)
    await openList(page)
    const deleteButton = listRows(page).filter({ hasText: 'add notes' }).getByRole('button', { name: 'Delete add notes' })
    await deleteButton.click()
    const confirmation = panel(page).getByRole('alertdialog', { name: 'Delete add notes?' })
    await confirmation.getByText('Delete this chat? Its changes stay in your paper; Undo for them goes.').waitFor()
    // It takes focus and describes itself with its question; Escape cancels it and focus goes back to Delete.
    assert.ok(await confirmation.evaluate(node => node === document.activeElement), 'the confirmation has focus')
    assert.equal(await confirmation.evaluate(node => document.getElementById(node.getAttribute('aria-describedby'))?.textContent), 'Delete this chat? Its changes stay in your paper; Undo for them goes.')
    await page.keyboard.press('Escape')
    await confirmation.waitFor({ state: 'detached' })
    assert.ok(await deleteButton.evaluate(node => node === document.activeElement), 'focus is back on Delete')
    assert.deepEqual(await rowTitles(page), ['Marker work', 'add notes'], 'Escape deleted nothing')
    await deleteButton.click()
    await confirmation.getByRole('button', { name: 'Delete chat' }).click()
    for (let i = 0; i < 20 && (await rowTitles(page)).includes('add notes'); i++) await page.waitForTimeout(250)
    assert.deepEqual(await rowTitles(page), ['Marker work'])
    assert.ok((await sources(owner, projectId)).some(doc => doc.path === 'agent-notes.md'), 'the project keeps the deleted chat\'s change')
    step('deleting a chat asks first (focused; Escape cancels back to Delete), removes it from the list, and leaves the project as it was')

    // 8. A collaborator sees none of the asker's chats.
    const collaborator = await signIn(editor)
    assert.equal((await collaborator.context.request.post(base + tokens.readAndWrite + '/grant', { headers: { 'X-CSRF-Token': collaborator.csrf }, data: { confirmedByUser: true } })).status(), 200)
    const asker = await (await agent(owner, projectId, '/chats')).json()
    const theirs = await agent(collaborator, projectId, '/chats')
    assert.equal(theirs.status(), 200); assert.deepEqual((await theirs.json()).chats, [])
    assert.equal((await agent(collaborator, projectId, '/chat', `?chat=${asker.chats[0].id}`)).status(), 404)
    assert.equal((await agent(collaborator, projectId, '/chats', '?q=marker')).status(), 200)
    assert.deepEqual((await (await agent(collaborator, projectId, '/chats', '?q=marker')).json()).groups, [])
    assert.equal((await post(collaborator, projectId, 'delete-chat', { chat: asker.chats[0].id, confirm: true })).status(), 404)
    await open(collaborator, projectId)
    await agentTab(collaborator.page)
    await openList(collaborator.page)
    await panel(collaborator.page).getByText('No chats yet', { exact: false }).waitFor()
    // Their History still shows the version, by the asker, with the badge.
    const theirRows = await historyRows(collaborator.page)
    assert.ok(theirRows.some(text => /\(via Agent\)/.test(text) && !/\bYou \(via Agent\)/.test(text)), theirRows.slice(0, 3).join(' | '))
    step('a collaborator lists no chats, cannot read or delete the asker\'s, and sees the version "(via Agent)" in History')

    // 9. Show older: the Admin fills 21 chats (each settled before the next).
    const boss = await signIn(admin)
    const filled = await newProject(boss, 'Agent history many chats')
    for (let i = 0; i < 21; i++) {
      for (let attempt = 0; ; attempt++) {
        const response = await post(boss, filled, 'start', { prompt: `Older chat ${String(i).padStart(2, '0')}`, chat: null })
        if (response.status() === 429 && attempt < 6) { await boss.page.waitForTimeout(15000); continue }
        assert.equal(response.status(), 200, 'start ' + i + ': ' + await response.text())
        break
      }
      for (let wait = 0; ; wait++) {
        const read = await agent(boss, filled)
        if (read.ok() && (await read.json()).turns.every(item => !['queued', 'starting', 'running', 'applying'].includes(item.status))) break
        assert.ok(wait < 120, 'chat ' + i + ' did not settle')
        await boss.page.waitForTimeout(1000)
      }
    }
    await open(boss, filled)
    await agentTab(boss.page)
    await openList(boss.page)
    await listRows(boss.page).nth(19).waitFor()
    assert.equal(await listRows(boss.page).count(), 20)
    assert.equal((await rowTitles(boss.page))[0], 'Older chat 20')
    await panel(boss.page).getByRole('button', { name: 'Show older', exact: true }).click()
    await listRows(boss.page).nth(20).waitFor()
    assert.equal(await listRows(boss.page).count(), 21)
    assert.equal((await rowTitles(boss.page))[20], 'Older chat 00')
    assert.equal(await panel(boss.page).getByRole('button', { name: 'Show older', exact: true }).count(), 0)
    step('the list shows 20 chats; Show older adds the 21st')

    // 10. Delete all: the list is empty and the project is unchanged.
    const before = await fileText(owner, projectId, 'main.tex')
    await openList(page)
    await panel(page).getByRole('button', { name: 'Delete all my Agent history here' }).click()
    const all = panel(page).getByRole('alertdialog', { name: 'Delete all your Agent history here?' })
    await all.getByText("Delete all your Agent requests in this paper? Their records go, and Undo for their changes goes too. Your paper's text is not changed. Waiting requests and suggestions you have not applied stay.").waitFor()
    await all.getByRole('button', { name: 'Delete all', exact: true }).click()
    await panel(page).getByText('No chats yet', { exact: false }).waitFor()
    assert.deepEqual((await (await agent(owner, projectId, '/chats')).json()).chats, [])
    assert.equal(await fileText(owner, projectId, 'main.tex'), before, 'the project is unchanged')
    await bar(page).getByRole('button', { name: 'Back to the chat' }).click()
    await bar(page).locator('.lt-agent-bar-title', { hasText: 'New chat' }).waitFor()
    step('Delete all empties the list and leaves the project as it was')
  }

  if (part.includes('b')) {
    assert.ok((fixture.agentFeatures ?? []).includes('conversation') && fixture.agentFeatures.includes('history-notes'), 'part b needs a library that lists conversation and history-notes')
    const memoryProject = await newProject(owner, 'Agent memory fixture')
    assert.equal((await owner.context.request.post(base + `project/${memoryProject}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
    await open(owner, memoryProject)
    await addMarker(owner, memoryProject)
    await agentTab(page)
    const answer = async request => (await (await settled(page, request)).locator('.lt-agent-answer').innerText()).replace(/[ \t]+/g, ' ')
    // 1. A follow-up remembers the request before it.
    await ask(page, 'fix the marker')
    assert.match(await answer('fix the marker'), /\nRemembered: 0\n/)
    await saved(owner, memoryProject, text => text.includes('FIXTURE_AGENT_FIXED'), 'the Agent change')
    await ask(page, 'make that shorter')
    const shorter = await answer('make that shorter')
    assert.match(shorter, /\nRemembered: 1\n/)
    assert.match(shorter, /\nHistory: yes\n/)
    await turn(page, 'make that shorter').locator('.lt-agent-memory', { hasText: exactly('Remembered 1 earlier request') }).waitFor()
    assert.equal(await turn(page, 'fix the marker').locator('.lt-agent-memory').count(), 0, 'the first request remembered nothing')
    step('a follow-up in the same chat remembers the request before it: "Remembered 1 earlier request"')

    // 2. New chat remembers nothing; reopening the first chat remembers both.
    await bar(page).getByRole('button', { name: 'Start a new chat' }).click()
    await bar(page).locator('.lt-agent-bar-title', { hasText: 'New chat' }).waitFor()
    assert.equal(await turn(page, 'make that shorter').count(), 0, 'the new chat does not show the first one')
    await ask(page, 'something else')
    assert.match(await answer('something else'), /\nRemembered: 0\n/)
    await openList(page)
    await listRows(page).nth(1).waitFor()
    assert.deepEqual(await rowTitles(page), ['something else', 'fix the marker'])
    await listRows(page).filter({ hasText: 'fix the marker' }).locator('.lt-chat-open').click()
    await bar(page).locator('.lt-agent-bar-title', { hasText: 'fix the marker' }).waitFor()
    await ask(page, 'once more')
    const more = await answer('once more')
    assert.match(more, /\nRemembered: 2\n/)
    await turn(page, 'once more').locator('.lt-agent-memory', { hasText: exactly('Remembered 2 earlier requests') }).waitFor()
    step('New chat remembers nothing ("Remembered: 0"); reopening the first chat remembers both ("Remembered: 2")')

    // 3. The History note names the Agent's version.
    assert.match(more, /\nHistory line: - \d{4}-\d\d-\d\d \d\d:\d\d UTC · [^\n]+ \(via Agent\) · main\.tex/, more)
    assert.doesNotMatch(more, /@/, 'no email in the History note')
    assert.doesNotMatch(more, /A collaborator \(via Agent\)/, 'the asker is named')
    step('the History note reaches the Agent with the Agent\'s version "(via Agent)" on main.tex')

    // 4. A comment Ask remembers nothing and reads no History.
    for (let tries = 0; tries < 30 && !(await (await agent(owner, memoryProject)).json()).access?.comments; tries++) await page.waitForTimeout(1000)
    await page.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true }).click()
    await page.locator('.review-panel-entry, .review-panel-empty-state').first().waitFor()
    const line = page.locator('.cm-line', { hasText: 'FIXTURE_AGENT_FIXED' }).first()
    await line.scrollIntoViewIfNeeded()
    const box = await line.boundingBox()
    await page.mouse.move(box.x + 4, box.y + box.height / 2); await page.mouse.down()
    await page.mouse.move(box.x + Math.min(box.width - 4, 160), box.y + box.height / 2, { steps: 6 }); await page.mouse.up()
    // The selection is the Agent's marked change, where the selection bar stays away: the shortcut comments.
    await page.keyboard.press('Control+Shift+C')
    await page.getByLabel(/Add your comment here|Comment or mention/).first().click(); await page.keyboard.type('what is this marker')
    const sent = page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages$/.test(response.url()) && response.request().method() === 'POST')
    await page.locator('.review-panel-entry').getByRole('button', { name: 'Comment', exact: true }).click()
    const threadId = (await sent).url().match(/\/thread\/([0-9a-f]{24})\/messages$/)[1]
    await page.locator('.review-panel-entry', { hasText: 'what is this marker' }).first().waitFor()
    // The comment's place reaches the server a moment after its message.
    let asked = null
    for (let i = 0; i < 15; i++) {
      asked = await post(owner, memoryProject, 'comment', { threadId, content: '@Agent is it?', mode: 'ask' })
      if (asked.status() !== 409 && asked.status() !== 404) break
      await page.waitForTimeout(1000)
    }
    assert.equal(asked.status(), 200, await asked.text())
    let reply = null
    for (let i = 0; i < 60 && !reply; i++) {
      const thread = (await (await owner.context.request.get(base + `project/${memoryProject}/threads`)).json())[threadId]
      reply = thread?.messages?.find(message => /Mode: ask/.test(message.content ?? ''))?.content ?? null
      if (!reply) await page.waitForTimeout(1000)
    }
    assert.ok(reply, 'the Agent answered in the thread')
    assert.match(reply, /\nRemembered: 0\n/); assert.match(reply, /\nHistory: no(\n|$)/)
    step('a comment Ask remembers nothing and reads no History ("Remembered: 0", "History: no")')

    // 5. A collaborator's own request remembers none of the asker's.
    const boss = await signIn(admin)
    const link = (await (await owner.context.request.get(base + `project/${memoryProject}/tokens`)).json()).readAndWrite
    assert.equal((await boss.context.request.post(base + link + '/grant', { headers: { 'X-CSRF-Token': boss.csrf }, data: { confirmedByUser: true } })).status(), 200)
    await open(boss, memoryProject)
    await agentTab(boss.page)
    await ask(boss.page, 'collaborator request')
    assert.match((await (await settled(boss.page, 'collaborator request')).locator('.lt-agent-answer').innerText()), /\nRemembered: 0\n/)
    step('a collaborator\'s own request remembers none of the asker\'s ("Remembered: 0")')
  }

  clearInterval(watchNotice)
  if (problems.length) console.log('problems:', problems)
  assert.deepEqual(problems, [])
  console.log(`\nAGENT HISTORY NATIVE PASSED (${part})`)
} catch (error) {
  for (const [index, context] of contexts.entries()) for (const [at, page] of context.pages().entries()) await page.screenshot({ path: path.join(runtime, `agent-history-failure-${index}-${at}.png`) }).catch(() => {})
  if (problems.length) console.log('problems:', problems)
  throw error
} finally {
  for (const context of contexts) await context.close().catch(() => {})
  await browser.close()
}
for (const audit of audits) audit.assertScoped()
