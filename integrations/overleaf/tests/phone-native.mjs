// Writer on phones on the native18320 fixture (docs/superpowers/specs/2026-11-11-writer-on-phones-design.md; synthetic
// projects only). A touch phone context (390 x 844, isMobile, hasTouch) as a real phone browser sees the editor page:
// the viewport tag, the phone layout, 44px targets and 16px fields; a swipe scrolls the PDF and a pinch zooms it; a tap
// on a PDF line offers Edit here, Comment and Ask Agent, and Update preview and back returns to the same PDF place; the key
// bar sits on the keyboard and keeps the editor focused; comments are read, answered and resolved in the Comments sheet
// and reach a desktop collaborator live; the Agent answers about this section with a suggestion to apply or discard; a
// read-only link user gets none of the actions; and the desktop is unchanged.
// Each step runs even when an earlier one failed (a screenshot is kept for each failure); the run fails at the end.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const contexts = [], problems = [], failures = []
const SENTENCE = 'Your introduction goes here!'
const WATCHED = /\/(threads|thread\/|ranges|sync\/(pdf|code))/, AGENT = /\/litralib\/agent/

async function signIn(person, { phone = true, agent = false } = {}) {
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } })
  contexts.push(context)
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  const who = person.role + (phone ? ' (phone)' : ' (desktop)')
  page.on('pageerror', error => problems.push(`${who} pageerror: ${error.message}`))
  page.on('response', response => {
    const url = response.url()
    if (url.startsWith(base) && (WATCHED.test(url) || (agent && AGENT.test(url))) && response.status() >= 400)
      problems.push(`${who} ${response.request().method()} ${url.slice(base.length, base.length + 90)} -> ${response.status()}`)
  })
  await page.goto(base + 'login'); await page.waitForURL(base + 'project')
  return { context, page, csrf: await page.locator('meta[name="ol-csrfToken"]').getAttribute('content'), person }
}
async function open(session, projectId, readOnly = false) {
  await session.page.goto(base + 'project/' + projectId)
  await session.page.locator(readOnly ? '.cm-content' : '.cm-content[contenteditable="true"]').first().waitFor()
}
async function attempt(name, fn) {
  try { await fn(); step(name) }
  catch (error) {
    failures.push(name)
    console.log(`✗ ${name}\n  ${String(error?.stack || error).split('\n').slice(0, 6).join('\n  ')}`)
    for (const [index, context] of contexts.entries()) for (const [at, page] of context.pages().entries()) await page.screenshot({ path: path.join(runtime, `phone-failure-${failures.length}-${index}-${at}.png`) }).catch(() => {})
  }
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
async function saved(session, projectId, pattern, label, present = true) {
  for (let i = 0; i < 20; i++) { if (pattern.test(await mainText(session, projectId)) === present) return; await session.page.waitForTimeout(2500) }
  throw new Error(label + (present ? ' was not saved' : ' did not go'))
}
// The iOS keyboard: the visual viewport shrinks to 388px, scrolled 120px down (the layout stays 844px tall).
const iosKeyboard = page => page.evaluate(() => {
  Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 388 })
  Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, get: () => 120 })
  visualViewport.dispatchEvent(new Event('resize'))
})
// Some iOS browsers also report the shrunk height as the window's own height while the keyboard is up.
const iosKeyboardShrunkInner = page => page.evaluate(() => {
  window.__innerHeight ??= Object.getOwnPropertyDescriptor(window, 'innerHeight')
  Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => 388 })
  Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 388 })
  Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, get: () => 120 })
  visualViewport.dispatchEvent(new Event('resize'))
})
const noKeyboard = page => page.evaluate(() => {
  if (window.__innerHeight) { Object.defineProperty(window, 'innerHeight', window.__innerHeight); delete window.__innerHeight }
  delete visualViewport.height; delete visualViewport.offsetTop
  visualViewport.dispatchEvent(new Event('resize'))
})
// The text of the line holding the editor's caret (the DOM selection while the editor has focus, else the active line).
const CARET = "(((node => (node?.nodeType === 1 ? node : node?.parentElement))(window.getSelection()?.anchorNode)?.closest('.cm-content .cm-line') ?? document.querySelector('.cm-content .cm-activeLine'))?.textContent ?? '')"
const caretLine = page => page.evaluate(CARET)
const waitCaretLine = (page, text) => page.waitForFunction(`${CARET}.includes(${JSON.stringify(text)})`, null, { timeout: 10000 })
  .catch(async () => { throw new Error(`the caret is on "${(await caretLine(page)).slice(0, 60)}", expected "${text}"`) })
