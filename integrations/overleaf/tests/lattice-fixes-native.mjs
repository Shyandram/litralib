// The owner's first reports on the live Lattice shell, on the native18320 fixture (synthetic project only):
// the File/Edit/... menus hang over the cards instead of being covered; the Project/Papers split resizes the Papers
// card and its list scrolls inside it; a citation in the PDF previews on hover, pins a card above it on click
// (without jumping), closes on Escape, and still jumps from "Go to reference list" or with Ctrl-click.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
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
  const projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Lattice fixes fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()

  // Menus: every point of an open menu is the menu itself, not a card underneath.
  for (const name of ['File', 'Edit', 'Insert', 'View', 'Format', 'Help']) {
    await page.locator('.lt-menubar').getByRole('button', { name, exact: true }).click()
    const menu = page.locator('.lt-menubar .dropdown-menu.show').first(); await menu.waitFor()
    const covered = await menu.evaluate(element => {
      const box = element.getBoundingClientRect()
      return [0.15, 0.5, 0.85].map(f => document.elementFromPoint(box.x + box.width / 2, box.y + box.height * f)).filter(hit => !element.contains(hit)).map(hit => hit?.className?.toString().slice(0, 40))
    })
    assert.deepEqual(covered, [], `${name} menu is covered`)
    await page.keyboard.press('Escape'); await menu.waitFor({ state: 'hidden' })
  }
  step('File, Edit, Insert, View, Format and Help menus hang over the cards')

  // Papers: the split resizes the card, and a small card scrolls its list inside.
  const card = page.locator('.lt-papers-card')
  // The split just above the Papers card.
  const handleIndex = await page.locator('.lt-column > .lt-resize-vertical').evaluateAll((handles, top) => {
    let best = 0, distance = Infinity
    handles.forEach((handle, index) => { const d = Math.abs(handle.getBoundingClientRect().bottom - top); if (d < distance) { distance = d; best = index } })
    return best
  }, (await card.boundingBox()).y)
  const handle = page.locator('.lt-column > .lt-resize-vertical').nth(handleIndex)
  const drag = async dy => {
    const box = await handle.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + dy, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(300)
  }
  const before = (await card.boundingBox()).height
  await drag(-150)
  const taller = (await card.boundingBox()).height
  assert.ok(taller - before > 100, `the Papers card follows its split (${before} -> ${taller})`)
  await drag(400)
  const panel = page.locator('.lt-papers-card .lt-dock-panel:not(.lt-hidden) .litralib-panel')
  const sizes = await panel.evaluate(element => ({ sh: element.scrollHeight, ch: element.clientHeight }))
  assert.ok(sizes.sh > sizes.ch, `a short Papers card overflows into a scroller (${sizes.sh} > ${sizes.ch})`)
  const panelBox = await panel.boundingBox(), cardBox = await card.boundingBox()
  assert.ok(panelBox.y + panelBox.height <= cardBox.y + cardBox.height + 1, 'the Papers list stays inside its card')
  await page.mouse.move(panelBox.x + panelBox.width / 2, panelBox.y + panelBox.height / 2); await page.mouse.wheel(0, 300); await page.waitForTimeout(300)
  assert.ok(await panel.evaluate(element => element.scrollTop) > 0, 'the Papers list scrolls')
  step('the Project/Papers split resizes the Papers card, and its list scrolls inside it')

  // The citation card in the PDF.
  await page.keyboard.press('Control+Enter')
  const cite = page.locator('.pdfViewer .annotationLayer a[href="#cite.greenwade93"]').first()
  await cite.waitFor({ state: 'attached', timeout: 120000 })
  await cite.scrollIntoViewIfNeeded(); await page.waitForTimeout(800)
  const scroller = page.locator('.pdfjs-viewer-inner').first(), top = () => scroller.evaluate(element => Math.round(element.scrollTop))
  const box = await cite.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const dialog = page.getByRole('dialog', { name: 'Reference greenwade93' })
  await dialog.getByText('The Comprehensive Tex Archive Network (CTAN)', { exact: true }).waitFor().catch(async error => {
    console.log('card:', JSON.stringify(await page.evaluate(() => ({ cards: [...document.querySelectorAll('.lt-cite-card')].map(c => c.innerText), link: (() => { const a = document.querySelector('.annotationLayer a[href="#cite.greenwade93"]'); if (!a) return null; const r = a.getBoundingClientRect(); return { r: [r.x, r.y, r.width, r.height].map(Math.round), top: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.className?.toString() } })() }))))
    throw error
  })
  await dialog.getByText('George D. Greenwade', { exact: true }).waitFor(); await dialog.getByText('TUGBoat, 1993', { exact: true }).waitFor()
  await dialog.getByText('Click to keep this open', { exact: false }).waitFor()
  await page.mouse.move(box.x - 200, box.y + 200); await dialog.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.lt-cite-card'), { x: box.x + box.width / 2, y: box.y + box.height / 2 }), null, 'the card never covers its citation')
  step('hovering a citation previews its reference from the project .bib; moving away closes it')

  const at = await top()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await dialog.getByRole('button', { name: 'Close reference' }).waitFor()
  await page.waitForTimeout(500)
  assert.equal(await top(), at, 'a click pins the card instead of jumping')
  const placed = await dialog.evaluate((element, link) => {
    const card = element.getBoundingClientRect()
    const hits = [[0.5, 0.1], [0.5, 0.9], [0.1, 0.5], [0.9, 0.5]].map(([x, y]) => element.contains(document.elementFromPoint(card.x + card.width * x, card.y + card.height * y)))
    return { above: card.bottom <= link.y + 1, inside: card.left >= 0 && card.right <= innerWidth && card.top >= 0, visible: hits.every(Boolean) }
  }, box)
  assert.deepEqual(placed, { above: true, inside: true, visible: true })
  await page.mouse.move(box.x - 200, box.y + 200); await page.waitForTimeout(600)
  assert.equal(await dialog.count(), 1, 'a pinned card stays when the pointer leaves')
  await page.screenshot({ path: path.join(runtime, 'writing-citation-card.png') })
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
  step('a click pins the card above the citation without jumping; Escape closes it')

  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await dialog.getByRole('button', { name: 'Go to reference list' }).click()
  await dialog.waitFor({ state: 'hidden' })
  for (let i = 0; i < 20 && await top() === at; i++) await page.waitForTimeout(200)
  assert.notEqual(await top(), at, '"Go to reference list" jumps')
  step('"Go to reference list" jumps to the bibliography')

  await scroller.evaluate((element, value) => { element.scrollTop = value }, at); await page.waitForTimeout(500)
  const again = await cite.boundingBox()
  await page.keyboard.down('Control'); await page.mouse.click(again.x + again.width / 2, again.y + again.height / 2); await page.keyboard.up('Control')
  for (let i = 0; i < 20 && await top() === at; i++) await page.waitForTimeout(200)
  assert.notEqual(await top(), at, 'Ctrl-click jumps')
  await page.waitForTimeout(300)
  assert.equal(await page.getByRole('button', { name: 'Close reference' }).count(), 0, 'Ctrl-click does not pin a card')
  step('Ctrl-click jumps directly')
  assert.deepEqual(errors, [])
  console.log('\nLATTICE FIXES NATIVE PASSED')
} finally { await context?.close().catch(() => {}); await browser.close() }
audit?.assertScoped()
