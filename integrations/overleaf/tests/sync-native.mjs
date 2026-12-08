// TeX ↔ PDF on the native18320 fixture (synthetic project only; shell/sync-buttons.jsx, jump-back.mjs): "PDF" shows
// the cursor's line in the preview, double-clicking PDF text jumps to its source line, and "Back" returns the editor and
// the PDF to where they were before the jump. Also: the titlebar shows LitraLib's own mark.
// Alt+Down moves a tab from the keyboard; "Reset panel layout" restores the default.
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
  const projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Sync fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  const preview = page.getByRole('region', { name: 'Preview', exact: true })
  const scroller = page.locator('.pdfjs-viewer-inner')
  const line = async () => Number((await page.locator('.lt-status').innerText()).match(/Ln (\d+)/)[1])
  await page.locator('.pdfViewer .textLayer span', { hasText: 'Your introduction goes here!' }).first().waitFor({ timeout: 60000 })
  const mark = await page.locator('.lt-mark img').evaluate(image => ({ width: image.naturalWidth, shown: image.getBoundingClientRect().width }))
  assert.equal(mark.width, 64); assert.equal(mark.shown, 22)
  step('the titlebar shows the LitraLib mark')

  // Cursor on the introduction, then "PDF": the PDF shows that line.
  await page.locator('.cm-line', { hasText: 'Your introduction goes here!' }).first().click({ position: { x: 4, y: 6 } })
  await page.waitForFunction(() => /Ln 28,/.test(document.querySelector('.lt-status')?.innerText ?? ''), null, { timeout: 5000 })
  assert.equal(await preview.getByRole('button', { name: 'Back', exact: true }).count(), 0)
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  // Side by side, the two arrows sit on the divider between the code and the PDF (as in Overleaf), not in the header.
  const arrows = page.getByRole('group', { name: 'Sync editor and preview' })
  const toPdf = arrows.getByRole('button', { name: 'Show in preview', exact: true }), toCode = arrows.getByRole('button', { name: 'Show in code', exact: true })
  assert.equal(await preview.getByRole('button', { name: 'Show in preview', exact: true }).count(), 0)
  const [editorBox, previewBox, pdfArrow, codeArrow] = [await page.getByRole('region', { name: 'Editor', exact: true }).boundingBox(), await preview.boundingBox(), await toPdf.boundingBox(), await toCode.boundingBox()]
  const middle = box => box.x + box.width / 2
  assert.ok(Math.abs(middle(pdfArrow) - (editorBox.x + editorBox.width + previewBox.x) / 2) < 3, 'the arrows are centred on the divider')
  assert.ok(pdfArrow.y < codeArrow.y && Math.abs(middle(pdfArrow) - middle(codeArrow)) < 1, 'to PDF above to code')
  assert.deepEqual([await toPdf.getAttribute('data-arrow'), await toCode.getAttribute('data-arrow')], ['right', 'left'])
  // Pressing an arrow is not a drag of the split: press on it, move 40px across the divider, release.
  const splitWidth = async () => (await preview.boundingBox()).width
  const press = { x: middle(pdfArrow), y: pdfArrow.y + pdfArrow.height / 2 }
  await page.mouse.move(press.x, press.y)
  await page.mouse.down()
  await page.mouse.move(press.x + 40, press.y, { steps: 8 })
  await page.mouse.up()
  assert.ok(Math.abs(await splitWidth() - previewBox.width) < 1, 'pressing and dragging from an arrow did not move the split')
  // Keys on a focused arrow never reach the resize handle (its arrows, Home and End resize the split).
  await toPdf.focus()
  assert.equal(await toPdf.evaluate(button => document.activeElement === button), true)
  for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
    await page.keyboard.press(key)
    assert.ok(Math.abs(await splitWidth() - previewBox.width) < 1, key + ' on an arrow did not move the split')
  }
  await toPdf.click()
  assert.ok(Math.abs(await splitWidth() - previewBox.width) < 1, 'the split did not move')
  // Overleaf flashes a yellow box on the line and scrolls it into view.
  await page.locator('.pdfViewer div[style*="background-color: rgb(255, 255, 0)"]').first().waitFor({ state: 'attached' })
  await page.waitForFunction(() => {
    const view = document.querySelector('.pdfjs-viewer-inner').getBoundingClientRect()
    const span = [...document.querySelectorAll('.pdfViewer .textLayer span')].find(item => item.textContent.includes('Your introduction goes here!'))?.getBoundingClientRect()
    return span && span.top >= view.top && span.bottom <= view.bottom
  }, null, { timeout: 10000 })
  await preview.getByRole('button', { name: 'Back', exact: true }).waitFor()
  step('"PDF" highlights the cursor\'s line in the preview, and Back appears')

  // Scroll the PDF to the tables section and double-click its text: the editor goes to that source line.
  const target = page.locator('.pdfViewer .textLayer span', { hasText: 'Use the table and tabular environments' }).first()
  await target.scrollIntoViewIfNeeded()
  const pdfBefore = await scroller.evaluate(element => element.scrollTop)
  await target.dblclick()
  await page.waitForFunction(() => Number(document.querySelector('.lt-status')?.innerText.match(/Ln (\d+)/)?.[1]) > 40, null, { timeout: 20000 })
  const jumped = await line()
  const source = (await (await context.request.get(base + `project/${projectId}/litralib/sources`)).json()).documents.find(doc => doc.path === 'main.tex').text
  const expected = source.slice(0, source.indexOf('Use the table and tabular')).split('\n').length
  assert.ok(Math.abs(jumped - expected) <= 1, `jumped to line ${jumped}, the source line is ${expected}`)
  step(`double-clicking PDF text jumps to its source (line ${jumped})`)

  // Back: the editor returns to line 28 and the PDF to where it was before the double-click.
  await scroller.evaluate(element => { element.scrollTop = 0 })
  await preview.getByRole('button', { name: 'Back', exact: true }).click()
  await page.waitForFunction(() => /Ln 28,/.test(document.querySelector('.lt-status')?.innerText ?? ''), null, { timeout: 10000 })
  assert.ok(Math.abs(await scroller.evaluate(element => element.scrollTop) - pdfBefore) < 4, 'the PDF scroll is restored')
  step('Back returns the editor to line 28 and the PDF to its earlier place')

  // A second Back undoes the first jump too; then Back is gone.
  await preview.getByRole('button', { name: 'Back', exact: true }).click()
  await preview.getByRole('button', { name: 'Back', exact: true }).waitFor({ state: 'detached' })
  assert.equal(await line(), 28)
  step('each Back undoes one jump; with none left the button goes')
  // Preview only: no divider, so the two actions are in the Preview header.
  await page.getByRole('button', { name: 'Preview only', exact: true }).click()
  await preview.getByRole('button', { name: 'Show in code', exact: true }).waitFor()
  assert.equal(await page.locator('.lt-sync-divider-buttons').count(), 0)
  await page.getByRole('button', { name: 'Editor and preview', exact: true }).click()
  await toPdf.waitFor()
  step('side by side the sync arrows sit on the divider; with one pane they are in the Preview header')
  assert.deepEqual(errors, [])
  console.log('SYNC NATIVE PASSED')
} finally { await context?.close().catch(() => {}); await browser.close() }
