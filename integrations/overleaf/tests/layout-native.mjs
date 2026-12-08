// The titlebar's Layout menu on the native18320 fixture (synthetic projects only): it opens as a menu and works from the
// keyboard (arrows, Enter, Space, Escape back to the button) and closes on a click elsewhere; PDF first puts the PDF
// left of the editor, Stacked puts one below the other, Panels on the right puts the panels column right of the main
// area (and Hide / Show panels still work there); Focus mode shows the editor alone with an "Exit focus" button that
// restores what showed before, and starting a comment ends it (the review panel shows); the choice survives a reload and applies in another project; Reset layout returns to
// the default (and clears the stored choice); at phone width the button is absent and the stored layout is ignored.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const DEFAULT = 'editor-first columns left'
let context, audit
try {
  const pro = fixture.people.find(person => person.role === 'editor-pro')
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: pro.username, password: pro.password } })).status(), 200)
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000); audit = auditMount(page, base)
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  const newProject = async projectName => (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName, template: 'example' } })).json()).project_id
  const first = await newProject('Layout fixture'), second = await newProject('Layout fixture two')
  const open = async projectId => { await page.goto(base + 'project/' + projectId); await page.locator('.cm-content[contenteditable="true"]').first().waitFor() }
  await open(first)

  const titlebar = page.getByRole('navigation', { name: 'Paper actions' })
  // Layout lives in the titlebar's More menu (fewest buttons): More ▾ → Layout… shows the Layout menu in its place.
  const button = titlebar.getByRole('button', { name: 'More', exact: true })
  const more = page.getByRole('menu', { name: 'More' })
  const menu = page.getByRole('menu', { name: 'Layout' })
  const openLayout = async () => { await button.click(); await more.getByRole('menuitem', { name: 'Layout…', exact: true }).click(); await menu.waitFor() }
  const region = name => page.getByRole('region', { name, exact: true })
  const stored = () => page.evaluate(() => localStorage.getItem('litralib-shell-layout'))
  const form = key => page.waitForFunction(key => document.querySelector('.lt-window')?.dataset.layout === key, key, { timeout: 5000 })
    .catch(async () => { throw new Error(`data-layout is "${await page.locator('.lt-window').getAttribute('data-layout')}", expected "${key}"`) })
  const focused = () => page.evaluate(() => { const node = document.activeElement; return node?.getAttribute('aria-haspopup') === 'menu' ? 'BUTTON' : node?.textContent.trim() })
  const waitFocused = name => page.waitForFunction(name => { const node = document.activeElement; return (node?.getAttribute('aria-haspopup') === 'menu' ? 'BUTTON' : node?.textContent.trim()) === name }, name, { timeout: 3000 })
    .catch(async () => { throw new Error(`focus is on "${await focused()}", expected "${name}"`) })
  // Where the panels are, polled in the page (the groups settle over a frame or two). Relations: [a, 'left-of', b]
  // (same row, a's right edge at or before b's left edge) and [a, 'above', b] (same column, a ends before b starts).
  const PANELS = { editor: 'litralib-shell-editor', pdf: 'litralib-shell-right', side: 'litralib-shell-left', main: 'litralib-shell-main' }
  const boxes = () => page.evaluate(ids => Object.fromEntries(Object.entries(ids).map(([key, id]) => {
    const node = document.querySelector(`[data-panel-id="${id}"]`), box = node?.offsetParent ? node.getBoundingClientRect() : null
    return [key, box ? [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)] : null]
  })), PANELS)
  const arranged = (description, relations) => page.waitForFunction(({ ids, relations }) => {
    const box = key => { const node = document.querySelector(`[data-panel-id="${ids[key]}"]`); const rect = node?.offsetParent ? node.getBoundingClientRect() : null; return rect && rect.width > 80 && rect.height > 80 ? rect : null }
    return relations.every(([a, relation, b]) => {
      const A = box(a), B = box(b)
      if (!A || !B) return false
      return relation === 'left-of' ? A.right <= B.left + 1 && Math.abs(A.top - B.top) < 2 : A.bottom <= B.top + 1 && Math.abs(A.left - B.left) < 2
    })
  }, { ids: PANELS, relations }, { timeout: 5000 }).catch(async () => { throw new Error(`${description}: panels at ${JSON.stringify(await boxes())}`) })
  const choose = async name => {
    if (await menu.count() === 0) await openLayout()
    await menu.getByRole(name === 'Focus mode' ? 'menuitemcheckbox' : name === 'Reset layout' ? 'menuitem' : 'menuitemradio', { name, exact: true }).click()
    await menu.waitFor({ state: 'detached' })
  }
  // Dragging a split after a live switch: the panel before the handle grows. This fails if react-resizable-panels kept
  // the old panel order (the panels re-register when their order props change).
  const dragGrows = async (description, handle, key, dx, dy) => {
    const axis = dx ? 'width' : 'height', before = (await page.locator(`[data-panel-id="${PANELS[key]}"]`).boundingBox())[axis]
    const box = await page.locator(handle).boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.move(x, y); await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 10 }); await page.mouse.up()
    await page.waitForFunction(({ id, axis, min }) => document.querySelector(`[data-panel-id="${id}"]`).getBoundingClientRect()[axis] > min, { id: PANELS[key], axis, min: before + 60 }, { timeout: 5000 })
      .catch(async () => { throw new Error(`${description}: dragging the split did not grow ${key} (${axis} was ${before}); panels at ${JSON.stringify(await boxes())}`) })
  }
  const editorText = async () => assert.ok(await page.locator('.cm-line').filter({ hasText: '\\documentclass' }).first().isVisible(), 'the editor still shows the document')

  // Default: editor then PDF side by side, panels on the left; nothing stored.
  await form(DEFAULT)
  await arranged('default', [['side', 'left-of', 'main'], ['editor', 'left-of', 'pdf']])
  assert.equal(await stored(), null)
  assert.equal(await titlebar.getByRole('group', { name: 'Layout' }).getByRole('button').count(), 3, 'the TeX / both / PDF switch is unchanged')
  step('default: editor | PDF side by side, panels on the left')

  // The menu: a menu button, grouped radios, a checkbox and Reset; Escape closes it and returns to the button.
  assert.equal(await button.getAttribute('aria-haspopup'), 'menu')
  assert.equal(await button.getAttribute('aria-expanded'), 'false')
  await button.click()
  await more.waitFor()
  assert.equal(await button.getAttribute('aria-expanded'), 'true')
  await waitFocused('History')
  await more.getByRole('menuitem', { name: 'Layout…', exact: true }).click()
  await menu.waitFor()
  assert.equal(await more.count(), 0, 'Layout… replaces More; it does not nest')
  assert.equal(await button.getAttribute('aria-expanded'), 'true')
  await waitFocused('Editor first')
  for (const [group, names] of [['Editor and PDF', ['Editor first', 'PDF first']], ['Arrangement', ['Side by side', 'Stacked']], ['Panels', ['Panels on the left', 'Panels on the right']]]) {
    const radios = menu.getByRole('group', { name: group }).getByRole('menuitemradio')
    assert.deepEqual((await radios.allInnerTexts()).map(text => text.trim()), names, group)
    assert.deepEqual(await radios.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-checked'))), ['true', 'false'], group + ': the default is checked')
  }
  assert.equal(await menu.getByRole('menuitemcheckbox', { name: 'Focus mode', exact: true }).getAttribute('aria-checked'), 'false')
  await menu.getByRole('menuitem', { name: 'Reset layout', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  assert.equal(await button.getAttribute('aria-expanded'), 'false')
  await waitFocused('BUTTON')
  step('the menu: Editor and PDF, Arrangement, Panels (radios), Focus mode (checkbox), Reset layout; Escape closes it')

  // Keyboard: Enter opens More; End then Arrow Up reach Layout…, Enter opens Layout; Home, End and the arrows move
  // (wrapping); Enter chooses and returns to the button.
  await page.keyboard.press('Enter')
  await more.waitFor(); await waitFocused('History')
  await page.keyboard.press('End'); await waitFocused('Settings')
  await page.keyboard.press('ArrowUp'); await waitFocused('Layout…')
  await page.keyboard.press('Enter')
  await menu.waitFor(); await waitFocused('Editor first')
  await page.keyboard.press('ArrowUp'); await waitFocused('Reset layout')
  await page.keyboard.press('Home'); await waitFocused('Editor first')
  await page.keyboard.press('End'); await waitFocused('Reset layout')
  await page.keyboard.press('ArrowDown'); await waitFocused('Editor first')
  await page.keyboard.press('ArrowDown'); await waitFocused('PDF first')
  await page.keyboard.press('Enter')
  await menu.waitFor({ state: 'detached' }); await waitFocused('BUTTON')
  await form('pdf-first columns left')
  await arranged('PDF first', [['side', 'left-of', 'main'], ['pdf', 'left-of', 'editor']])
  await editorText()
  await dragGrows('PDF first', '[data-panel-id="litralib-shell-main"] .lt-resize-horizontal', 'pdf', 120, 0)
  assert.deepEqual(JSON.parse(await stored()), { order: 'pdf-first', split: 'columns', column: 'left', focus: false })
  step('keyboard: arrows, Home and End move, Enter chooses; PDF first puts the PDF left of the editor')

  // Arrow Down on the button opens the menu too; Space chooses.
  await page.keyboard.press('ArrowDown')
  await more.waitFor(); await waitFocused('History')
  await page.keyboard.press('End'); await page.keyboard.press('ArrowUp'); await waitFocused('Layout…')
  await page.keyboard.press('Space')
  await menu.waitFor(); await waitFocused('Editor first')
  for (const name of ['PDF first', 'Side by side', 'Stacked']) { await page.keyboard.press('ArrowDown'); await waitFocused(name) }
  await page.keyboard.press('Space')
  await menu.waitFor({ state: 'detached' })
  await form('pdf-first rows left')
  await arranged('PDF first, stacked', [['pdf', 'above', 'editor']])
  await dragGrows('PDF first, stacked', '[data-panel-id="litralib-shell-main"] .lt-resize-vertical', 'pdf', 0, 120)
  await choose('Editor first')
  await form('editor-first rows left')
  await arranged('editor first, stacked', [['side', 'left-of', 'main'], ['editor', 'above', 'pdf']])
  await editorText()
  assert.equal(await page.locator('[data-panel-id="litralib-shell-main"] .lt-resize-vertical').count(), 1, 'the stacked split has a horizontal (vertical-direction) handle')
  await page.screenshot({ path: path.join(runtime, 'writing-layout-stacked.png') })
  step('Stacked: the PDF below the editor (or above it, PDF first), with a resize handle between')

  // A click outside closes the menu without choosing anything.
  await openLayout()
  const sheet = await region('Editor').boundingBox()
  await page.mouse.click(sheet.x + sheet.width / 2, sheet.y + sheet.height / 2)
  await menu.waitFor({ state: 'detached' })
  await form('editor-first rows left')
  step('a click outside closes the menu')

  // Panels on the right; the panels toggle still hides and shows them there.
  await choose('Panels on the right')
  await form('editor-first rows right')
  await arranged('panels on the right', [['main', 'left-of', 'side'], ['editor', 'above', 'pdf']])
  await dragGrows('panels on the right', '.lt-body > .lt-columns > .lt-resize', 'side', -120, 0)
  await titlebar.getByRole('button', { name: 'Hide panels', exact: true }).click()
  assert.equal(await region('Files').count(), 0)
  await titlebar.getByRole('button', { name: 'Show panels', exact: true }).click()
  await page.getByRole('treeitem', { name: 'main.tex' }).waitFor()
  await arranged('panels on the right, shown again', [['main', 'left-of', 'side']])
  await page.screenshot({ path: path.join(runtime, 'writing-layout-right.png') })
  step('Panels on the right: the column sits right of the editor and PDF; Hide / Show panels still work')

  // Focus mode: the editor alone, an "Exit focus" button, the hidden parts' controls step aside; History still opens.
  await choose('Focus mode')
  await form('editor-first rows right focus')
  await titlebar.getByRole('button', { name: 'Exit focus', exact: true }).waitFor()
  assert.ok(await region('Editor').isVisible())
  assert.equal(await region('Preview').isVisible(), false, 'no PDF in focus mode')
  assert.equal(await region('Files').count(), 0, 'no panels in focus mode')
  assert.equal(await region('Sources').count(), 0)
  assert.equal(await titlebar.getByRole('button', { name: 'Hide panels', exact: true }).or(titlebar.getByRole('button', { name: 'Show panels', exact: true })).count(), 0)
  assert.equal(await titlebar.getByRole('group', { name: 'Layout' }).count(), 0, 'the TeX / PDF switch steps aside')
  const editorBox = await region('Editor').boundingBox()
  assert.ok(editorBox.width > 1300, 'the editor takes the window width: ' + editorBox.width)
  await editorText()
  await openLayout()
  assert.equal(await menu.getByRole('menuitemcheckbox', { name: 'Focus mode', exact: true }).getAttribute('aria-checked'), 'true')
  await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' })
  await page.screenshot({ path: path.join(runtime, 'writing-layout-focus.png') })
  await button.click(); await more.getByRole('menuitem', { name: 'History', exact: true }).click()
  await page.locator('.history-react').waitFor()
  await titlebar.getByRole('button', { name: 'Back to editor', exact: true }).click()
  await page.locator('.history-react').waitFor({ state: 'hidden' })
  await form('editor-first rows right focus')
  await titlebar.getByRole('button', { name: 'Exit focus', exact: true }).click()
  await form('editor-first rows right')
  await page.getByRole('treeitem', { name: 'main.tex' }).waitFor()
  await arranged('after focus mode', [['main', 'left-of', 'side'], ['editor', 'above', 'pdf']])
  assert.ok(await region('Preview').isVisible())
  assert.deepEqual(await titlebar.getByRole('group', { name: 'Layout' }).getByRole('button').evaluateAll(nodes => nodes.filter(node => node.getAttribute('aria-pressed') === 'true').map(node => node.getAttribute('aria-label'))), ['Editor and preview'], 'the TeX / PDF mode is as it was')
  step('Focus mode: the editor alone (History still opens); Exit focus restores the panels and the PDF as they were')

  // Starting a comment in focus mode ends it, so Overleaf's review panel (hidden in focus mode) shows the new comment box.
  await choose('Focus mode')
  await form('editor-first rows right focus')
  const line = page.locator('.cm-line', { hasText: '\\documentclass' }).first()
  const lineBox = await line.boundingBox()
  await page.mouse.move(lineBox.x + 4, lineBox.y + lineBox.height / 2); await page.mouse.down()
  await page.mouse.move(lineBox.x + Math.min(lineBox.width - 4, 160), lineBox.y + lineBox.height / 2, { steps: 6 }); await page.mouse.up()
  await page.keyboard.press('Control+Shift+C')
  await form('editor-first rows right')
  await page.getByLabel(/Add your comment here|Comment or mention/).first().waitFor()
  assert.ok(await page.locator('.review-panel-container').first().isVisible(), 'the review panel shows')
  assert.equal(await titlebar.getByRole('button', { name: 'Exit focus', exact: true }).count(), 0)
  await titlebar.getByRole('button', { name: 'Hide comments', exact: true }).click()
  await page.locator('.review-panel-header').waitFor({ state: 'detached' }).catch(() => {})
  step('starting a comment (Ctrl+Shift+C) in focus mode ends focus mode and shows the comment box')

  // Remembered in this browser: after a reload, and in another project.
  await page.reload(); await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await form('editor-first rows right')
  await arranged('after a reload', [['main', 'left-of', 'side'], ['editor', 'above', 'pdf']])
  await open(second)
  await form('editor-first rows right')
  await arranged('in another project', [['main', 'left-of', 'side'], ['editor', 'above', 'pdf']])
  step('the layout survives a reload and applies in another project')

  // Reset: the default form, and nothing stored.
  await choose('Reset layout')
  await form(DEFAULT)
  await arranged('after reset', [['side', 'left-of', 'main'], ['editor', 'left-of', 'pdf']])
  assert.equal(await stored(), null)
  step('Reset layout returns to the default and clears the stored choice')

  // Phones ignore the layout: no button, the default form, the view bar's cards as before. Back on the desktop it returns.
  await choose('PDF first'); await choose('Focus mode')
  await form('pdf-first columns left focus')
  // The window narrows to a phone while Layout is open: the menu closes, nothing breaks.
  await openLayout()
  await page.setViewportSize({ width: 390, height: 844 })
  await menu.waitFor({ state: 'detached' })
  assert.deepEqual(errors, [], 'no page error when Layout was open across the phone breakpoint')
  const controls = page.getByRole('navigation', { name: 'Writer view' })
  await controls.waitFor()
  await form(DEFAULT)
  await button.click()
  assert.equal(await more.getByRole('menuitem', { name: 'Layout…', exact: true }).count(), 0, 'no Layout on phones')
  await page.keyboard.press('Escape'); await more.waitFor({ state: 'detached' })
  assert.equal(await titlebar.getByRole('button', { name: 'Exit focus', exact: true }).count(), 0, 'no focus mode on phones')
  await controls.getByRole('button', { name: 'Preview', exact: true }).click()
  await page.locator('[data-panel-id="litralib-shell-right"]').waitFor({ state: 'visible' })
  await controls.getByRole('button', { name: 'Files', exact: true }).click()
  await page.getByRole('treeitem', { name: 'main.tex' }).waitFor()
  await controls.getByRole('button', { name: 'Write', exact: true }).click()
  await page.locator('[data-panel-id="litralib-shell-editor"]').waitFor({ state: 'visible' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow on the phone')
  step('phone: no Layout in More, the stored layout is ignored, the view bar works')

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForFunction(() => !document.documentElement.dataset.litralibPane)
  await form('pdf-first columns left focus')
  await titlebar.getByRole('button', { name: 'Exit focus', exact: true }).click()
  await form('pdf-first columns left')
  await arranged('desktop again', [['side', 'left-of', 'main'], ['pdf', 'left-of', 'editor']])
  await choose('Reset layout')
  await form(DEFAULT)
  assert.equal(await stored(), null)
  step('desktop again: the stored layout applies; reset at the end')
  assert.deepEqual(errors, [])
  console.log('\nLAYOUT NATIVE PASSED')
} finally { await context?.close().catch(() => {}); await browser.close() }
audit?.assertScoped()