// Put the editor caret right after `text` (End goes to the end of the wrapped screen line, not of the source line).
const caretAfter = async (page, text) => {
  await page.evaluate(text => {
    // Text may be split over several highlighted nodes: find it in a whole line, then the node holding its end.
    const line = [...document.querySelectorAll('.cm-content .cm-line')].find(node => node.textContent.includes(text))
    if (!line) throw new Error('not in the editor: ' + text)
    let end = line.textContent.indexOf(text) + text.length
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (end > node.textContent.length) { end -= node.textContent.length; continue }
      const range = document.createRange()
      range.setStart(node, end); range.collapse(true)
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range)
      return
    }
  }, text)
  await page.waitForTimeout(150)
}
// Select `text` in the editor (a tap's caret on touch is up to the browser; this step is about what follows).
const selectInEditor = async (page, text) => {
  await page.evaluate(text => {
    const line = [...document.querySelectorAll('.cm-content .cm-line')].find(node => node.textContent.includes(text))
    if (!line) throw new Error('not in the editor: ' + text)
    const at = offset => {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (offset > node.textContent.length) { offset -= node.textContent.length; continue }
        return [node, offset]
      }
    }
    const start = line.textContent.indexOf(text), range = document.createRange()
    range.setStart(...at(start)); range.setEnd(...at(start + text.length))
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range)
  }, text)
  await page.waitForFunction(text => window.getSelection()?.toString() === text, text)
  await page.waitForTimeout(300)
}
const viewBar = page => page.getByRole('navigation', { name: 'Writer view' })
const show = async (page, name) => { await viewBar(page).getByRole('button', { name, exact: true }).tap(); await page.waitForTimeout(300) }
const pdfSpan = (page, text = SENTENCE) => page.locator('.pdfViewer .textLayer span', { hasText: text }).first()
const scroller = page => page.locator('.pdfjs-viewer-inner').first()
const zoomPercent = async page => Number((await page.locator('.pdfjs-zoom-dropdown-button').first().innerText()).match(/(\d+)%/)?.[1])
const pageNumber = page => page.locator('.pdfjs-page-number-input input').first().inputValue()
async function pinch(page, cdp, outward) {
  const box = await scroller(page).boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2
  const at = i => (outward ? 20 + i * 12 : 116 - i * 12)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - at(0), y, id: 1 }, { x: x + at(0), y, id: 2 }] })
  for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - at(i), y, id: 1 }, { x: x + at(i), y, id: 2 }] }); await page.waitForTimeout(40) }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(800)
}
// Select a PDF text span the way a phone's selection handles leave it (no pointerup): a Range, then selectionchange.
const selectPdfText = (page, text) => page.evaluate(text => {
  const span = [...document.querySelectorAll('.pdfViewer .textLayer span')].find(node => node.textContent.includes(text))
  span.scrollIntoView({ block: 'center' })
  const range = document.createRange(); range.selectNodeContents(span)
  const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range)
}, text)
// Buttons and links under 44px in the phone chrome (the PDF's own text links excluded; pins by their hit area).
const smallTargets = page => page.evaluate(() => [...document.querySelectorAll('.lt-titlebar button, .lt-titlebar a, .litralib-mobile-nav button, .lt-pdf-card button, .lt-pdf-card a, .lt-editor-card button, .lt-editor-card a')]
  .filter(node => node.offsetParent && getComputedStyle(node).visibility !== 'hidden' && !node.closest('.pdfViewer'))
  .map(node => { const box = node.getBoundingClientRect(); return { w: Math.round(box.width), h: Math.round(box.height), name: node.getAttribute('aria-label') || node.textContent.trim().slice(0, 30) } })
  .filter(item => item.w > 0 && (item.w < 44 || item.h < 44)))
const smallFields = page => page.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]), textarea, select, .cm-content')]
  .filter(node => node.offsetParent && getComputedStyle(node).visibility !== 'hidden')
  .map(node => ({ size: parseFloat(getComputedStyle(node).fontSize), name: node.getAttribute('aria-label') || node.name || node.className.toString().slice(0, 40) }))
  .filter(item => item.size < 16))

