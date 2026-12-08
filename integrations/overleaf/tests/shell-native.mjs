// Writer's Lattice window on the actual native18320 fixture + disposable library18319 (sso-library-fixture.mjs).
// Desktop: titlebar, Project / Papers / editor / Preview cards, build chip and status bar; dark theme keeps the
// primary slab readable. Phone: one card at a time from the Writer view bar (Write, PDF, Library, Files, Agent), full
// width, 44px targets, no horizontal overflow, History and back, then desktop restoration. Synthetic project only.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)

async function writerLogin(person, viewport) {
  const context = await browser.newContext({ viewport })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content') }
}

let session, audit
try {
  const editor = fixture.people.find(person => person.role === 'editor')
  session = await writerLogin(editor, { width: 1440, height: 900 })
  const { page, csrf } = session, errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000)
  audit = auditMount(page, base) // every request, including the shell's own, stays under /writer/
  const projectId = (await (await session.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Lattice shell fixture', template: 'example' } })).json()).project_id
  assert.match(projectId, /^[0-9a-f]{24}$/)
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()

  // Desktop window.
  const shell = page.locator('[data-litralib-shell="lattice"]')
  await shell.waitFor()
  assert.equal(await page.locator('meta[name="ol-litralibShell"]').getAttribute('content'), 'lattice')
  const titlebar = page.getByRole('navigation', { name: 'Paper actions' })
  for (const name of ['More', 'Search this paper']) await titlebar.getByRole('button', { name, exact: true }).waitFor()
  // Fewest buttons: History, Git, Layout and Settings live in More (at most 5 items); the row keeps Comments, the
  // Editor / Both / Preview switch, More and Share.
  const row = await titlebar.locator('.lt-titlebar-end button:visible').evaluateAll(nodes => nodes.filter(node => !node.closest('[role="menu"]')).map(node => node.getAttribute('aria-label') || node.textContent.trim()))
  for (const name of ['History', 'Settings', 'Git', 'Layout']) assert.ok(!row.includes(name), name + ' is not in the titlebar row: ' + row)
  assert.ok(row.length <= 6, 'titlebar row: ' + row)
  await titlebar.getByRole('button', { name: 'More', exact: true }).click()
  const moreItems = (await page.getByRole('menu', { name: 'More' }).getByRole('menuitem').allInnerTexts()).map(text => text.trim())
  assert.ok(moreItems.length <= 5, 'More: ' + moreItems)
  assert.deepEqual(moreItems.filter(name => name !== 'Git'), ['History', 'Layout…', 'Settings'])
  await page.keyboard.press('Escape')
  await page.getByRole('menu', { name: 'More' }).waitFor({ state: 'detached' })
  for (const name of ['Files', 'Sources', 'Editor', 'Preview']) assert.ok(await page.getByRole('region', { name, exact: true }).isVisible(), name + ' card shows')
  for (const name of ['Files', 'Sources', 'Argument', 'Review', 'Preview']) await page.getByRole('tab', { name, exact: true }).waitFor()
  await page.getByRole('treeitem', { name: 'main.tex' }).waitFor()
  await page.locator('.lt-chip-built').waitFor({ timeout: 60000 })
  assert.match(await page.locator('.lt-chip-built').innerText(), /\d+(\.\d)? s/)
  assert.match(await page.locator('.lt-status').innerText(), /Ln \d+, Col \d+/)
  const cards = await page.locator('.lt-card').evaluateAll(nodes => nodes.filter(node => node.offsetParent).map(node => getComputedStyle(node).borderRadius))
  assert.ok(cards.length >= 4 && cards.every(radius => radius === '10px'), 'cards use the 10px panel radius: ' + cards)
  // The Agent tab is in the Papers card (beside Papers and Chat); its empty state explains what it will do.
  await page.getByRole('tab', { name: 'Agent', exact: true }).click()
  await page.getByText('Ask the agent to edit with you', { exact: false }).waitFor()
  await page.getByRole('tab', { name: 'Files', exact: true }).click()
  await page.getByRole('treeitem', { name: 'main.tex' }).waitFor()
  // Hiding the panels gives the editor the room; the choice is remembered.
  await titlebar.getByRole('button', { name: 'Hide panels', exact: true }).click()
  assert.equal(await page.getByRole('region', { name: 'Files', exact: true }).count(), 0)
  await titlebar.getByRole('button', { name: 'Show panels', exact: true }).click()
  await page.getByRole('treeitem', { name: 'main.tex' }).waitFor()
  await page.screenshot({ path: path.join(runtime, 'writing-shell-desktop.png') })

  // Settings: the dialog's close X is a clear 32px button in the text colour, and it closes the dialog.
  { await titlebar.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'Settings', exact: true }).click() }
  const close = page.locator('.modal-header .btn-close')
  await close.waitFor()
  const closeBox = await close.boundingBox()
  assert.ok(closeBox.width >= 30 && closeBox.height >= 30, `the close button is large enough (${closeBox.width}x${closeBox.height})`)
  const mark = await close.evaluate(element => { const style = getComputedStyle(element, '::before'); return { width: style.width, mask: style.maskImage || style.webkitMaskImage, color: style.backgroundColor, text: getComputedStyle(element).color } })
  assert.equal(mark.width, '14px'); assert.match(mark.mask, /svg/); assert.equal(mark.color, mark.text)
  await page.screenshot({ path: path.join(runtime, 'writing-settings-close.png') })
  await close.click(); await page.locator('.modal-content').waitFor({ state: 'hidden' })

  // The layout switch: Editor only, Preview only, or both; the current one is pressed.
  const layoutSwitch = titlebar.getByRole('group', { name: 'Layout' })
  const shows = async () => [await page.getByRole('region', { name: 'Editor', exact: true }).isVisible(), await page.getByRole('region', { name: 'Preview', exact: true }).isVisible()]
  const pressed = async () => (await layoutSwitch.getByRole('button').evaluateAll(nodes => nodes.filter(node => node.getAttribute('aria-pressed') === 'true').map(node => node.getAttribute('aria-label'))))
  assert.deepEqual(await pressed(), ['Editor and preview'])
  for (const [mode, expected] of [['Preview only', [false, true]], ['Editor only', [true, false]], ['Editor and preview', [true, true]]]) {
    await layoutSwitch.getByRole('button', { name: mode, exact: true }).click()
    await page.waitForTimeout(300)
    assert.deepEqual(await shows(), expected, mode)
    assert.deepEqual(await pressed(), [mode])
  }

  // Comments (comments-native.mjs covers them): the titlebar opens Overleaf's review panel; tracked changes stay off,
  // so there is no Review/track-changes control.
  assert.equal(await titlebar.getByRole('button', { name: 'Comments', exact: true }).count(), 1)
  assert.equal(await titlebar.getByRole('button', { name: 'Review', exact: true }).count(), 0)
  const sheet = page.locator('.cm-content[contenteditable="true"]').first()

  // A broken build: the chip says how many errors, and clicking it opens the log in the Preview card.
  await sheet.click(); await page.keyboard.press('Control+Home')
  await page.keyboard.type('\\undefinedwritercommand '); await page.keyboard.press('Escape')
  await page.locator('.lt-chip').click()
  await page.locator('.lt-chip-failed').waitFor({ timeout: 60000 })
  assert.match(await page.locator('.lt-chip-failed').innerText(), /\d+ errors?|Failed/)
  await page.locator('.lt-chip-failed').click()
  await page.getByRole('region', { name: 'Preview', exact: true }).getByText(/Undefined control sequence/).first().waitFor()
  step('failed build: the chip counts errors and opens the log')
  step('desktop: titlebar, Project / Papers / editor / Preview cards, build chip with time, status bar, Agent tab, panels toggle, Settings close, TeX / both / PDF switch')

  // Dark theme: Lattice's dark tokens, and the primary slab keeps its ink (Overleaf sets button colours on .btn).
  await page.evaluate(() => { document.body.dataset.theme = 'default' })
  // Buttons animate their colours; read them once settled.
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.lt-share .btn-primary')).color === 'rgb(23, 23, 24)', null, { timeout: 3000 }).catch(() => {})
  const share = await page.locator('.lt-share .btn-primary').evaluate(node => { const style = getComputedStyle(node); return [style.color, style.backgroundColor] })
  assert.notEqual(share[0], share[1])
  assert.equal(share[0], 'rgb(23, 23, 24)', 'dark primary ink is Lattice accent-contrast')
  assert.equal(await page.locator('.lt-window').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(19, 19, 21)', 'dark chrome')
  // Menus and Settings stay readable in the dark: submenu items (Insert → Math) in the same ink as the others, the
  // Settings title and its chosen section in the page's ink.
  const ink = await page.locator('.lt-window').evaluate(node => getComputedStyle(node).color)
  await page.locator('.lt-menubar').getByRole('button', { name: 'Insert', exact: true }).click()
  const insert = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: 'Table' }) })
  const math = await insert.getByRole('menuitem', { name: 'Math' }).evaluate(node => getComputedStyle(node).color)
  const table = await insert.getByRole('menuitem', { name: 'Table' }).evaluate(node => getComputedStyle(node).color)
  assert.equal(math, table, 'submenu items use the menu ink')
  await page.keyboard.press('Escape')
  { await titlebar.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'Settings', exact: true }).click() }
  await page.locator('.modal-title').waitFor()
  assert.equal(await page.locator('.modal-title').evaluate(node => getComputedStyle(node).color), ink, 'the Settings title is in the page ink')
  assert.equal(await page.locator('.ide-settings-tab-link.active').evaluate(node => getComputedStyle(node).color), ink)
  await page.screenshot({ path: path.join(runtime, 'writing-settings-dark.png') })
  await page.locator('.modal-header .btn-close').click(); await page.locator('.modal-content').waitFor({ state: 'hidden' })
  await page.evaluate(() => { document.body.dataset.theme = 'light' })
  step('dark theme: Lattice chrome, a readable primary button, menus and Settings in the page ink')

  // Phone.
  await page.setViewportSize({ width: 390, height: 844 })
  const controls = page.getByRole('navigation', { name: 'Writer view' })
  await controls.waitFor()
  const fits = async selector => {
    const box = await page.locator(selector).boundingBox()
    assert.ok(box && box.width >= 300 && box.x >= -1 && box.x + box.width <= 391, `${selector} must fit the phone: ${JSON.stringify(box)}`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'page must not overflow horizontally')
  }
  for (const button of await controls.getByRole('button').all()) assert.ok((await button.boundingBox()).height >= 44, 'view bar targets are 44px')
  assert.deepEqual(await controls.getByRole('button').allInnerTexts(), ['Write', 'Preview', 'Paper', 'Files', 'Agent'])
  await controls.getByRole('button', { name: 'Write', exact: true }).click()
  await fits('[data-panel-id="litralib-shell-editor"]')
  await page.screenshot({ path: path.join(runtime, 'writing-mobile-write.png') })
  await controls.getByRole('button', { name: 'Paper', exact: true }).click()
  await page.getByRole('region', { name: 'Library references' }).waitFor()
  await fits('[data-panel-id="litralib-shell-papers"]')
  await page.screenshot({ path: path.join(runtime, 'writing-mobile-library.png') })
  await controls.getByRole('button', { name: 'Files', exact: true }).click()
  await page.getByRole('treeitem', { name: 'main.tex' }).waitFor()
  await fits('[data-panel-id="litralib-shell-project"]')
  await controls.getByRole('button', { name: 'Agent', exact: true }).click()
  await page.getByText('Ask the agent to edit with you', { exact: false }).waitFor()
  await fits('[data-panel-id="litralib-shell-project"]')
  await controls.getByRole('button', { name: 'Preview', exact: true }).click()
  await fits('[data-panel-id="litralib-shell-right"]')
  await page.screenshot({ path: path.join(runtime, 'writing-mobile-pdf.png') })
  assert.equal(await page.getByRole('button', { name: 'Show panels', exact: true }).or(page.getByRole('button', { name: 'Hide panels', exact: true })).isVisible(), false, 'no panels toggle on phones')
  step('phone: Write, Library, Files, Agent and PDF each fill the width; 44px targets; no overflow')

  // History from a phone, then back to writing. More and its items are 44px targets on a phone.
  assert.ok((await page.getByRole('button', { name: 'More', exact: true }).boundingBox()).height >= 44, 'More is a 44px target')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  for (const item of await page.getByRole('menu', { name: 'More' }).getByRole('menuitem').all()) assert.ok((await item.boundingBox()).height >= 44, 'More items are 44px targets')
  await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'History', exact: true }).click()
  await page.locator('.history-react .change-list').waitFor()
  await fits('.history-react')
  await page.screenshot({ path: path.join(runtime, 'writing-mobile-history.png') })
  await controls.getByRole('button', { name: 'Write', exact: true }).click()
  await page.waitForFunction(() => document.documentElement.dataset.litralibPane === 'editor')
  await fits('[data-panel-id="litralib-shell-editor"]')
  step('phone: History opens full width and Write returns to the editor')

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForFunction(() => !document.documentElement.dataset.litralibPane)
  assert.equal(await controls.isVisible(), false)
  for (const name of ['Files', 'Sources', 'Editor']) assert.ok(await page.getByRole('region', { name, exact: true }).isVisible(), name + ' card restored')
  await page.screenshot({ path: path.join(runtime, 'writing-desktop-restored.png') })
  assert.deepEqual(errors, [])
  step('desktop restored after the phone width')
  console.log('\nSHELL NATIVE PASSED')
} finally { await session?.context.close().catch(() => {}); await browser.close() }
audit?.assertScoped()
