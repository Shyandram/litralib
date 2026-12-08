// The library's Writing page manages real Writer projects, on the actual native 18320 fixture + disposable library 18319
// (synthetic data only): an Editor Pro creates two blank projects from the page, renames one in place, makes a copy,
// archives and restores, trashes and restores, trashes the copy and deletes it forever (with the confirmation), reads
// the download link and fetches the zip, and bulk-archives. An Editor given read-only access sees the project under
// "Shared with you" with the owner's name, is refused a rename and a delete, and moves it to Trash and leaves it while
// the owner keeps it. After each step Writer's own state (its projects collection, and its project list when the route
// answers) is checked, not only the page.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const created = []
const pageErrors = []
let owner, reader, ownerId
const prefix = 'Manage fixture ' + Math.random().toString(36).slice(2, 8)

async function writerLogin(person, label, viewport = { width: 1440, height: 1000 }) {
  const context = await browser.newContext({ viewport })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.on('pageerror', error => pageErrors.push(`${label}: ${error.message}`))
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}
async function until(check, label, ms = 15000) { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 150))) if (await check()) return; throw Error('Timed out: ' + label) }
const projectFrom = url => /\/writer\/project\/([a-f0-9]{24})/.exec(url)?.[1]
const projects = () => mongo.db().collection('projects')
const has = (list, id) => Array.isArray(list) && list.some(item => String(item) === String(id))
const userOf = person => mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': person.accountId }, { projection: { _id: 1, email: 1, first_name: 1, last_name: 1 } })
// The name the library shows for a person (Writer's displayName): first and last name, else the email's local part.
const displayName = user => ([user.first_name, user.last_name].map(part => typeof part === 'string' ? part.trim() : '').filter(Boolean).join(' ') || String(user.email ?? '').split('@')[0].trim()).slice(0, 200)
// Writer's own record of a project, from this person's side (null: Writer no longer has it).
async function writerState(id, userId = ownerId) {
  const project = await projects().findOne({ _id: new ObjectId(id) }, { projection: { name: 1, archived: 1, trashed: 1, owner_ref: 1, readOnly_refs: 1, collaberator_refs: 1 } })
  return project && { name: project.name, archived: has(project.archived, userId), trashed: has(project.trashed, userId), owner: String(project.owner_ref), member: has(project.readOnly_refs, userId) || has(project.collaberator_refs, userId) }
}
const writerIs = (id, expected, label, userId = ownerId) => until(async () => { const state = await writerState(id, userId); return state && Object.entries(expected).every(([key, value]) => state[key] === value) }, `Writer says ${label}`)
  .catch(async error => { throw Error(`${error.message}; Writer has ${JSON.stringify(await writerState(id, userId))}`) })
// Writer's own project list as JSON, when the route answers (null otherwise: the Mongo record above is then the check).
async function writerListed(who) {
  const response = await who.context.request.get(base + 'user/projects').catch(() => null)
  if (!response || response.status() !== 200) return null
  const body = await response.json().catch(() => null)
  return Array.isArray(body?.projects) ? body.projects.map(item => ({ id: String(item._id ?? item.id), name: item.name })) : null
}

// The Writing page, for one signed-in person.
function pageOf(who) {
  const { page } = who
  const ui = {
    open: async () => { await page.goto(fixture.origin + '/writing.html'); await page.locator('#writing-ready').waitFor({ state: 'visible', timeout: 20000 }) },
    statusIs: (text, timeout = 30000) => page.waitForFunction(expected => document.querySelector('#writing-status')?.textContent === expected, text, { timeout })
      .catch(async error => { throw Error(`${error.message}; the status line says ${JSON.stringify(await page.locator('#writing-status').textContent())}`) }),
    row: name => page.locator('#writing-projects li').filter({ has: page.getByRole('link', { name, exact: true }) }),
    view: label => page.locator('.writing-filter', { hasText: label }).click(),
    count: async key => Number(await page.locator(`[data-count="${key}"]`).textContent()),
    menuOf: async name => { await ui.row(name).getByRole('button', { name: 'More actions for ' + name }).click(); const menu = page.getByRole('menu', { name: 'Actions for ' + name }); await menu.waitFor(); return menu },
    act: async (name, item) => { const menu = await ui.menuOf(name); await menu.getByRole('menuitem', { name: item, exact: true }).click() },
    shown: async (name, expected, label) => until(async () => (await ui.row(name).count()) === (expected ? 1 : 0), `${label}: row “${name}” ${expected ? 'present' : 'gone'}`)
      .catch(async error => { throw Error(`${error.message}; rows now: ${JSON.stringify(await page.locator('#writing-projects .writing-name').allTextContents())}`) }),
  }
  return ui
}