try {
  const pro = fixture.people.find(person => person.role === 'editor-pro'), editor = fixture.people.find(person => person.role === 'editor'), admin = fixture.people.find(person => person.role === 'admin')
  const owner = await signIn(pro, { agent: true })
  const { page } = owner
  const projectId = (await (await owner.context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': owner.csrf }, data: { projectName: 'Phone fixture', template: 'example' } })).json()).project_id
  assert.match(projectId, /^[0-9a-f]{24}$/)
  assert.equal((await owner.context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': owner.csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await owner.context.request.get(base + `project/${projectId}/tokens`)).json()
  await open(owner, projectId)
  const cdp = await owner.context.newCDPSession(page)

  await attempt('phone: the editor page has a viewport tag; 390px layout; the phone layout', async () => {
    assert.match(await page.locator('head meta[name="viewport"]').getAttribute('content'), /width=device-width/)
    assert.equal(await page.evaluate(() => innerWidth), 390)
    await page.locator('[data-litralib-shell].lt-narrow').waitFor()
    assert.equal(await viewBar(page).getByRole('button', { name: 'Write', exact: true }).getAttribute('aria-pressed'), 'true')
    assert.ok(await page.locator('.cm-content').first().isVisible(), 'Write is shown')
    await show(page, 'Preview')
    await page.locator('.pdfViewer .page canvas').first().waitFor()
    await pdfSpan(page).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow')
    // Overleaf's floating Add comment never shows on a Lattice phone (the key bar and the sheet comment instead).
    assert.equal(await page.evaluate(() => {
      const probe = document.createElement('div'); probe.className = 'review-tooltip-menu-container'; document.body.append(probe)
      const display = getComputedStyle(probe).display; probe.remove(); return display
    }), 'none', 'no floating Add comment')
  })

  await attempt('phone: 44px targets, 16px fields', async () => {
    const onPdf = await smallTargets(page)
    // The taller PDF toolbar pushes the pages down instead of covering them.
    const toolbar = await page.locator('.lt-pdf-card .toolbar.toolbar-pdf').boundingBox(), viewer = await page.locator('.lt-pdf-card .pdf-viewer').boundingBox()
    assert.ok(toolbar.height >= 44 && toolbar.y + toolbar.height <= viewer.y + 1, `the PDF toolbar (${toolbar.y}+${toolbar.height}) ends above the pages (${viewer.y})`)
    await show(page, 'Write')
    const onWrite = await smallTargets(page)
    assert.deepEqual([...onPdf, ...onWrite], [], 'targets under 44px')
    const fields = await smallFields(page)
    await show(page, 'Agent'); await page.getByLabel('Ask the agent', { exact: true }).waitFor()
    fields.push(...await smallFields(page))
    await page.locator('.lt-titlebar').getByRole('button', { name: /^Comments/ }).tap()
    await page.getByRole('dialog', { name: 'Comments' }).waitFor()
    fields.push(...await smallFields(page))
    await page.getByRole('button', { name: 'Close comments' }).tap()
    assert.deepEqual(fields, [], 'fields under 16px')
    await show(page, 'Preview')
  })

  await attempt('phone: the Comments sheet is a modal dialog: focus moves in, Tab stays inside, focus returns on close', async () => {
    const opener = page.locator('.lt-titlebar').getByRole('button', { name: /^Comments/ })
    await opener.focus(); await page.keyboard.press('Enter')
    const sheet = page.getByRole('dialog', { name: 'Comments' })
    await sheet.waitFor()
    assert.equal(await sheet.getAttribute('aria-modal'), 'true')
    const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest('.lt-sheet')))
    assert.ok(await inside(), 'focus moved into the sheet')
    for (let i = 0; i < 5; i++) { await page.keyboard.press('Tab'); assert.ok(await inside(), `Tab ${i + 1} stays inside`) }
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Shift+Tab'); assert.ok(await inside(), `Shift+Tab ${i + 1} stays inside`) }
    await sheet.getByRole('button', { name: 'Close comments' }).focus(); await page.keyboard.press('Enter')
    await sheet.waitFor({ state: 'hidden' })
    await page.waitForTimeout(200)
    assert.ok(await opener.evaluate(node => node === document.activeElement), 'focus returned to the Comments button')
  })

  await attempt('phone: a swipe scrolls the PDF without the tap bar; a citation tap pins its card', async () => {
    await pdfSpan(page).waitFor()
    const box = await scroller(page).boundingBox(), metrics = () => scroller(page).evaluate(node => [node.scrollTop, node.scrollHeight, node.clientHeight])
    const before = await metrics()
    // One finger drags up (headless Chromium ignores synthesizeScrollGesture with touch here).
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height * 0.7)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
    for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - i * 30, id: 1 }] }); await page.waitForTimeout(16) }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(600)
    const after = await metrics()
    assert.notEqual(after[0], before[0], `the PDF scrolled (scrollTop, scrollHeight, clientHeight: ${before} -> ${after})`)
    assert.equal(await page.getByRole('toolbar', { name: 'This line' }).count(), 0, 'no tap bar after a swipe')
    // The example cites greenwade93; its link appears once the bibliography is built.
    const cite = page.locator('.pdfViewer .annotationLayer a[href="#cite.greenwade93"]').first()
    if (!await cite.count()) { await page.locator('.lt-chip').tap(); await cite.waitFor({ state: 'attached', timeout: 120000 }) }
    await cite.scrollIntoViewIfNeeded(); await page.waitForTimeout(500)
    await cite.tap()
    const card = page.getByRole('dialog', { name: 'Reference greenwade93' })
    await card.waitFor()
    assert.equal(await page.getByRole('toolbar', { name: 'This line' }).count(), 0, 'no tap bar for a citation')
    await card.getByRole('button', { name: 'Close reference' }).tap()
    await card.waitFor({ state: 'hidden' })
  })

  await attempt('phone: pinch zooms the PDF, not the page', async () => {
    const before = await zoomPercent(page)
    await pinch(page, cdp, true)
    const after = await zoomPercent(page)
    assert.ok(after > before * 1.1, `zoom ${before}% -> ${after}%`)
    assert.equal(await page.evaluate(() => visualViewport.scale), 1)
    await pinch(page, cdp, false)
  })

  await attempt('phone: a mouse click and a quick two-finger tap on a PDF line open no tap bar', async () => {
    const span = pdfSpan(page)
    await span.scrollIntoViewIfNeeded(); await page.waitForTimeout(500)
    const bar = page.getByRole('toolbar', { name: 'This line' })
    const box = await span.boundingBox(), x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2)
    await page.mouse.click(x, y)
    await page.waitForTimeout(500)
    assert.equal(await bar.count(), 0, 'no tap bar after a mouse click')
    // Two fingers down on the line and up together: the fingers lift one by one, the last alone.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 4, y, id: 1 }, { x: x + 4, y, id: 2 }] })
    await page.waitForTimeout(60)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(500)
    assert.equal(await bar.count(), 0, 'no tap bar after a two-finger tap')
    // A selection left by the click would keep a later tap from counting.
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
  })

  await attempt('phone: tap a line, Edit here, type, Update preview and back returns to the same PDF place', async () => {
    const span = pdfSpan(page)
    await span.scrollIntoViewIfNeeded(); await page.waitForTimeout(800)
    const number = await pageNumber(page), top = await scroller(page).evaluate(node => node.scrollTop)
    await span.tap()
    const bar = page.getByRole('toolbar', { name: 'This line' })
    await bar.waitFor()
    for (const name of ['Edit here', 'Comment', 'Ask Agent']) await bar.getByRole('button', { name, exact: true }).waitFor()
    await bar.getByRole('button', { name: 'Edit here', exact: true }).tap()
    await page.waitForFunction(() => document.documentElement.dataset.litralibPane === 'editor')
    await waitCaretLine(page, SENTENCE)
    await page.locator('.cm-line', { hasText: SENTENCE }).first().tap()
    await caretAfter(page, SENTENCE); await page.keyboard.insertText(' Fixed.')
    await saved(owner, projectId, /goes here! Fixed\./, 'the edit')
    const back = page.getByRole('button', { name: 'Update preview and back' })
    await back.tap()
    await page.waitForFunction(() => document.documentElement.dataset.litralibPane === 'pdf')
    await pdfSpan(page, 'Fixed.').waitFor({ timeout: 90000 })
    await page.waitForTimeout(1500)
    assert.equal(await pageNumber(page), number, 'the same page')
    const now = await scroller(page).evaluate(node => node.scrollTop)
    assert.ok(Math.abs(now - top) <= 48, `scrollTop ${top} -> ${now}`)
  })

  await attempt('phone: key bar above the keyboard keeps focus', async () => {
    await show(page, 'Write')
    const line = page.locator('.cm-line', { hasText: 'Fixed.' }).first()
    await line.tap(); await caretAfter(page, 'Fixed.')
    const original = await caretLine(page)
    await iosKeyboard(page)
    const keys = page.getByRole('toolbar', { name: 'LaTeX keys' })
    await keys.waitFor()
    const box = await keys.boundingBox()
    assert.ok(box.y + box.height <= 508 + 1 && box.y + box.height >= 508 - 8, `key bar bottom ${box.y + box.height} sits on the keyboard at 508`)
    await viewBar(page).waitFor({ state: 'hidden' })
    // The same keyboard on a browser that reports the shrunk height as the window height: the bar still sits on it.
    await noKeyboard(page); await iosKeyboardShrunkInner(page)
    await keys.waitFor()
    await page.waitForFunction(() => { const box = document.querySelector('.lt-key-bar')?.getBoundingClientRect(); return box && box.bottom <= 509 && box.bottom >= 500 }, null, { timeout: 5000 })
      .catch(async () => { throw new Error(`key bar bottom ${(await keys.boundingBox())?.y + (await keys.boundingBox())?.height} is not on the keyboard at 508 when the window height shrinks too`) })
    assert.equal(await page.evaluate(() => { const box = document.querySelector('.lt-key-bar [aria-label="Open brace"]').getBoundingClientRect(); return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('[aria-label]')?.getAttribute('aria-label') }), 'Open brace', 'the key can be tapped')
    await noKeyboard(page); await iosKeyboard(page)
    await keys.waitFor()
    await keys.getByRole('button', { name: 'Open brace' }).tap()
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('.cm-content'))), 'the editor keeps focus')
    await page.keyboard.insertText('x')
    await page.waitForFunction(`${CARET}.includes('Fixed.{x}')`)
    for (let i = 0; i < 3 && (await caretLine(page)) !== original; i++) await keys.getByRole('button', { name: 'Undo' }).tap()
    assert.equal(await caretLine(page), original, 'Undo removes the braces')
    await noKeyboard(page)
    await page.evaluate(() => document.activeElement?.blur())
    await viewBar(page).waitFor()
    // Android: the layout itself shrinks.
    await line.tap()
    await page.setViewportSize({ width: 390, height: 508 })
    await viewBar(page).waitFor({ state: 'hidden' })
    await keys.waitFor()
    const android = await keys.boundingBox()
    assert.ok(android.y + android.height <= 508 + 1, 'key bar within 508')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => document.activeElement?.blur())
    await viewBar(page).waitFor()
  })

  await attempt('phone: "+" on the key bar opens Insert and Format; a row inserts at the cursor and the keyboard stays', async () => {
    await show(page, 'Write')
    const line = page.locator('.cm-line', { hasText: 'Fixed.' }).first()
    await line.tap(); await caretAfter(page, 'Fixed.')
    await iosKeyboard(page)
    const keys = page.getByRole('toolbar', { name: 'LaTeX keys' })
    await keys.getByRole('button', { name: 'Insert' }).tap()
    const sheet = page.getByRole('dialog', { name: 'Insert' })
    await sheet.waitFor()
    // The sheet rises from the bottom edge (shell/motion.mjs); measure where it settles.
    await sheet.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {}))))
    const box = await sheet.boundingBox()
    assert.ok(box.y + box.height <= 508 + 1, `the sheet ends above the keyboard (bottom ${box.y + box.height})`)
    for (const row of await sheet.getByRole('button').all()) assert.ok((await row.boundingBox()).height >= 44, 'rows are at least 44px')
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('.cm-content'))), 'the editor keeps focus with the sheet open')
    await sheet.getByRole('tab', { name: 'Format' }).tap()
    assert.ok(await sheet.getByRole('button', { name: 'Bold', exact: true }).count())
    await sheet.getByRole('tab', { name: 'Insert' }).tap()
    await sheet.getByRole('button', { name: 'Footnote', exact: true }).tap()
    await sheet.waitFor({ state: 'hidden' })
    await page.waitForFunction(`${CARET}.includes('Fixed.\\\\footnote{}')`)
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('.cm-content'))), 'the editor keeps focus after a choice')
    await keys.getByRole('button', { name: 'Undo' }).tap()
    await page.waitForFunction(`!${CARET}.includes('footnote')`)
    // Narrow phones: nothing scrolls sideways; a tap outside closes the sheet.
    await page.setViewportSize({ width: 360, height: 844 }); await iosKeyboard(page)
    await keys.getByRole('button', { name: 'Insert' }).tap()
    await sheet.waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at 360px')
    await page.mouse.click(180, 60)
    await sheet.waitFor({ state: 'hidden' })
    await noKeyboard(page); await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => document.activeElement?.blur())
    await viewBar(page).waitFor()
  })

  await attempt('phone: a section, a file or a search result tapped in Files opens Write at that place', async () => {
    const pane = () => page.evaluate(() => document.documentElement.dataset.litralibPane)
    const card = page.locator('.lt-project-card')
    const onScreen = text => page.waitForFunction(text => {
      const line = [...document.querySelectorAll('.cm-content .cm-line')].find(node => node.textContent.includes(text))
      const box = line?.getBoundingClientRect(), scroller = document.querySelector('.cm-scroller')?.getBoundingClientRect()
      return Boolean(box && scroller && box.height && box.top >= scroller.top - 1 && box.bottom <= scroller.bottom + 1)
    }, text, { timeout: 10000 })
    // Outline: a fold arrow stays in Files; a section opens Write with its heading on screen.
    await show(page, 'Files')
    await card.getByRole('tab', { name: 'Outline' }).tap()
    await card.getByText('How to add Citations and a References List', { exact: true }).tap()
    await page.waitForFunction(() => document.documentElement.dataset.litralibPane === 'editor', null, { timeout: 5000 })
    await onScreen('How to add Citations and a References List')
    // Files: a folder-less file opens Write with that file.
    await show(page, 'Files')
    await card.getByRole('tab', { name: 'Files' }).tap()
    await card.locator('li[role="treeitem"]', { hasText: 'sample.bib' }).locator('.entity').first().tap()
    await page.waitForFunction(() => document.documentElement.dataset.litralibPane === 'editor', null, { timeout: 5000 })
    await page.locator('.cm-content', { hasText: '@' }).first().waitFor()
    // Search: a result opens Write at its line.
    await show(page, 'Files')
    await card.getByRole('tab', { name: /Search/ }).tap()
    const box = card.getByRole('search').locator('input').first()
    await box.tap(); await box.fill('close by'); await box.press('Enter')
    await card.locator('.matched-file-hit').first().tap()
    await page.waitForFunction(() => document.documentElement.dataset.litralibPane === 'editor', null, { timeout: 5000 })
    await onScreen('close by')
    assert.equal(await pane(), 'editor')
    // Back to the line the next steps use, the same way.
    await show(page, 'Files')
    await box.fill('Fixed.'); await box.press('Enter')
    await card.locator('.matched-file-hit', { hasText: 'Fixed.' }).first().tap()
    await onScreen('Fixed.')
    await page.evaluate(() => document.activeElement?.blur())
  })

  await attempt('phone: cursor keys and math keys on the key bar; holding Left repeats; the keyboard stays', async () => {
    await show(page, 'Write')
    const line = page.locator('.cm-line', { hasText: 'Fixed.' }).first()
    await line.tap(); await caretAfter(page, 'Fixed.')
    const original = await caretLine(page)
    await iosKeyboard(page)
    const keys = page.getByRole('toolbar', { name: 'LaTeX keys' })
    const key = name => keys.getByRole('button', { name, exact: true })
    for (const name of ['Left', 'Right', 'Next slot', 'Subscript', 'Superscript', 'Ampersand', 'Percent']) assert.ok((await key(name).boundingBox()).height >= 44, name + ' is 44px')
    assert.ok(await keys.evaluate(node => node.classList.contains('lt-key-bar-more')), 'the edge fades while keys lie beyond it')
    await page.keyboard.insertText('\\frac'); await key('Open brace').tap(); await page.keyboard.insertText('a')
    await key('Next slot').tap(); await key('Open brace').tap(); await page.keyboard.insertText('b'); await key('Next slot').tap()
    await key('Subscript').tap(); await page.keyboard.insertText('2')
    await key('Left').tap(); await page.keyboard.insertText('x')
    await waitCaretLine(page, 'Fixed.\\frac{a}{b}_{x2}')
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('.cm-content'))), 'the editor keeps focus')
    // Holding Left: one step at once, then repeats.
    const left = await key('Left').elementHandle()
    await left.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true })
    await page.waitForTimeout(900)
    await left.dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true })
    await page.keyboard.insertText('|')
    const text = await caretLine(page), at = text.indexOf('|'), end = text.indexOf('_{x') + 3
    assert.ok(at >= 0 && end - at >= 5, `held Left moved ${end - at} characters`)
    for (let i = 0; i < 30 && (await caretLine(page)) !== original; i++) await key('Undo').tap()
    assert.equal(await caretLine(page), original, 'Undo brings the line back')
    await noKeyboard(page)
    await page.evaluate(() => document.activeElement?.blur())
    await viewBar(page).waitFor()
  })

  let other = null
  await attempt('phone: comment from the PDF; the desktop collaborator sees it live; reply and resolve in the sheet', async () => {
    other = await signIn(editor, { phone: false })
    assert.equal((await other.context.request.post(base + tokens.readAndWrite + '/grant', { headers: { 'X-CSRF-Token': other.csrf }, data: { confirmedByUser: true } })).status(), 200)
    await open(other, projectId)
    await show(page, 'Preview')
    await pdfSpan(page).waitFor()
    await selectPdfText(page, SENTENCE)
    const offer = page.locator('.lt-pdf-comment-offer')
    await offer.waitFor()
    await offer.tap()
    const composer = page.getByRole('dialog', { name: 'Comment on the preview' })
    await composer.getByLabel('Your comment').fill('From the phone')
    const sent = page.waitForResponse(response => /\/thread\/[0-9a-f]{24}\/messages$/.test(response.url()) && response.request().method() === 'POST')
    await composer.getByRole('button', { name: 'Comment', exact: true }).tap()
    assert.equal((await sent).status(), 204)
    await composer.waitFor({ state: 'hidden' })
    assert.equal(await viewBar(page).getByRole('button', { name: 'Preview', exact: true }).getAttribute('aria-pressed'), 'true', 'the PDF stays shown')
    await other.page.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true }).click()
    await other.page.getByText('From the phone').waitFor()
    const reply = other.page.locator('.review-panel-entry', { hasText: 'From the phone' }).getByLabel('Reply', { exact: true })
    await reply.click(); await other.page.keyboard.type('From the desk'); await other.page.keyboard.press('Enter')
    const pin = page.locator('.pdfViewer .lt-pdf-pin').first()
    await pin.waitFor()
    await pin.tap()
    const sheet = page.getByRole('dialog', { name: 'Comments' })
    await sheet.getByText('From the phone', { exact: true }).waitFor()
    await sheet.getByText('From the desk', { exact: true }).waitFor()
    const thread = sheet.locator('.lt-sheet-thread', { hasText: 'From the phone' })
    await thread.getByLabel('Reply', { exact: true }).fill('@Agent what does this say?')
    // Escape inside the @Agent choices closes only them.
    const ask = thread.getByRole('radio', { name: 'Ask', exact: true })
    await ask.waitFor()
    await ask.focus(); await page.keyboard.press('Escape')
    await page.waitForTimeout(200)
    assert.ok(await sheet.isVisible(), 'the sheet stays open')
    assert.equal(await thread.locator('.lt-agent-choices').count(), 0, 'the choices closed')
    await thread.getByRole('button', { name: 'Reply', exact: true }).tap()
    await thread.getByText('@Agent what does this say?', { exact: true }).waitFor()
    await sheet.getByRole('button', { name: 'Close comments' }).tap()
    await show(page, 'Agent')
    await page.locator('.lt-agent-origin', { hasText: 'From a comment' }).first().waitFor()
    await show(page, 'Preview')
    await page.locator('.lt-titlebar').getByRole('button', { name: /^Comments/ }).tap()
    await page.getByRole('dialog', { name: 'Comments' }).locator('.lt-sheet-thread', { hasText: 'From the phone' }).getByRole('button', { name: 'Resolve', exact: true }).tap()
    await page.locator('.pdfViewer .lt-pdf-pin').waitFor({ state: 'detached' })
    await other.page.locator('.pdfViewer .lt-pdf-pin').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Close comments' }).tap().catch(() => {})
  })

  await attempt('phone: key bar Comment on an editor selection opens New comment in the sheet; Overleaf\'s add-comment does too', async () => {
    // A sheet left open by an earlier step would cover the editor.
    if (await page.getByRole('dialog', { name: 'Comments' }).count()) await page.getByRole('button', { name: 'Close comments' }).tap()
    await show(page, 'Write')
    const line = page.locator('.cm-line', { hasText: '\\section{Introduction}' }).first()
    await line.tap(); await selectInEditor(page, '\\section')
    const keys = page.getByRole('toolbar', { name: 'LaTeX keys' })
    await keys.getByRole('button', { name: 'Comment', exact: true }).tap()
    const sheet = page.getByRole('dialog', { name: 'Comments' })
    const form = sheet.getByRole('form', { name: 'New comment' })
    await form.locator('blockquote', { hasText: '\\section' }).waitFor()
    await form.getByLabel('Your comment').fill('Typo here')
    await form.getByRole('button', { name: 'Comment', exact: true }).tap()
    await sheet.waitFor({ state: 'hidden' })
    await page.locator('.lt-titlebar').getByRole('button', { name: /^Comments, \d+ open/ }).tap()
    const first = sheet.locator('.lt-sheet-thread').first()
    await first.getByText('Typo here', { exact: true }).waitFor()
    assert.equal(await first.locator('.lt-sheet-label').innerText(), 'main.tex', 'listed under the current file, first')
    await sheet.getByRole('button', { name: 'Close comments' }).tap()
    // Show in text from another pane shows the Write pane.
    await show(page, 'Agent')
    await page.locator('.lt-titlebar').getByRole('button', { name: /^Comments, \d+ open/ }).tap()
    await sheet.locator('.lt-sheet-thread', { hasText: 'Typo here' }).getByRole('button', { name: 'Show in text', exact: true }).tap()
    await sheet.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.documentElement.dataset.litralibPane === 'editor')
    assert.equal(await viewBar(page).getByRole('button', { name: 'Write', exact: true }).getAttribute('aria-pressed'), 'true', 'Write shows')
    // Overleaf's own add-comment path (Ctrl+Shift+C) opens the sheet too and leaves no pending mark in the text.
    const marks = () => page.locator('.cm-content .ol-cm-change-c').count()
    await line.tap(); await selectInEditor(page, '\\section')
    const before = await marks()
    await page.keyboard.press('Control+Shift+C')
    await sheet.getByRole('form', { name: 'New comment' }).waitFor()
    await page.waitForTimeout(300)
    assert.equal(await marks(), before, 'no add-comment mark is left in the editor')
    // Only Overleaf's mini panel (the comment markers beside the text) may show, never the full review panel.
    assert.equal(await page.locator('.review-panel-container:not(.review-panel-mini) .review-panel-inner').filter({ visible: true }).count(), 0, 'the review panel stays closed')
    // What is typed survives another request to open the sheet, and the backdrop asks before discarding it.
    const box = sheet.getByRole('form', { name: 'New comment' }).getByLabel('Your comment')
    await box.fill('Unsent words')
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('litralib:comments-sheet', { detail: { compose: false } })))
    await page.waitForTimeout(300)
    assert.equal(await box.inputValue(), 'Unsent words', 'the open sheet was not remounted')
    const asked = []
    page.once('dialog', dialog => { asked.push(dialog.message()); void dialog.dismiss() })
    await page.locator('.lt-sheet-backdrop').dispatchEvent('click')
    await page.waitForTimeout(300)
    assert.equal(asked.length, 1, 'the backdrop asked before discarding')
    assert.equal(await box.inputValue(), 'Unsent words', 'kept after declining')
    await sheet.getByRole('button', { name: 'Close comments' }).tap()
  })

  await attempt('phone: Ask the Agent about this section; the change comes back as a suggestion; Apply; Discard', async () => {
    if (await page.getByRole('dialog', { name: 'Comments' }).count()) await page.getByRole('button', { name: 'Close comments' }).tap()
    await show(page, 'Write')
    const heading = page.locator('.cm-line', { hasText: '\\section{Introduction}' }).first()
    await heading.tap(); await caretAfter(page, '{Introduction}'); await page.keyboard.insertText('\n% FIXTURE_AGENT_TYPO')
    await saved(owner, projectId, /FIXTURE_AGENT_TYPO/, 'the marker')
    await page.evaluate(() => document.activeElement?.blur())
    await show(page, 'Agent')
    // A selection left from an earlier step would be sent instead of the section.
    const selected = page.getByRole('button', { name: "Don't send the selection" })
    if (await selected.count()) await selected.tap()
    const chip = page.locator('.lt-agent-section')
    await chip.getByText(/This section · Introduction, lines \d+–\d+/).waitFor()
    const input = page.getByLabel('Ask the agent', { exact: true })
    await input.tap()
    await iosKeyboard(page)
    await page.waitForTimeout(300)
    const composer = await page.locator('.lt-agent-composer').boundingBox()
    assert.ok(composer.y + composer.height <= 508 + 1, `composer bottom ${composer.y + composer.height} above the keyboard`)
    await noKeyboard(page)
    await input.fill('Fix the marker and add notes')
    const started = page.waitForResponse(response => /\/litralib\/agent\/start$/.test(response.url()))
    await page.locator('.lt-agent-composer').getByRole('button', { name: /Send|Queue/ }).tap()
    assert.equal(JSON.parse((await started).request().postData()).review, true, 'phones ask for review first')
    await page.getByText('Suggested change, not applied yet').first().waitFor({ timeout: 90000 })
    const diff = await page.locator('.lt-agent-diff').first().boundingBox(), panel = await page.locator('.lt-agent-turns').boundingBox()
    assert.ok(diff.width >= panel.width - 48, `the diff card is full width (${diff.width} of ${panel.width})`)
    assert.match(await mainText(owner, projectId), /FIXTURE_AGENT_TYPO/, 'nothing written yet')
    await page.getByRole('button', { name: 'Apply the suggested change' }).tap()
    await page.getByText('Changed 2 files').waitFor({ timeout: 30000 })
    await saved(owner, projectId, /FIXTURE_AGENT_FIXED/, 'the applied change')
    // A second request, discarded: nothing changes.
    await show(page, 'Write')
    const again = page.locator('.cm-line', { hasText: '\\section{Introduction}' }).first()
    await again.tap(); await caretAfter(page, '{Introduction}'); await page.keyboard.insertText('\n% FIXTURE_AGENT_TYPO')
    await saved(owner, projectId, /FIXTURE_AGENT_TYPO/, 'the second marker')
    const text = await mainText(owner, projectId)
    await page.evaluate(() => document.activeElement?.blur())
    await show(page, 'Agent')
    await input.fill('Fix the marker')
    await page.locator('.lt-agent-composer').getByRole('button', { name: /Send|Queue/ }).tap()
    await page.getByRole('button', { name: 'Discard the suggestion' }).waitFor({ timeout: 90000 })
    await page.getByRole('button', { name: 'Discard the suggestion' }).tap()
    await page.getByText('Discarded', { exact: true }).first().waitFor()
    assert.equal(await mainText(owner, projectId), text, 'Discard changes nothing')
  })

  await attempt('phone: a read-only link user gets no Edit here, Comment or Ask, no Comment offer, and no key bar', async () => {
    const reader = await signIn(admin)
    assert.equal((await reader.context.request.post(base + 'read/' + tokens.readOnly + '/grant', { headers: { 'X-CSRF-Token': reader.csrf }, data: { confirmedByUser: true } })).status(), 200)
    await open(reader, projectId, true)
    const view = reader.page
    await show(view, 'Preview')
    await pdfSpan(view).waitFor()
    await pdfSpan(view).tap()
    await view.waitForTimeout(600)
    for (const name of ['Edit here', 'Comment', 'Ask Agent']) assert.equal(await view.getByRole('button', { name, exact: true }).count(), 0, name)
    await selectPdfText(view, SENTENCE)
    await view.waitForTimeout(800)
    assert.equal(await view.locator('.lt-pdf-comment-offer').count(), 0, 'no Comment offer')
    await show(view, 'Write')
    await view.locator('.cm-line').nth(2).tap()
    await view.waitForTimeout(500)
    assert.equal(await view.getByRole('toolbar', { name: 'LaTeX keys' }).count(), 0, 'no key bar')
  })

  await attempt('desktop: unchanged', async () => {
    const desk = await signIn(pro, { phone: false, agent: true })
    await open(desk, projectId)
    const view = desk.page
    assert.equal(await view.locator('.lt-narrow').count(), 0)
    for (const name of ['Files', 'Sources', 'Editor', 'Preview']) assert.ok(await view.getByRole('region', { name, exact: true }).isVisible(), name + ' card shows')
    const span = pdfSpan(view, 'Fixed.')
    await span.waitFor()
    await span.click()
    await view.waitForTimeout(500)
    assert.equal(await view.getByRole('toolbar', { name: 'This line' }).count(), 0, 'a mouse click opens no tap bar')
    await view.locator('.cm-line').nth(1).click()
    await span.dblclick()
    await waitCaretLine(view, 'Fixed.')
    await view.locator('.lt-titlebar').getByRole('button', { name: 'Comments', exact: true }).click()
    await view.locator('.lt-titlebar').getByRole('button', { name: 'Hide comments', exact: true }).waitFor()
    assert.equal(await view.getByRole('dialog', { name: 'Comments' }).count(), 0, 'no phone sheet on the desktop')
  })

  await page.screenshot({ path: path.join(runtime, 'writing-phone.png') })
  if (problems.length) console.log('problems:', problems)
  assert.deepEqual(failures, [], 'failed steps')
  assert.deepEqual(problems, [])
  console.log('PHONE NATIVE PASSED')
} finally {
  for (const context of contexts) await context.close().catch(() => {})
  await browser.close()
}