try {
  await mongo.connect()
  const pro = fixture.people.find(person => person.role === 'editor-pro'), editor = fixture.people.find(person => person.role === 'editor')
  assert.ok(pro && editor, 'the fixture has an Editor Pro and an Editor')
  owner = await writerLogin(pro, 'owner'); reader = await writerLogin(editor, 'reader')
  const ownerUser = await userOf(pro), readerUser = await userOf(editor)
  assert.ok(ownerUser && readerUser, 'both people have Writer accounts')
  ownerId = ownerUser._id
  const ownerName = displayName(ownerUser)
  const ui = pageOf(owner), page = owner.page
  const nameA = `${prefix} A`, nameB = `${prefix} B`, renamed = `${prefix} A renamed`, copyName = `${renamed} (copy)`
  let idA, idB, idCopy

  // 1. Two blank projects from the page; each row shows the owner as You and an Updated line.
  for (const name of [nameA, nameB]) {
    await ui.open()
    if (await page.locator('#writing-new').isHidden()) await page.getByRole('button', { name: 'New project' }).click()
    assert.equal(await page.locator('#writing-start').inputValue(), '', 'Blank project is the start')
    await page.getByLabel('Project name').fill(name)
    await page.locator('#writing-create').click()
    await page.waitForURL(url => Boolean(projectFrom(String(url))), { timeout: 60000 })
    const id = projectFrom(page.url()); created.push(id)
    if (name === nameA) idA = id; else idB = id
    assert.equal((await writerState(id)).name, name)
  }
  assert.notEqual(idA, idB)
  await ui.open()
  for (const name of [nameA, nameB]) {
    await ui.shown(name, true, 'created')
    const cells = await ui.row(name).locator('.writing-cell').allTextContents()
    assert.equal(cells[0], 'You', `${name}: owner shown as You`)
    assert.match(cells[1], /^Updated /, `${name}: an Updated line: ${cells[1]}`)
  }
  step(`library Writing page: two blank projects “${nameA}” and “${nameB}” created from the page; both rows show owner You and an Updated line`)

  // 2. Rename A from the row menu, in place.
  await ui.act(nameA, 'Rename')
  const field = page.getByRole('textbox', { name: 'New name for ' + nameA })
  await field.waitFor()
  await field.fill(renamed); await page.keyboard.press('Enter')
  await ui.statusIs('Renamed.')
  await ui.shown(renamed, true, 'rename'); await ui.shown(nameA, false, 'rename')
  await writerIs(idA, { name: renamed }, 'the new name')
  const listed = await writerListed(owner)
  if (listed) assert.ok(listed.some(item => item.id === idA && item.name === renamed), 'Writer’s project list shows the new name: ' + JSON.stringify(listed.filter(item => item.id === idA)))
  step(`Rename: Enter saves in place, the row shows “${renamed}”, Writer’s record${listed ? ' and its project list' : ' (its list route did not answer; record only)'} agree`)

  // 3. Make a copy of A.
  await ui.act(renamed, 'Make a copy')
  await ui.statusIs(`Copied as “${copyName}”.`, 90000)
  await ui.shown(copyName, true, 'copy')
  await until(async () => Boolean(await projects().findOne({ owner_ref: ownerId, name: copyName })), 'Writer has the copy')
  idCopy = String((await projects().findOne({ owner_ref: ownerId, name: copyName }))._id); created.push(idCopy)
  assert.notEqual(idCopy, idA)
  assert.equal((await ui.row(copyName).locator('.writing-cell').allTextContents())[0], 'You', 'the copy is the owner’s own')
  assert.equal((await writerState(idA)).name, renamed, 'the original keeps its name')
  step(`Make a copy: a new row “${copyName}” (project ${idCopy}) exists in Writer, owned by the same person`)

  // 4. Archive B and back.
  const archivedBefore = await ui.count('archived')
  await ui.act(nameB, 'Archive')
  await ui.statusIs('Archived.')
  await ui.shown(nameB, false, 'archive (All projects)')
  await until(async () => (await ui.count('archived')) === archivedBefore + 1, 'the Archived count goes up by one')
  await writerIs(idB, { archived: true, trashed: false }, 'B archived for the owner')
  await ui.view('Archived'); await ui.shown(nameB, true, 'archive (Archived view)')
  await ui.view('All projects'); await ui.shown(nameB, false, 'archive (still out of All)')
  await ui.view('Archived')
  await ui.act(nameB, 'Unarchive')
  await ui.statusIs('Moved out of the archive.')
  await ui.shown(nameB, false, 'unarchive (leaves Archived)')
  await until(async () => (await ui.count('archived')) === archivedBefore, 'the Archived count is back')
  await writerIs(idB, { archived: false, trashed: false }, 'B unarchived')
  await ui.view('All projects'); await ui.shown(nameB, true, 'unarchive (back in All)')
  step('Archive: B leaves All projects and shows under Archived (count +1), Writer has it archived for the owner; Unarchive puts it back')

  // 5. Move B to trash and restore.
  const trashBefore = await ui.count('trash')
  await ui.act(nameB, 'Move to trash')
  await ui.statusIs('Moved to trash.')
  await ui.shown(nameB, false, 'trash (All projects)')
  await until(async () => (await ui.count('trash')) === trashBefore + 1, 'the Trash count goes up by one')
  await writerIs(idB, { trashed: true, archived: false }, 'B trashed for the owner')
  await ui.view('Archived'); await ui.shown(nameB, false, 'trash (not under Archived)')
  await ui.view('Yours'); await ui.shown(nameB, false, 'trash (not under Yours)')
  await ui.view('Trash'); await ui.shown(nameB, true, 'trash (Trash view)')
  await ui.act(nameB, 'Restore')
  await ui.statusIs('Restored.')
  await ui.shown(nameB, false, 'restore (leaves Trash)')
  await writerIs(idB, { trashed: false, archived: false }, 'B restored')
  await ui.view('All projects'); await ui.shown(nameB, true, 'restore (back in All)')
  step('Move to trash: B shows only under Trash (count +1), Writer has it trashed for the owner; Restore puts it back')

  // 6. Trash the copy, then Delete forever with the confirmation.
  await ui.act(copyName, 'Move to trash')
  await ui.statusIs('Moved to trash.')
  await writerIs(idCopy, { trashed: true }, 'the copy trashed')
  await ui.view('Trash'); await ui.shown(copyName, true, 'copy in Trash')
  const menu = await ui.menuOf(copyName)
  assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['Restore', 'Download', 'Delete forever…'], 'the Trash menu of an owned project')
  await menu.getByRole('menuitem', { name: 'Delete forever…' }).click()
  const dialog = page.getByRole('dialog', { name: `Delete “${copyName}” forever?` })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: 'Delete forever' }).click()
  await ui.statusIs('Deleted forever.')
  await ui.shown(copyName, false, 'delete forever')
  await until(async () => !(await writerState(idCopy)), 'Writer no longer has the copy')
  const afterDelete = await writerListed(owner)
  if (afterDelete) assert.equal(afterDelete.some(item => item.id === idCopy), false, 'Writer’s project list no longer shows the copy')
  for (const label of ['All projects', 'Yours', 'Shared with you', 'Archived', 'Trash']) { await ui.view(label); assert.equal(await ui.row(copyName).count(), 0, `gone from ${label}`) }
  await ui.open()
  for (const label of ['All projects', 'Archived', 'Trash']) { await ui.view(label); assert.equal(await ui.row(copyName).count(), 0, `gone from ${label} after a reload`) }
  await ui.view('All projects')
  step('Delete forever: the copy is trashed, the dialog names it, confirming removes it from every view (also after a reload) and Writer no longer has it for the owner')

  // 7. Download: Writer's own zip, fetched as the signed-in person.
  const downloadMenu = await ui.menuOf(renamed)
  const href = await downloadMenu.getByRole('menuitem', { name: 'Download', exact: true }).getAttribute('href')
  assert.ok(href.startsWith(base) && href.endsWith(`/project/${idA}/download/zip`), 'Download is a link to Writer’s zip: ' + href)
  await page.keyboard.press('Escape')
  const zip = await owner.context.request.get(href)
  assert.equal(zip.status(), 200, 'the zip download answers 200')
  assert.match(zip.headers()['content-type'] ?? '', /zip/i)
  const bytes = await zip.body()
  assert.ok(bytes.length > 22 && bytes.subarray(0, 2).toString('latin1') === 'PK', 'the body is a zip archive')
  step(`Download: the row's entry links to ${href.slice(base.length)}; fetching it signed in gives 200, ${zip.headers()['content-type']}, ${bytes.length} bytes starting PK`)

  // 8. Sharing: the Editor is a read-only member of A, added directly as git-native does.
  const stranger = pageOf(reader)
  await stranger.open()
  assert.equal(await stranger.row(renamed).count(), 0, 'not a member yet: the project is not listed')
  await projects().updateOne({ _id: new ObjectId(idA) }, { $addToSet: { readOnly_refs: readerUser._id } })
  await stranger.open()
  await stranger.view('Shared with you'); await stranger.shown(renamed, true, 'shared project')
  await stranger.view('Yours'); assert.equal(await stranger.row(renamed).count(), 0, 'not under Yours')
  await stranger.view('Shared with you')
  const cells = await stranger.row(renamed).locator('.writing-cell').allTextContents()
  assert.notEqual(cells[0], 'You'); assert.equal(cells[0], ownerName, 'the owner’s name is shown')
  const sharedMenu = await stranger.menuOf(renamed)
  const items = await sharedMenu.getByRole('menuitem').allTextContents()
  assert.ok(!items.includes('Rename') && !items.some(text => /Delete forever/.test(text)), 'no Rename and no Delete forever for a collaborator: ' + items.join(', '))
  assert.deepEqual(items, ['Make a copy', 'Download', 'Archive', 'Move to trash'])
  await reader.page.keyboard.press('Escape')
  const refusedRename = await reader.context.request.post(`${fixture.origin}/api/writing/projects/${idA}/manage`, { headers: { Origin: fixture.origin }, data: { action: 'rename', name: 'Taken over' } })
  assert.equal(refusedRename.status(), 409, await refusedRename.text())
  assert.equal((await refusedRename.json()).error?.message, 'Only the owner can rename this project.')
  const refusedDelete = await reader.context.request.post(`${fixture.origin}/api/writing/projects/${idA}/manage`, { headers: { Origin: fixture.origin }, data: { action: 'delete' } })
  assert.equal(refusedDelete.status(), 409, await refusedDelete.text())
  assert.equal((await refusedDelete.json()).error?.message, 'Only the owner can delete this project.')
  assert.equal((await writerState(idA)).name, renamed, 'the refused rename changed nothing')
  step(`Sharing: the Editor sees “${renamed}” under Shared with you owned by ${ownerName} (not You); no Rename or Delete forever; a direct rename is refused (409, “Only the owner can rename this project.”) and so is a delete`)

  await stranger.act(renamed, 'Move to trash')
  await stranger.statusIs('Moved to trash.')
  await writerIs(idA, { trashed: true, member: true }, 'A trashed for the reader', readerUser._id)
  assert.equal((await writerState(idA)).trashed, false, 'the owner’s side is not trashed')
  await stranger.view('Trash'); await stranger.shown(renamed, true, 'reader’s Trash')
  const leaveMenu = await stranger.menuOf(renamed)
  assert.deepEqual(await leaveMenu.getByRole('menuitem').allTextContents(), ['Restore', 'Download', 'Leave…'])
  await leaveMenu.getByRole('menuitem', { name: 'Leave…' }).click()
  const leaveDialog = reader.page.getByRole('dialog', { name: `Leave “${renamed}”?` })
  await leaveDialog.waitFor()
  await leaveDialog.getByRole('button', { name: 'Leave', exact: true }).click()
  await stranger.statusIs('You left the project.')
  await stranger.shown(renamed, false, 'leave')
  await writerIs(idA, { member: false }, 'the reader no longer a member', readerUser._id)
  await stranger.open()
  for (const label of ['All projects', 'Shared with you', 'Archived', 'Trash']) { await stranger.view(label); assert.equal(await stranger.row(renamed).count(), 0, `gone for the reader from ${label}`) }
  const kept = await writerState(idA)
  assert.ok(kept && kept.owner === String(ownerId) && kept.name === renamed, 'the owner still has the project in Writer')
  await ui.open(); await ui.shown(renamed, true, 'the owner still lists A')
  step('Leave: the Editor moves the shared project to Trash (the owner’s side untouched), confirms Leave, and it is gone for them; the owner still has it in Writer and on the page')

  // 9. Bulk: select both, Archive, then Unarchive.
  await ui.open()
  await ui.row(renamed).getByRole('checkbox').check(); await ui.row(nameB).getByRole('checkbox').check()
  const bulk = page.getByRole('group', { name: 'Selected projects' })
  assert.equal(await bulk.locator('#writing-bulk-count').textContent(), '2 selected')
  await bulk.getByRole('button', { name: 'Archive', exact: true }).click()
  await ui.statusIs('2 done.')
  await ui.shown(renamed, false, 'bulk archive (All)'); await ui.shown(nameB, false, 'bulk archive (All)')
  await writerIs(idA, { archived: true }, 'A archived in bulk'); await writerIs(idB, { archived: true }, 'B archived in bulk')
  await ui.view('Archived'); await ui.shown(renamed, true, 'bulk archive (Archived)'); await ui.shown(nameB, true, 'bulk archive (Archived)')
  await ui.row(renamed).getByRole('checkbox').check(); await ui.row(nameB).getByRole('checkbox').check()
  assert.equal(await bulk.locator('#writing-bulk-count').textContent(), '2 selected')
  await bulk.getByRole('button', { name: 'Unarchive', exact: true }).click()
  await ui.statusIs('2 done.')
  await ui.shown(renamed, false, 'bulk unarchive (Archived)'); await ui.shown(nameB, false, 'bulk unarchive (Archived)')
  await writerIs(idA, { archived: false }, 'A unarchived in bulk'); await writerIs(idB, { archived: false }, 'B unarchived in bulk')
  await ui.view('All projects'); await ui.shown(renamed, true, 'bulk unarchive (All)'); await ui.shown(nameB, true, 'bulk unarchive (All)')
  step('Bulk: A and B selected with the checkboxes, Archive moves both to Archived (Writer agrees), Unarchive brings both back')

  // 10. No page errors.
  assert.deepEqual(pageErrors, [], 'no page errors on the library pages')
  step('no page errors on either person’s Writing page')
  console.log('\nWRITING MANAGE NATIVE PASSED')
} finally {
  try {
    // Everything this run made, including anything not tracked yet, is removed by its owner.
    const strays = ownerId ? await projects().find({ owner_ref: ownerId, name: { $regex: '^' + prefix } }, { projection: { _id: 1 } }).toArray().catch(() => []) : []
    for (const id of new Set([...created, ...strays.map(item => String(item._id))])) await owner?.context.request.delete(base + 'project/' + id, { headers: { 'X-CSRF-Token': owner.csrf } }).catch(() => {})
  } finally { await mongo.close(); await browser.close() }
}
